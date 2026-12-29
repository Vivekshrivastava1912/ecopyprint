import express from 'express';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import Kiosk from '../models/Kiosk.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { isKioskAgentOnline } from '../utils/stats.js';

const router = express.Router();

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ success: false, error: 'Email and password are required' });
    }

    const user = await User.findOne({ email: String(email).toLowerCase().trim() });
    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid email or password' });
    }

    if (!user.isActive) {
      return res.status(403).json({ success: false, error: 'Account is disabled. Contact Super Admin.' });
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      return res.status(401).json({ success: false, error: 'Invalid email or password' });
    }

    user.lastLoginAt = new Date();
    await user.save();

    let kiosk = null;
    if (user.kioskId) {
      const k = await Kiosk.findOne({ kioskId: user.kioskId }).select('-agentKey');
      if (k) {
        kiosk = { ...k.toObject(), agentOnline: isKioskAgentOnline(k) };
      }
    }

    const token = signToken(user);

    res.json({
      success: true,
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        kioskId: user.kioskId,
        phone: user.phone,
        lastLoginAt: user.lastLoginAt
      },
      kiosk
    });
  } catch (err) {
    console.error('[Auth Login Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
  try {
    let kiosk = null;
    if (req.user.kioskId) {
      const k = await Kiosk.findOne({ kioskId: req.user.kioskId }).select('-agentKey');
      if (k) {
        kiosk = { ...k.toObject(), agentOnline: isKioskAgentOnline(k) };
      }
    }

    res.json({
      success: true,
      user: {
        id: req.user._id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
        kioskId: req.user.kioskId,
        phone: req.user.phone,
        lastLoginAt: req.user.lastLoginAt
      },
      kiosk
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
