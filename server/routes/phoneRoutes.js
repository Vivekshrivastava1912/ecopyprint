import express from 'express';
import os from 'os';
import Kiosk from '../models/Kiosk.js';
import PrintJob from '../models/PrintJob.js';
import { generateAgentKey } from '../utils/stats.js';

const router = express.Router();

// Helper to detect laptop's LAN IPv4 so dashboard shows the exact clickable URL for the phone
export const getLocalLanIp = () => {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
        return net.address;
      }
    }
  }
  return 'localhost';
};

// Verify per-kiosk agent key (passed via ?key=... or x-agent-key header)
const verifyKey = async (req, res, next) => {
  try {
    const kioskId = String(req.query.kiosk || req.body?.kioskId || '').trim();
    const key = String(req.query.key || req.headers['x-agent-key'] || req.body?.key || '').trim();
    if (!kioskId || !key) {
      return res.status(401).json({ success: false, error: 'Missing kiosk or pairing key.' });
    }
    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk || !kiosk.agentKey || kiosk.agentKey !== key) {
      return res.status(401).json({ success: false, error: 'Invalid pairing key for this kiosk.' });
    }
    req.kiosk = kiosk;
    next();
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

// GET /api/phone/next?kiosk=EX-01&key=...
// Phone browser polls every 2s. Server sends heartbeat + atomically claims next QUEUED job!
router.get('/next', verifyKey, async (req, res) => {
  try {
    const kiosk = req.kiosk;

    // Live phone heartbeat keeps dashboard green CONNECTED!
    kiosk.agentStatus = 'CONNECTED';
    kiosk.agentPrinterName = 'PHONE_LIVE_RECEIVER [Browser]';
    kiosk.agentId = 'phone-web-receiver';
    kiosk.lastHeartbeatAt = new Date();

    const activeCount = await PrintJob.countDocuments({
      kioskId: kiosk.kioskId,
      status: { $in: ['QUEUED', 'PROCESSING', 'PRINTING'] }
    });
    kiosk.queueCount = activeCount;
    await kiosk.save();

    if (!kiosk.autoPrintEnabled) {
      return res.json({ success: true, paused: true, queueCount: activeCount, job: null });
    }

    const job = await PrintJob.findOneAndUpdate(
      { kioskId: kiosk.kioskId, status: 'QUEUED' },
      {
        $set: {
          status: 'PRINTING',
          agentId: 'phone-web-receiver',
          lockedAt: new Date()
        }
      },
      { sort: { createdAt: 1 }, new: true }
    );

    if (!job) {
      return res.json({ success: true, paused: false, queueCount: activeCount, job: null });
    }

    const urls =
      Array.isArray(job.storageUrls) && job.storageUrls.length > 0
        ? job.storageUrls
        : [job.storageUrl || job.cloudinaryUrl].filter(Boolean);

    res.json({
      success: true,
      paused: false,
      queueCount: Math.max(0, activeCount - 1),
      job: {
        jobId: job.jobId,
        kioskId: job.kioskId,
        fileName: job.fileName,
        fileType: job.fileType,
        copies: Math.max(1, Number(job.copies) || 1),
        isColor: Boolean(job.isColor),
        isDuplex: Boolean(job.isDuplex),
        pageRange: job.pageRange,
        pagesToPrintCount: job.pagesToPrintCount,
        totalCost: job.totalCost,
        rotation: job.rotation || 0,
        watermarkText: job.watermarkText || '',
        files: urls.map((url, idx) => ({ pageIndex: idx + 1, url }))
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/phone/complete — Phone confirms it received the exact copies -> marks COMPLETED in MongoDB
router.post('/complete', verifyKey, async (req, res) => {
  try {
    const { jobId } = req.body || {};
    const job = await PrintJob.findOne({ jobId, kioskId: req.kiosk.kioskId });
    if (!job) return res.status(404).json({ success: false, error: 'Job not found' });
    job.status = 'COMPLETED';
    job.printedAt = new Date();
    await job.save();
    res.json({ success: true, jobId: job.jobId, status: 'COMPLETED' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/phone/file-proxy?url=...&name=... — Streams image/PDF with Content-Disposition: attachment
// so phone downloads straight to Downloads folder with proper copy filename!
router.get('/file-proxy', async (req, res) => {
  try {
    const fileUrl = String(req.query.url || '');
    const fileName = String(req.query.name || 'ecopy_print.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!fileUrl.startsWith('https://res.cloudinary.com/') && !fileUrl.startsWith('https://')) {
      return res.status(400).send('Invalid file URL');
    }
    const upstream = await fetch(fileUrl);
    if (!upstream.ok) return res.status(upstream.status).send('Could not fetch file');
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

export const getPhoneReceiverUrl = async (kioskId, port = 5070) => {
  const kiosk = await Kiosk.findOne({ kioskId });
  if (!kiosk) return '';
  if (!kiosk.agentKey) {
    kiosk.agentKey = generateAgentKey();
    await kiosk.save();
  }
  const ip = getLocalLanIp();
  return `http://${ip}:${port}/phone?kiosk=${encodeURIComponent(kiosk.kioskId)}&key=${encodeURIComponent(kiosk.agentKey)}`;
};

export default router;
