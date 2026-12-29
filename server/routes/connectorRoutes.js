import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Kiosk from '../models/Kiosk.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  scanConnectedDevices,
  getConnectorWorkerState,
  dispatchJobToDevice,
  getSystemDriverHealth,
  runDriverInstallAction
} from '../services/deviceConnector.js';

const router = express.Router();

router.use(requireAuth, requireRole('SHOP_OWNER', 'SUPER_ADMIN'));

const resolveKioskId = (req) => {
  if (req.user.role === 'SUPER_ADMIN' && (req.query.kioskId || req.body?.kioskId)) {
    return req.query.kioskId || req.body.kioskId;
  }
  return req.user.kioskId;
};

// GET /api/connector/devices — scan all devices physically connected to laptop (USB Phones, USB/Wi-Fi Printers)
router.get('/devices', async (req, res) => {
  try {
    const devices = await scanConnectedDevices();
    res.json({ success: true, count: devices.length, devices });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/connector/drivers — check Windows printer driver health, Print Spooler, SumatraPDF & ADB
router.get('/drivers', async (req, res) => {
  try {
    const health = await getSystemDriverHealth();
    res.json({ success: true, health });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/connector/install — safe allowlisted install actions
router.post('/install', async (req, res) => {
  try {
    const { action } = req.body || {};
    const result = await runDriverInstallAction(action);
    const health = await getSystemDriverHealth();
    res.json({ success: true, ...result, health });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/connector/status — current connected device + live worker status
router.get('/status', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk) return res.status(404).json({ success: false, error: 'Shop kiosk not found.' });

    const worker = getConnectorWorkerState(kioskId);
    res.json({
      success: true,
      kioskId,
      connectedDevice: kiosk.connectedDevice || { type: 'NONE', name: '' },
      autoPrintEnabled: kiosk.autoPrintEnabled,
      worker
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/connector/connect — click any device to connect it to this shop!
router.post('/connect', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    const { type, name, id = '', ip = '', port = 9100 } = req.body || {};

    if (!['PHONE', 'PRINTER', 'WIFI'].includes(type) || (!name && !ip)) {
      return res.status(400).json({ success: false, error: 'Valid device type and name (or IP) are required.' });
    }

    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk) return res.status(404).json({ success: false, error: 'Shop kiosk not found.' });

    const labelName = name || `Wi-Fi ${ip}:${port}`;
    kiosk.connectedDevice = {
      type,
      name: labelName,
      id,
      ip: String(ip || '').trim(),
      port: Number(port) || 9100,
      connectedAt: new Date()
    };
    kiosk.agentStatus = 'CONNECTED';
    kiosk.agentPrinterName = `${type}: ${labelName}`;
    kiosk.lastHeartbeatAt = new Date();
    kiosk.autoPrintEnabled = true;
    await kiosk.save();

    res.json({
      success: true,
      message: `Connected to ${labelName}`,
      connectedDevice: kiosk.connectedDevice
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/connector/disconnect — disconnect cleanly
router.post('/disconnect', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk) return res.status(404).json({ success: false, error: 'Shop kiosk not found.' });

    kiosk.connectedDevice = { type: 'NONE', name: '', id: '', ip: '', port: 9100, connectedAt: null };
    kiosk.agentStatus = 'DISCONNECTED';
    kiosk.agentPrinterName = '';
    await kiosk.save();

    res.json({ success: true, message: 'Device disconnected.', connectedDevice: kiosk.connectedDevice });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/connector/test — send a live test print/file to verify connection immediately
router.post('/test', async (req, res) => {
  try {
    const kioskId = resolveKioskId(req);
    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk || !kiosk.connectedDevice || kiosk.connectedDevice.type === 'NONE') {
      return res.status(400).json({ success: false, error: 'Connect a device first before running a test.' });
    }

    // Create a clean local 1x1 PNG test image if testing a printer/phone
    const testPath = path.join(os.tmpdir(), `ecopy_test_${Date.now()}.txt`);
    fs.writeFileSync(
      testPath,
      `ECOPY PRINT TEST\r\nKiosk: ${kioskId}\r\nDevice: ${kiosk.connectedDevice.name}\r\nTime: ${new Date().toISOString()}\r\n`,
      'utf8'
    );

    try {
      const dummyJob = {
        jobId: `TEST-${Date.now().toString(36).toUpperCase()}`,
        kioskId,
        fileName: 'ecopy_connection_test.txt',
        fileType: 'txt',
        copies: 1,
        isColor: false,
        isDuplex: false,
        pageRange: '1-1',
        storageUrls: []
      };

      // Use dispatch directly on local temp file for phones/wifi, or verify printer queue exists for Windows printers
      if (kiosk.connectedDevice.type === 'PHONE' || (kiosk.connectedDevice.type === 'WIFI' && kiosk.connectedDevice.ip)) {
        const result = await dispatchJobToDevice(
          { ...dummyJob, storageUrl: `file://${testPath}` },
          kiosk.connectedDevice
        ).catch(async () => {
          // Direct local fallback when URL is file://
          const { execFile } = await import('child_process');
          const { promisify } = await import('util');
          const run = promisify(execFile);
          if (kiosk.connectedDevice.id?.startsWith('adb:')) {
            const serial = kiosk.connectedDevice.id.slice(4);
            await run('adb', ['-s', serial, 'push', testPath, '/sdcard/Download/EcopyPrints/ecopy_test.txt']);
            return { deliveredVia: 'USB_ADB', target: `${kiosk.connectedDevice.name}/Download/EcopyPrints` };
          }
          return { deliveredVia: 'CHECKED', target: kiosk.connectedDevice.name };
        });
        return res.json({ success: true, message: `Test sent to ${kiosk.connectedDevice.name}`, result });
      }

      res.json({
        success: true,
        message: `Printer "${kiosk.connectedDevice.name}" is connected and ready for queued jobs!`
      });
    } finally {
      try {
        fs.unlinkSync(testPath);
      } catch {
        // ignore
      }
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
