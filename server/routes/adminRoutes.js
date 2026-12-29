import express from 'express';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import Kiosk from '../models/Kiosk.js';
import PrintJob from '../models/PrintJob.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { computeRevenueAndCounts, generateAgentKey, isKioskAgentOnline } from '../utils/stats.js';

const router = express.Router();

// Every admin route requires SUPER_ADMIN role
router.use(requireAuth, requireRole('SUPER_ADMIN'));

// GET /api/admin/overview — global stats + per-shop breakdown + owners + recent jobs
router.get('/overview', async (req, res) => {
  try {
    const [kiosks, jobs, owners] = await Promise.all([
      Kiosk.find().sort({ kioskId: 1 }),
      PrintJob.find().sort({ createdAt: -1 }),
      User.find({ role: 'SHOP_OWNER' }).select('-passwordHash').sort({ createdAt: -1 })
    ]);

    const summary = computeRevenueAndCounts(jobs);

    // Group jobs by kioskId for per-shop stats
    const jobsByKiosk = new Map();
    for (const job of jobs) {
      const id = job.kioskId || 'EX-01';
      if (!jobsByKiosk.has(id)) jobsByKiosk.set(id, []);
      jobsByKiosk.get(id).push(job);
    }

    const ownerByKiosk = new Map();
    for (const owner of owners) {
      if (owner.kioskId && !ownerByKiosk.has(owner.kioskId)) {
        ownerByKiosk.set(owner.kioskId, owner);
      }
    }

    const shopSummaries = kiosks.map((k) => {
      const kJobs = jobsByKiosk.get(k.kioskId) || [];
      const kStats = computeRevenueAndCounts(kJobs);
      const hasDevice = Boolean(k.connectedDevice && k.connectedDevice.type !== 'NONE' && k.connectedDevice.name);
      const online = hasDevice || isKioskAgentOnline(k);
      const owner = ownerByKiosk.get(k.kioskId) || null;
      return {
        kioskId: k.kioskId,
        name: k.name,
        location: k.location,
        status: k.status,
        supportsColor: k.supportsColor,
        paperLevelPercent: k.paperLevelPercent,
        tonerLevelPercent: k.tonerLevelPercent,
        autoPrintEnabled: k.autoPrintEnabled,
        agentOnline: online,
        agentStatus: online ? 'CONNECTED' : 'DISCONNECTED',
        agentPrinterName: k.agentPrinterName || 'Not reported',
        agentId: k.agentId || '',
        lastHeartbeatAt: k.lastHeartbeatAt,
        pricing: k.pricing,
        owner: owner
          ? { id: owner._id, name: owner.name, email: owner.email, isActive: owner.isActive }
          : null,
        stats: kStats
      };
    });

    const onlineAgentsCount = shopSummaries.filter((s) => s.agentOnline).length;

    res.json({
      success: true,
      summary: {
        ...summary,
        totalShops: kiosks.length,
        onlineAgentsCount,
        totalOwners: owners.length
      },
      shops: shopSummaries,
      owners,
      recentJobs: jobs.slice(0, 60)
    });
  } catch (err) {
    console.error('[Admin Overview Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/admin/jobs — filterable jobs across all shops
router.get('/jobs', async (req, res) => {
  try {
    const { kioskId, status, limit = 100 } = req.query;
    const filter = {};
    if (kioskId && kioskId !== 'ALL') filter.kioskId = kioskId;
    if (status && status !== 'ALL') filter.status = status;

    const jobs = await PrintJob.find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Number(limit) || 100, 300));

    res.json({ success: true, count: jobs.length, data: jobs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/admin/owners — create a new Shop Owner account linked to a kioskId
router.post('/owners', async (req, res) => {
  try {
    const { name, email, password, kioskId, phone = '' } = req.body || {};
    if (!name || !email || !password || !kioskId) {
      return res.status(400).json({
        success: false,
        error: 'Name, email, password, and kioskId are required.'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        error: 'Password must be at least 6 characters.'
      });
    }

    const existingUser = await User.findOne({ email: String(email).toLowerCase().trim() });
    if (existingUser) {
      return res.status(409).json({ success: false, error: 'An account with this email already exists.' });
    }

    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk) {
      return res.status(404).json({ success: false, error: `Kiosk "${kioskId}" not found.` });
    }

    if (!kiosk.agentKey) {
      kiosk.agentKey = generateAgentKey();
      await kiosk.save();
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const owner = await User.create({
      name: String(name).trim(),
      email: String(email).toLowerCase().trim(),
      passwordHash,
      role: 'SHOP_OWNER',
      kioskId,
      phone: String(phone).trim(),
      isActive: true
    });

    res.status(201).json({
      success: true,
      owner: {
        id: owner._id,
        name: owner.name,
        email: owner.email,
        role: owner.role,
        kioskId: owner.kioskId,
        phone: owner.phone,
        isActive: owner.isActive
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PATCH /api/admin/owners/:id — toggle active status or reassign kioskId / password
router.patch('/owners/:id', async (req, res) => {
  try {
    const { isActive, kioskId, password, name, phone } = req.body || {};
    const owner = await User.findOne({ _id: req.params.id, role: 'SHOP_OWNER' });
    if (!owner) {
      return res.status(404).json({ success: false, error: 'Shop owner not found.' });
    }

    if (typeof isActive === 'boolean') owner.isActive = isActive;
    if (name) owner.name = String(name).trim();
    if (typeof phone === 'string') owner.phone = phone.trim();
    if (kioskId) {
      const kiosk = await Kiosk.findOne({ kioskId });
      if (!kiosk) return res.status(404).json({ success: false, error: `Kiosk "${kioskId}" not found.` });
      owner.kioskId = kioskId;
    }
    if (password && password.length >= 6) {
      owner.passwordHash = await bcrypt.hash(password, 10);
    }

    await owner.save();
    res.json({
      success: true,
      owner: {
        id: owner._id,
        name: owner.name,
        email: owner.email,
        role: owner.role,
        kioskId: owner.kioskId,
        phone: owner.phone,
        isActive: owner.isActive
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/admin/kiosks — register a new shop/kiosk
router.post('/kiosks', async (req, res) => {
  try {
    const {
      kioskId,
      name,
      location,
      supportsColor = true,
      bwPerPage = 2,
      colorPerPage = 10
    } = req.body || {};

    if (!kioskId || !name || !location) {
      return res.status(400).json({ success: false, error: 'kioskId, name, and location are required.' });
    }

    const cleanId = String(kioskId).toUpperCase().trim();
    const existing = await Kiosk.findOne({ kioskId: cleanId });
    if (existing) {
      return res.status(409).json({ success: false, error: `Kiosk "${cleanId}" already exists.` });
    }

    const kiosk = await Kiosk.create({
      kioskId: cleanId,
      name: String(name).trim(),
      location: String(location).trim(),
      supportsColor: Boolean(supportsColor),
      pricing: {
        bwPerPage: Number(bwPerPage) || 2,
        colorPerPage: Boolean(supportsColor) ? Number(colorPerPage) || 10 : 0
      },
      status: 'ONLINE',
      autoPrintEnabled: true,
      agentKey: generateAgentKey()
    });

    res.status(201).json({ success: true, kiosk });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
