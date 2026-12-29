import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDB } from './config/db.js';
import authRoutes from './routes/authRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import shopRoutes from './routes/shopRoutes.js';
import agentRoutes from './routes/agentRoutes.js';
import phoneRoutes from './routes/phoneRoutes.js';
import connectorRoutes from './routes/connectorRoutes.js';
import { startConnectorQueueWorker } from './services/deviceConnector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5070;
const IS_VERCEL = Boolean(process.env.VERCEL);

app.use(cors());
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', async (req, res) => {
  try {
    await connectDB();
    res.json({
      status: 'ONLINE',
      db: 'CONNECTED',
      mode: IS_VERCEL ? 'SERVERLESS_CLOUD' : 'LOCAL_SERVER',
      service: 'ecopyprint API'
    });
  } catch (err) {
    res.status(500).json({ status: 'ERROR', db: 'DISCONNECTED', error: err.message });
  }
});

// Zero-install Live Phone Receiver page
app.get('/phone', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'phone.html'));
});

app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    res.status(500).json({ success: false, error: `Database error: ${err.message}` });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/shop', shopRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api/phone', phoneRoutes);
app.use('/api/connector', connectorRoutes);

// Only run the local hardware FIFO worker & listen when NOT deployed as Vercel serverless
if (!IS_VERCEL) {
  connectDB()
    .then(() => {
      startConnectorQueueWorker();
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`[ecopyprint server] Running on http://0.0.0.0:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('[ecopyprint server] Startup failed:', err.message);
      process.exit(1);
    });
}

export default app;
