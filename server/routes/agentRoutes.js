import express from 'express';
import Kiosk from '../models/Kiosk.js';
import PrintJob from '../models/PrintJob.js';
import { requireAgentAuth } from '../middleware/auth.js';

const router = express.Router();

// All agent endpoints require valid kioskId + matching per-kiosk x-agent-key
router.use(requireAgentAuth);

// POST /api/agent/heartbeat — keeps kiosk connection status LIVE on both dashboards
router.post('/heartbeat', async (req, res) => {
  try {
    const { printerName = 'Default Printer', agentId = 'local-pc-agent', version = '1.0.0' } = req.body || {};
    const kiosk = req.kiosk;

    kiosk.agentStatus = 'CONNECTED';
    kiosk.agentPrinterName = String(printerName).substring(0, 120);
    kiosk.agentId = String(agentId).substring(0, 64);
    kiosk.agentVersion = String(version).substring(0, 20);
    kiosk.lastHeartbeatAt = new Date();

    const activeCount = await PrintJob.countDocuments({
      kioskId: kiosk.kioskId,
      status: { $in: ['QUEUED', 'PROCESSING', 'PRINTING'] }
    });
    kiosk.queueCount = activeCount;
    await kiosk.save();

    res.json({
      success: true,
      kioskId: kiosk.kioskId,
      autoPrintEnabled: kiosk.autoPrintEnabled,
      queueCount: activeCount,
      connectionConfig: {
        connectionMode: kiosk.connectionMode || 'CABLE',
        cableTarget: kiosk.cableTarget || 'PHONE',
        usbPrinterName: kiosk.usbPrinterName || '',
        wifiPrinterIp: kiosk.wifiPrinterIp || '',
        wifiPrinterPort: kiosk.wifiPrinterPort || 9100,
        wifiPrinterName: kiosk.wifiPrinterName || '',
        connectedDevice: kiosk.connectedDevice || { type: 'NONE', name: '' }
      },
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/agent/queue/next — atomically claim oldest QUEUED job for this kiosk (FIFO)
router.get('/queue/next', async (req, res) => {
  try {
    const kiosk = req.kiosk;
    if (!kiosk.autoPrintEnabled) {
      return res.json({ success: true, paused: true, job: null, message: 'Auto-print is paused by shop owner' });
    }

    const agentId = String(req.query.agentId || 'local-pc-agent').substring(0, 64);
    const job = await PrintJob.findOneAndUpdate(
      { kioskId: kiosk.kioskId, status: 'QUEUED' },
      {
        $set: {
          status: 'PROCESSING',
          agentId,
          lockedAt: new Date()
        }
      },
      { sort: { createdAt: 1 }, new: true }
    );

    if (!job) {
      return res.json({ success: true, paused: false, job: null });
    }

    const urls =
      job.storageUrls?.length > 0
        ? job.storageUrls
        : [job.storageUrl || job.cloudinaryUrl].filter(Boolean);

    res.json({
      success: true,
      paused: false,
      connectionConfig: {
        connectionMode: kiosk.connectionMode || 'CABLE',
        cableTarget: kiosk.cableTarget || 'PHONE',
        usbPrinterName: kiosk.usbPrinterName || '',
        wifiPrinterIp: kiosk.wifiPrinterIp || '',
        wifiPrinterPort: kiosk.wifiPrinterPort || 9100,
        wifiPrinterName: kiosk.wifiPrinterName || '',
        connectedDevice: kiosk.connectedDevice || { type: 'NONE', name: '' }
      },
      job: {
        jobId: job.jobId,
        kioskId: job.kioskId,
        fileName: job.fileName,
        fileType: job.fileType,
        totalPages: job.totalPages,
        pageRange: job.pageRange,
        pagesToPrintCount: job.pagesToPrintCount,
        isColor: job.isColor,
        isDuplex: job.isDuplex,
        copies: job.copies,
        rotation: job.rotation,
        filterMode: job.filterMode,
        fitMode: job.fitMode,
        watermarkText: job.watermarkText,
        storageProvider: job.storageProvider,
        files: urls.map((url, idx) => ({ pageIndex: idx + 1, url }))
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/agent/job/:jobId/status — report PRINTING | COMPLETED | FAILED_PAPER_JAM
router.post('/job/:jobId/status', async (req, res) => {
  try {
    const { status, reason = '' } = req.body || {};
    const allowed = ['PRINTING', 'COMPLETED', 'FAILED_PAPER_JAM'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, error: `Invalid status. Allowed: ${allowed.join(', ')}` });
    }

    const job = await PrintJob.findOne({ jobId: req.params.jobId, kioskId: req.kiosk.kioskId });
    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found for this kiosk' });
    }

    job.status = status;
    if (status === 'COMPLETED') job.printedAt = new Date();
    if (status === 'FAILED_PAPER_JAM') job.failureReason = reason || 'Printer error';
    await job.save();

    res.json({ success: true, jobId: job.jobId, status: job.status });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
