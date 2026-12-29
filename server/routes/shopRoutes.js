import express from 'express';
import fs from 'fs';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import Kiosk from '../models/Kiosk.js';
import PrintJob from '../models/PrintJob.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { computeRevenueAndCounts, generateAgentKey, isKioskAgentOnline } from '../utils/stats.js';
import { getLocalLanIp } from './phoneRoutes.js';
import { getConnectorWorkerState } from '../services/deviceConnector.js';

const execFileAsync = promisify(execFile);
const AGENT_DIR = path.resolve(process.cwd(), '..', 'agent');
const AGENT_BAT = path.join(AGENT_DIR, 'START_AGENT.bat');

const router = express.Router();

// Shop owner routes are strictly scoped to req.user.kioskId
router.use(requireAuth, requireRole('SHOP_OWNER', 'SUPER_ADMIN'));

const resolveKioskId = (req) => {
  if (req.user.role === 'SUPER_ADMIN' && req.query.kioskId) {
    return req.query.kioskId;
  }
  return req.user.kioskId;
};

// GET /api/shop/overview — strictly this shop's revenue, queue, history & agent connection
router.get('/overview', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    if (!kioskId) {
      return res.status(400).json({ success: false, error: 'No kioskId assigned to this account.' });
    }

    let kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk) {
      return res.status(404).json({ success: false, error: `Kiosk "${kioskId}" not found.` });
    }

    if (!kiosk.agentKey) {
      kiosk.agentKey = generateAgentKey();
      await kiosk.save();
    }

    const jobs = await PrintJob.find({ kioskId }).sort({ createdAt: -1 }).limit(150);
    const stats = computeRevenueAndCounts(jobs);
    const queue = jobs
      .filter((j) => ['QUEUED', 'PROCESSING', 'PRINTING'].includes(j.status))
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    const hasDevice = Boolean(kiosk.connectedDevice && kiosk.connectedDevice.type !== 'NONE' && kiosk.connectedDevice.name);
    const online = hasDevice || isKioskAgentOnline(kiosk);
    const worker = getConnectorWorkerState(kioskId);

    res.json({
      success: true,
      shop: {
        kioskId: kiosk.kioskId,
        name: kiosk.name,
        location: kiosk.location,
        status: kiosk.status,
        supportsColor: kiosk.supportsColor,
        paperLevelPercent: kiosk.paperLevelPercent,
        tonerLevelPercent: kiosk.tonerLevelPercent,
        pricing: kiosk.pricing,
        autoPrintEnabled: kiosk.autoPrintEnabled,
        connectedDevice: kiosk.connectedDevice || { type: 'NONE', name: '' },
        worker,
        agentOnline: online,
        agentStatus: online ? 'CONNECTED' : 'DISCONNECTED',
        agentPrinterName: kiosk.agentPrinterName || 'Not reported',
        agentId: kiosk.agentId || '',
        agentVersion: kiosk.agentVersion || '',
        lastHeartbeatAt: kiosk.lastHeartbeatAt,
        agentKey: kiosk.agentKey,
        phoneReceiverUrl: `http://${getLocalLanIp()}:${process.env.PORT || 5070}/phone?kiosk=${encodeURIComponent(kiosk.kioskId)}&key=${encodeURIComponent(kiosk.agentKey)}`
      },
      stats,
      queue,
      history: jobs.slice(0, 60)
    });
  } catch (err) {
    console.error('[Shop Overview Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/shop/connection — switch strictly between USB CABLE and WI-FI target live
router.post('/connection', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk) return res.status(404).json({ success: false, error: 'Shop kiosk not found.' });

    const {
      connectionMode,
      cableTarget,
      usbPrinterName,
      wifiPrinterIp,
      wifiPrinterPort,
      wifiPrinterName
    } = req.body || {};

    if (connectionMode && ['CABLE', 'WIFI'].includes(connectionMode)) {
      kiosk.connectionMode = connectionMode;
    }
    if (cableTarget && ['PHONE', 'PRINTER'].includes(cableTarget)) {
      kiosk.cableTarget = cableTarget;
    }
    if (typeof usbPrinterName === 'string') {
      kiosk.usbPrinterName = usbPrinterName.trim().substring(0, 120);
    }
    if (typeof wifiPrinterIp === 'string') {
      kiosk.wifiPrinterIp = wifiPrinterIp.trim().substring(0, 64);
    }
    if (wifiPrinterPort !== undefined && wifiPrinterPort !== '') {
      const p = Number(wifiPrinterPort);
      if (!isNaN(p) && p > 0 && p <= 65535) kiosk.wifiPrinterPort = p;
    }
    if (typeof wifiPrinterName === 'string') {
      kiosk.wifiPrinterName = wifiPrinterName.trim().substring(0, 120);
    }

    await kiosk.save();

    res.json({
      success: true,
      connection: {
        connectionMode: kiosk.connectionMode,
        cableTarget: kiosk.cableTarget,
        usbPrinterName: kiosk.usbPrinterName,
        wifiPrinterIp: kiosk.wifiPrinterIp,
        wifiPrinterPort: kiosk.wifiPrinterPort,
        wifiPrinterName: kiosk.wifiPrinterName
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/shop/agent/start — launches local agent.js in an interactive Windows terminal (local server only)
router.post('/agent/start', async (req, res) => {
  try {
    if (process.platform !== 'win32') {
      return res.status(400).json({ success: false, error: 'UI agent launch is supported on local Windows PCs only.' });
    }
    if (!fs.existsSync(AGENT_BAT)) {
      return res.status(404).json({ success: false, error: `Agent launcher not found at ${AGENT_BAT}` });
    }

    // Check if agent.js is already running
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      "(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'agent\\.js' }).Count"
    ]).catch(() => ({ stdout: '0' }));

    if (Number(stdout.trim()) > 0) {
      return res.json({ success: true, alreadyRunning: true, message: 'PC Print Agent is already running.' });
    }

    // Sync kiosk's live agentKey + kioskId into agent/.env before launching
    const kioskId = resolveKioskId(req);
    const kiosk = await Kiosk.findOne({ kioskId });
    const envPath = path.join(AGENT_DIR, '.env');
    if (kiosk && fs.existsSync(envPath)) {
      if (!kiosk.agentKey) {
        kiosk.agentKey = generateAgentKey();
        await kiosk.save();
      }
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      const updated = lines.map((line) => {
        if (line.startsWith('AGENT_KEY=')) return `AGENT_KEY=${kiosk.agentKey}`;
        if (line.startsWith('KIOSK_ID=')) return `KIOSK_ID=${kiosk.kioskId}`;
        return line;
      });
      fs.writeFileSync(envPath, updated.join('\r\n'), 'utf8');
    }

    // Launch via cmd.exe start so it runs inside the user's real interactive desktop session (required for MTP!)
    const child = spawn('cmd.exe', ['/c', 'start', '""', '/min', AGENT_BAT], {
      cwd: AGENT_DIR,
      detached: true,
      stdio: 'ignore'
    });
    child.unref();

    res.json({
      success: true,
      started: true,
      message: 'PC Print Agent launched! Connecting in ~3 seconds...'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/shop/agent/stop — stops local agent.js cleanly
router.post('/agent/stop', async (req, res) => {
  try {
    if (process.platform !== 'win32') {
      return res.status(400).json({ success: false, error: 'UI agent stop is supported on local Windows PCs only.' });
    }
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'agent\\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
    ]);
    res.json({ success: true, stopped: true, message: 'PC Print Agent stopped.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/shop/toggle-autoprint — pause or resume local auto-print agent pickup
router.post('/toggle-autoprint', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk) return res.status(404).json({ success: false, error: 'Shop kiosk not found.' });

    const { enabled } = req.body || {};
    kiosk.autoPrintEnabled = typeof enabled === 'boolean' ? enabled : !kiosk.autoPrintEnabled;
    await kiosk.save();

    res.json({
      success: true,
      kioskId: kiosk.kioskId,
      autoPrintEnabled: kiosk.autoPrintEnabled
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/shop/agent-key/rotate — regenerate agent key for this shop PC
router.post('/agent-key/rotate', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk) return res.status(404).json({ success: false, error: 'Shop kiosk not found.' });

    kiosk.agentKey = generateAgentKey();
    await kiosk.save();

    res.json({ success: true, kioskId: kiosk.kioskId, agentKey: kiosk.agentKey });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/shop/job/:jobId/status — manual status update or reprint (scoped to own shop!)
router.post('/job/:jobId/status', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    const { status, reason = '' } = req.body || {};
    const allowed = ['QUEUED', 'PRINTING', 'COMPLETED', 'FAILED_PAPER_JAM'];

    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, error: `Allowed statuses: ${allowed.join(', ')}` });
    }

    const job = await PrintJob.findOne({ jobId: req.params.jobId, kioskId });
    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found in your shop.' });
    }

    job.status = status;
    if (status === 'QUEUED') {
      job.lockedAt = null;
      job.agentId = '';
      job.failureReason = '';
    } else if (status === 'COMPLETED') {
      job.printedAt = new Date();
    } else if (status === 'FAILED_PAPER_JAM') {
      job.failureReason = reason || 'Marked failed by shop owner';
    }
    await job.save();

    res.json({ success: true, job });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
