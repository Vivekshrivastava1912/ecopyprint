import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Kiosk from '../models/Kiosk.js';

export const getJwtSecret = () => {
  return process.env.JWT_SECRET || 'ecopyprint-dev-only-secret-change-in-prod';
};

export const signToken = (user) => {
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
      kioskId: user.kioskId || null
    },
    getJwtSecret(),
    { expiresIn: '7d' }
  );
};

export const requireAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }

    const payload = jwt.verify(token, getJwtSecret());
    const user = await User.findById(payload.sub).select('-passwordHash');
    if (!user || !user.isActive) {
      return res.status(401).json({ success: false, error: 'Account not found or disabled' });
    }

    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, error: 'Invalid or expired session token' });
  }
};

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ success: false, error: 'Access denied for your role' });
  }
  next();
};

export const requireAgentAuth = async (req, res, next) => {
  try {
    const kioskId = req.query.kioskId || req.body?.kioskId;
    const agentKey = req.headers['x-agent-key'];

    if (!kioskId || !agentKey) {
      return res.status(401).json({ success: false, error: 'Missing kioskId or x-agent-key header' });
    }

    const kiosk = await Kiosk.findOne({ kioskId });
    if (!kiosk || !kiosk.agentKey || kiosk.agentKey !== agentKey) {
      return res.status(401).json({ success: false, error: 'Invalid agent key for this kiosk' });
    }

    req.kiosk = kiosk;
    next();
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
};
