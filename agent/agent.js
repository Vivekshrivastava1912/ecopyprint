import 'dotenv/config';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveEffectiveConfig, getConnectorStatus, dispatchPrintJob } from './connectors/index.js';
import { startLocalBridgeServer } from './bridge.js';

const API_BASE_URL = (process.env.API_BASE_URL || 'http://localhost:5070').replace(/\/$/, '');
const KIOSK_ID = process.env.KIOSK_ID || 'EX-01';
const AGENT_KEY = process.env.AGENT_KEY || '';
const AGENT_ID = process.env.AGENT_ID || `${os.hostname()}-agent`;
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 1500);
const HEARTBEAT_INTERVAL_MS = Number(process.env.HEARTBEAT_INTERVAL_MS || 5000);
const VERSION = '2.1.0';

if (!AGENT_KEY) {
  console.error('[agent] ERROR: AGENT_KEY missing in agent/.env. Copy it from Shop Owner Dashboard -> PC Agent Setup.');
  process.exit(1);
}

const headers = {
  'Content-Type': 'application/json',
  'x-agent-key': AGENT_KEY
};

let currentStatusLabel = 'Initializing...';
let liveConnectionConfig = null;
let lastConfigSignature = '';
let isBusy = false;
let heartbeatInFlight = false;

const syncConnectionConfig = (incoming) => {
  if (!incoming || !incoming.connectionMode) return;
  const sig = JSON.stringify(incoming);
  if (sig !== lastConfigSignature) {
    lastConfigSignature = sig;
    liveConnectionConfig = incoming;
    const desc =
      incoming.connectionMode === 'WIFI'
        ? `WIFI (${incoming.wifiPrinterIp || incoming.wifiPrinterName || 'not set'}:${incoming.wifiPrinterPort || 9100})`
        : `CABLE (${incoming.cableTarget || 'PHONE'}${incoming.usbPrinterName ? ' - ' + incoming.usbPrinterName : ''})`;
    console.log(`[config] Active route switched live -> ${desc}`);
  }
};

const apiRequest = async (endpoint, options = {}, retries = 2) => {
  const sep = endpoint.includes('?') ? '&' : '?';
  const url = `${API_BASE_URL}${endpoint}${sep}kioskId=${encodeURIComponent(KIOSK_ID)}`;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data?.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    } catch (err) {
      // Do not retry 4xx auth/validation errors
      if (err.status && err.status >= 400 && err.status < 500) throw err;
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
};

const sendHeartbeat = async () => {
  if (heartbeatInFlight) return;
  heartbeatInFlight = true;
  try {
    // Only scan USB/MTP when idle; reuse cached label during active transfer so heartbeat never drops!
    if (!isBusy) {
      const conn = await getConnectorStatus(liveConnectionConfig);
      currentStatusLabel = conn.label;
    }
    const res = await apiRequest('/api/agent/heartbeat', {
      method: 'POST',
      body: JSON.stringify({
        kioskId: KIOSK_ID,
        printerName: currentStatusLabel,
        agentId: AGENT_ID,
        version: VERSION
      })
    });
    if (res.connectionConfig) {
      syncConnectionConfig(res.connectionConfig);
    }
    const autoText = res.autoPrintEnabled ? 'AUTO-PRINT ON' : 'PAUSED';
    console.log(`[heartbeat] ${KIOSK_ID} | ${currentStatusLabel} | Queue: ${res.queueCount} | ${autoText}`);
  } catch (err) {
    console.warn(`[heartbeat] Warning: ${err.message}`);
  } finally {
    heartbeatInFlight = false;
  }
};

const reportStatus = async (jobId, status, reason = '') => {
  await apiRequest(`/api/agent/job/${jobId}/status`, {
    method: 'POST',
    body: JSON.stringify({ kioskId: KIOSK_ID, status, reason })
  });
};

const downloadFileToTemp = async (url, targetPath) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(targetPath, buffer);
  return targetPath;
};

const processNextJob = async () => {
  if (isBusy) return;
  isBusy = true;

  const tempPaths = [];
  let activeJobId = null;

  try {
    const res = await apiRequest(`/api/agent/queue/next?agentId=${encodeURIComponent(AGENT_ID)}`, {}, 1);
    if (!res?.job) return;

    if (res.connectionConfig) {
      syncConnectionConfig(res.connectionConfig);
    }
    const job = res.job;
    activeJobId = job.jobId;
    console.log(
      `[job] Claimed ${job.jobId} (${job.fileName}) | ${job.copies}x | ${job.isColor ? 'COLOR' : 'B&W'} | ${job.isDuplex ? 'DUPLEX' : 'SINGLE'}`
    );

    await reportStatus(job.jobId, 'PRINTING');

    const jobDir = path.join(os.tmpdir(), 'ecopyprint', job.jobId);
    fs.mkdirSync(jobDir, { recursive: true });

    const files = Array.isArray(job.files) ? job.files : [];
    if (files.length === 0) {
      throw new Error('No downloadable file URL attached to job.');
    }

    // Download all pages in parallel for faster turnaround
    await Promise.all(
      files.map(async (f) => {
        const ext = (job.fileType || 'pdf').replace(/^\./, '').toLowerCase();
        const dest = path.join(jobDir, `page_${f.pageIndex}.${ext}`);
        await downloadFileToTemp(f.url, dest);
        tempPaths.push(dest);
      })
    );
    tempPaths.sort();

    const result = await dispatchPrintJob(tempPaths, job, liveConnectionConfig);
    await reportStatus(job.jobId, 'COMPLETED');
    console.log(`[job] COMPLETED ${job.jobId} ->`, JSON.stringify(result));
  } catch (err) {
    console.error(`[job] ERROR${activeJobId ? ' ' + activeJobId : ''}:`, err.message);
    if (activeJobId) {
      await reportStatus(activeJobId, 'FAILED_PAPER_JAM', err.message).catch(() => {});
    }
  } finally {
    for (const p of tempPaths) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
    if (activeJobId) {
      try {
        fs.rmSync(path.join(os.tmpdir(), 'ecopyprint', activeJobId), { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    isBusy = false;
  }
};

const start = async () => {
  const cfg = resolveEffectiveConfig(liveConnectionConfig);
  const conn = await getConnectorStatus(liveConnectionConfig);
  currentStatusLabel = conn.label;

  console.log('==========================================================');
  console.log(` Ecopy Print Agent v${VERSION}`);
  console.log(` API:         ${API_BASE_URL}`);
  console.log(` Kiosk ID:    ${KIOSK_ID}`);
  console.log(` Default:     ${cfg.mode} (live dashboard overrides .env)`);
  console.log(` Target:      ${currentStatusLabel}`);
  console.log(` Timings:     poll=${POLL_INTERVAL_MS}ms | heartbeat=${HEARTBEAT_INTERVAL_MS}ms`);
  console.log('==========================================================');

  await sendHeartbeat();
  startLocalBridgeServer();
  setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
  setInterval(processNextJob, POLL_INTERVAL_MS);
};

start();
