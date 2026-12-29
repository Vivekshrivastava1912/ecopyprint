import React, { useState, useEffect, useCallback } from 'react';
import {
  IndianRupee,
  Printer,
  Wifi,
  Usb,
  Smartphone,
  RefreshCw,
  ListOrdered,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Eye,
  Plug,
  Unplug,
  Pause,
  Play,
  Plus,
  Download,
  ShieldCheck,
  AlertTriangle
} from 'lucide-react';
import { apiFetch } from '../api';
import JobPreviewDrawer, { triggerBrowserPrint } from './JobPreviewDrawer';
import { downloadShopConnectorBat } from '../utils/downloadConnector';

const STATUS_BADGE = {
  QUEUED: 'bg-amber-50 text-amber-700 border-amber-200',
  PROCESSING: 'bg-blue-50 text-blue-700 border-blue-200',
  PRINTING: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  COLLECTED_PURGED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  TIMEOUT_PURGED: 'bg-slate-100 text-slate-600 border-slate-200',
  FAILED_TEST_CASE: 'bg-red-50 text-red-700 border-red-200',
  FAILED_PAPER_JAM: 'bg-red-50 text-red-700 border-red-200'
};

export default function ShopOwnerDashboard({ kioskIdOverride, isSuperAdminView = false }) {
  const [data, setData] = useState(null);
  const [devices, setDevices] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [connectingId, setConnectingId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [previewJob, setPreviewJob] = useState(null);

  // Manual Wi-Fi Printer IP option
  const [showWifiInput, setShowWifiInput] = useState(false);
  const [wifiIp, setWifiIp] = useState('');
  const [wifiPort, setWifiPort] = useState('9100');
  const [driverHealth, setDriverHealth] = useState(null);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [installingAction, setInstallingAction] = useState('');

  const query = kioskIdOverride ? `?kioskId=${encodeURIComponent(kioskIdOverride)}` : '';

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/shop/overview${query}`);
      setData(res);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [query]);

  const LOCAL_BRIDGE_URL = 'http://127.0.0.1:5075';

  const scanDevices = useCallback(async () => {
    setScanning(true);
    try {
      // 1. Try local Windows PC Hardware Bridge first (works even when dashboard is deployed on Vercel!)
      try {
        const bridgeCheck = await fetch(`${LOCAL_BRIDGE_URL}/health`, { signal: AbortSignal.timeout(1500) });
        if (bridgeCheck.ok) {
          const [bDev, bDrv] = await Promise.all([
            fetch(`${LOCAL_BRIDGE_URL}/devices`).then((r) => r.json()),
            fetch(`${LOCAL_BRIDGE_URL}/drivers`).then((r) => r.json()).catch(() => null)
          ]);
          setBridgeConnected(true);
          setDevices(bDev.devices || []);
          if (bDrv?.health) setDriverHealth(bDrv.health);
          return;
        }
      } catch {
        setBridgeConnected(false);
      }

      const [devRes, drvRes] = await Promise.all([
        apiFetch(`/api/connector/devices${query}`),
        apiFetch(`/api/connector/drivers${query}`).catch(() => null)
      ]);
      setDevices(devRes.devices || []);
      // Only show driverHealth from backend if backend itself runs on Windows (never show Linux cloud as "Spooler STOPPED")
      if (drvRes?.health?.platform === 'win32') {
        setDriverHealth(drvRes.health);
      } else {
        setDriverHealth({ platform: drvRes?.health?.platform || 'linux', bridgeRequired: true });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setScanning(false);
    }
  }, [query]);

  const handleInstallAction = async (action) => {
    setInstallingAction(action);
    setError('');
    setInfoMsg('');
    try {
      // Prefer local bridge when available (works on deployed Vercel URL too!)
      let res = null;
      try {
        const br = await fetch(`${LOCAL_BRIDGE_URL}/install`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action })
        });
        if (br.ok) res = await br.json();
      } catch {
        res = null;
      }

      if (!res) {
        res = await apiFetch(`/api/connector/install${query}`, {
          method: 'POST',
          body: JSON.stringify({ action })
        });
      }
      if (res?.health) setDriverHealth(res.health);
      setInfoMsg(res.message || 'Action completed.');
      setTimeout(() => setInfoMsg(''), 5000);
      scanDevices();
    } catch (err) {
      setError(err.message);
    } finally {
      setInstallingAction('');
    }
  };

  useEffect(() => {
    loadOverview();
    scanDevices();
    const interval = setInterval(loadOverview, 2000);
    return () => clearInterval(interval);
  }, [loadOverview, scanDevices]);

  // Auto-detect when the shop owner starts the downloaded Connector on their PC (no manual refresh needed!)
  useEffect(() => {
    if (!driverHealth?.bridgeRequired || bridgeConnected) return undefined;
    const check = setInterval(() => {
      fetch(`${LOCAL_BRIDGE_URL}/health`, { signal: AbortSignal.timeout(1000) })
        .then((r) => {
          if (r.ok) {
            scanDevices();
          }
        })
        .catch(() => {});
    }, 3500);
    return () => clearInterval(check);
  }, [driverHealth?.bridgeRequired, bridgeConnected, scanDevices]);

  const handleConnect = async (device) => {
    setConnectingId(device.id || device.ip);
    setError('');
    setInfoMsg('');
    try {
      const res = await apiFetch(`/api/connector/connect${query}`, {
        method: 'POST',
        body: JSON.stringify({
          type: device.type,
          name: device.name,
          id: device.id || '',
          ip: device.ip || '',
          port: device.port || 9100
        })
      });
      setInfoMsg(res.message || `Connected to ${device.name}`);
      setShowWifiInput(false);
      setTimeout(() => setInfoMsg(''), 3500);
      loadOverview();
    } catch (err) {
      setError(err.message);
    } finally {
      setConnectingId('');
    }
  };

  const handleDisconnect = async () => {
    setError('');
    try {
      await apiFetch(`/api/connector/disconnect${query}`, { method: 'POST' });
      setInfoMsg('Device disconnected.');
      setTimeout(() => setInfoMsg(''), 3000);
      loadOverview();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleConnectWifiIp = (e) => {
    e.preventDefault();
    if (!wifiIp.trim()) return;
    handleConnect({
      id: `wifi:${wifiIp.trim()}:${wifiPort || 9100}`,
      type: 'WIFI',
      name: `Wi-Fi Printer (${wifiIp.trim()})`,
      ip: wifiIp.trim(),
      port: Number(wifiPort) || 9100
    });
  };

  const handleToggleAutoPrint = async () => {
    if (!data?.shop) return;
    try {
      await apiFetch(`/api/shop/toggle-autoprint${query}`, {
        method: 'POST',
        body: JSON.stringify({ enabled: !data.shop.autoPrintEnabled })
      });
      loadOverview();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleUpdateJobStatus = async (jobId, status) => {
    try {
      const res = await apiFetch(`/api/shop/job/${jobId}/status${query}`, {
        method: 'POST',
        body: JSON.stringify({ status })
      });
      if (previewJob?.jobId === jobId && res?.job) {
        setPreviewJob(res.job);
      }
      loadOverview();
    } catch (err) {
      setError(err.message);
    }
  };

  if (loading) {
    return <div className="py-16 text-center text-xs font-mono text-slate-500">Loading shop dashboard...</div>;
  }

  const shop = data?.shop || {};
  const stats = data?.stats || {};
  const queue = data?.queue || [];
  const history = data?.history || [];
  const connected = shop.connectedDevice && shop.connectedDevice.type !== 'NONE' ? shop.connectedDevice : null;
  const worker = shop.worker || {};

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-[11px] font-bold bg-black text-white px-2 py-0.5 rounded">
              {shop.kioskId}
            </span>
            {isSuperAdminView && (
              <span className="text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded">
                SUPER ADMIN VIEW
              </span>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-950 mt-1">{shop.name}</h1>
          <p className="text-xs text-slate-500">{shop.location}</p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleToggleAutoPrint}
            className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              shop.autoPrintEnabled
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-amber-500 hover:bg-amber-600 text-white'
            }`}
          >
            {shop.autoPrintEnabled ? (
              <>
                <Pause className="w-3.5 h-3.5" /> Auto-Send ON
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" /> Paused
              </>
            )}
          </button>
          <button
            onClick={() => {
              scanDevices();
              loadOverview();
            }}
            className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {infoMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {infoMsg}
        </div>
      )}

      {/* SPLIT LAYOUT: LEFT = DEVICE CONNECTOR + STATS + HISTORY | RIGHT = LIVE QUEUE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN */}
        <div className="lg:col-span-8 space-y-5 min-w-0">
          {/* SINGLE CLEAN ERP-STYLE DEVICE CONNECTOR */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-black text-slate-950 uppercase tracking-wider flex items-center gap-2">
                  <Plug className="w-4 h-4 text-black" /> Connected Laptop Devices
                </h2>
                <p className="text-[11px] text-slate-500">
                  Click any USB cable phone or printer below to connect — queued jobs flow one-by-one automatically.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => setShowWifiInput((v) => !v)}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Wi-Fi IP
                </button>
                <button
                  onClick={scanDevices}
                  disabled={scanning}
                  className="px-3 py-1.5 rounded-md bg-black hover:bg-zinc-800 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
                  {scanning ? 'Scanning...' : 'Scan Devices'}
                </button>
              </div>
            </div>

            {/* Active Connected Banner */}
            {connected && (
              <div className="px-5 py-3 bg-emerald-50 border-b border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-emerald-950 truncate">
                      CONNECTED: {connected.name} <span className="font-mono text-[10px] font-semibold opacity-75">({connected.type})</span>
                    </p>
                    <p className="text-[11px] text-emerald-800 truncate">
                      {worker.busy
                        ? `Sending ${worker.currentJobId}...`
                        : worker.lastError
                          ? `Last error: ${worker.lastError}`
                          : worker.lastSuccess
                            ? `Last sent: ${worker.lastSuccess}`
                            : 'Ready — waiting for queued jobs'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={handleDisconnect}
                  className="px-2.5 py-1 rounded border border-red-200 bg-white hover:bg-red-50 text-red-700 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Unplug className="w-3 h-3" /> Disconnect
                </button>
              </div>
            )}

            {/* Optional Add Wi-Fi Printer IP */}
            {showWifiInput && (
              <form onSubmit={handleConnectWifiIp} className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row gap-2">
                <input
                  required
                  value={wifiIp}
                  onChange={(e) => setWifiIp(e.target.value)}
                  placeholder="Wi-Fi Printer IP (e.g. 192.168.1.50)"
                  className="flex-1 bg-white border border-slate-300 rounded-md px-3 py-1.5 text-xs font-mono"
                />
                <input
                  type="number"
                  value={wifiPort}
                  onChange={(e) => setWifiPort(e.target.value)}
                  placeholder="Port"
                  className="w-24 bg-white border border-slate-300 rounded-md px-3 py-1.5 text-xs font-mono"
                />
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-md bg-black text-white text-xs font-bold cursor-pointer"
                >
                  Connect Wi-Fi
                </button>
              </form>
            )}

            {/* Windows Driver & Silent Print Tools Health Strip */}
            {driverHealth && driverHealth.bridgeRequired && !bridgeConnected && (
              <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-bold flex items-center gap-1.5 text-amber-950">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      Connect This Windows Shop PC (1-Time Setup)
                    </p>
                    <p className="text-[11px] text-amber-800 leading-snug">
                      1. Click <strong>Download Connector</strong> & double-click it once (already configured for <strong>{shop.kioskId}</strong>).<br />
                      2. This page auto-detects your USB phone, printers & Windows drivers within 3 seconds.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        const apiBaseUrl = import.meta.env.VITE_API_URL || window.location.origin;
                        downloadShopConnectorBat({
                          kioskId: shop.kioskId,
                          agentKey: shop.agentKey || '',
                          apiBaseUrl
                        });
                        setInfoMsg(`Downloaded Ecopy-Connector-${shop.kioskId}.bat — double-click it to connect this PC!`);
                        setTimeout(() => setInfoMsg(''), 6000);
                      }}
                      className="px-3.5 py-2 rounded-md bg-black hover:bg-zinc-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Connector ({shop.kioskId})
                    </button>
                    <button
                      type="button"
                      onClick={scanDevices}
                      className="px-3 py-2 rounded-md border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                      Check Again
                    </button>
                  </div>
                </div>
              </div>
            )}

            {driverHealth && !driverHealth.bridgeRequired && (
              <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border ${
                      driverHealth.spoolerRunning
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-red-50 text-red-700 border-red-200'
                    }`}
                  >
                    {driverHealth.spoolerRunning ? <ShieldCheck className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                    Windows Spooler: {driverHealth.spoolerRunning ? 'OK' : 'STOPPED'}
                  </span>

                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded border bg-white text-slate-700 border-slate-200">
                    Printer Drivers: {driverHealth.installedDriverCount} Installed
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border ${
                      driverHealth.sumatraInstalled
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {driverHealth.sumatraInstalled ? 'PDF Engine: SumatraPDF OK' : 'PDF Engine: SumatraPDF Missing'}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border ${
                      driverHealth.adbInstalled
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {driverHealth.adbInstalled ? 'Phone Fast USB: ADB OK' : 'Phone Fast USB: ADB Missing'}
                  </span>
                </div>

                {/* Missing Drivers Warning */}
                {driverHealth.problemPrinters?.length > 0 && (
                  <div className="p-2 rounded bg-red-50 border border-red-200 text-[11px] text-red-700 flex items-center justify-between gap-2 flex-wrap">
                    <span>
                      Missing / error driver detected:{' '}
                      <strong>{driverHealth.problemPrinters.map((p) => p.name).join(', ')}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={!!installingAction}
                      onClick={() => handleInstallAction('windows-scan')}
                      className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold cursor-pointer"
                    >
                      {installingAction === 'windows-scan' ? 'Scanning...' : 'Install / Fix Driver'}
                    </button>
                  </div>
                )}

                {/* One-Click Install Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {!driverHealth.sumatraInstalled && (
                    <button
                      type="button"
                      disabled={!!installingAction || !driverHealth.wingetAvailable}
                      onClick={() => handleInstallAction('install-sumatra')}
                      className="px-2.5 py-1 rounded-md bg-black hover:bg-zinc-800 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3 h-3" />
                      {installingAction === 'install-sumatra' ? 'Installing SumatraPDF...' : 'Install SumatraPDF (Silent PDF)'}
                    </button>
                  )}

                  {!driverHealth.adbInstalled && (
                    <button
                      type="button"
                      disabled={!!installingAction || !driverHealth.wingetAvailable}
                      onClick={() => handleInstallAction('install-adb')}
                      className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3 h-3" />
                      {installingAction === 'install-adb' ? 'Installing ADB...' : 'Install ADB (Fast Phone USB)'}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!!installingAction}
                    onClick={() => handleInstallAction('windows-scan')}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Printer className="w-3 h-3" />
                    {installingAction === 'windows-scan' ? 'Opening...' : 'Install / Add Windows Printer Driver'}
                  </button>
                </div>
              </div>
            )}

            {/* Scanned Devices List */}
            <div className="divide-y divide-slate-100">
              {devices.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  No USB phones or printers detected yet. Plug in cable and click <strong>Scan Devices</strong>.
                </div>
              ) : (
                devices.map((dev) => {
                  const isSelected =
                    connected && (connected.id === dev.id || (connected.name === dev.name && connected.type === dev.type));
                  const Icon = dev.type === 'PHONE' ? Smartphone : dev.type === 'WIFI' ? Wifi : Printer;
                  return (
                    <div
                      key={dev.id}
                      onClick={() => !isSelected && handleConnect(dev)}
                      className={`px-5 py-3.5 flex items-center justify-between gap-3 transition-colors ${
                        isSelected ? 'bg-emerald-50/40' : 'hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 border ${
                            isSelected
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-slate-100 text-slate-800 border-slate-200'
                          }`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-xs font-bold text-slate-950 truncate">{dev.name}</p>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[9px] font-mono font-bold text-slate-600">
                              {dev.type === 'PHONE' ? <Usb className="w-2.5 h-2.5" /> : dev.type === 'WIFI' ? <Wifi className="w-2.5 h-2.5" /> : <Printer className="w-2.5 h-2.5" />}
                              {dev.transport}
                            </span>
                            {(dev.type === 'PRINTER' || dev.type === 'WIFI') && (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                  dev.driverInstalled
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-red-50 text-red-700 border-red-200'
                                }`}
                              >
                                {dev.driverInstalled ? 'Driver OK' : 'Driver Missing'}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 truncate">
                            {dev.detail}
                            {dev.driverName ? ` • Driver: ${dev.driverName}` : ''}
                          </p>
                        </div>
                      </div>

                      {isSelected ? (
                        <span className="px-3 py-1.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold shrink-0">
                          CONNECTED
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={connectingId === dev.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleConnect(dev);
                          }}
                          className="px-3.5 py-1.5 rounded-md bg-black hover:bg-zinc-800 text-white text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {connectingId === dev.id ? 'Connecting...' : 'Connect'}
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Shop KPIs */}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <IndianRupee className="w-3.5 h-3.5" /> Shop Revenue
              </p>
              <p className="text-xl font-black font-mono text-slate-950 mt-1">₹{(stats.totalRevenue || 0).toFixed(2)}</p>
              <p className="text-[10px] text-emerald-700 font-mono mt-0.5">Today: ₹{(stats.todayRevenue || 0).toFixed(2)}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <ListOrdered className="w-3.5 h-3.5" /> Active Queue
              </p>
              <p className="text-xl font-black font-mono text-slate-950 mt-1">{queue.length}</p>
              <p className="text-[10px] text-slate-500 font-mono mt-0.5">One by one (FIFO)</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <Printer className="w-3.5 h-3.5" /> Completed
              </p>
              <p className="text-xl font-black font-mono text-slate-950 mt-1">{stats.completedJobs || 0}</p>
              <p className="text-[10px] text-slate-500 font-mono mt-0.5">{stats.totalPagesPrinted || 0} pages</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500">B&W / Color</p>
              <p className="text-xl font-black font-mono text-slate-950 mt-1">
                {stats.bwJobs || 0} / {stats.colorJobs || 0}
              </p>
              <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                ₹{shop.pricing?.bwPerPage ?? 2} / ₹{shop.pricing?.colorPerPage ?? 10}
              </p>
            </div>
          </div>

          {/* History Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Recent Print History</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/50 border-b border-slate-200 text-[10px] text-slate-600 uppercase font-mono">
                  <tr>
                    <th className="px-4 py-2.5">Job</th>
                    <th className="px-4 py-2.5">Document</th>
                    <th className="px-4 py-2.5">Amount</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="px-4 py-8 text-center text-slate-400">
                        No jobs for this shop yet.
                      </td>
                    </tr>
                  ) : (
                    history.map((j) => (
                      <tr key={j.jobId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono font-bold text-slate-900">{j.jobId}</td>
                        <td className="px-4 py-2.5 max-w-[180px]">
                          <p className="truncate text-slate-700">{j.fileName}</p>
                          <p className="text-[10px] text-slate-500">{j.isColor ? 'Color' : 'B&W'} • {j.copies}x • {j.pagesToPrintCount}pg</p>
                        </td>
                        <td className="px-4 py-2.5 font-mono font-bold">₹{Number(j.totalCost || 0).toFixed(2)}</td>
                        <td className="px-4 py-2.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${STATUS_BADGE[j.status] || 'bg-slate-100 border-slate-200'}`}>
                            {j.status}
                          </span>
                          {j.failureReason && (
                            <p className="text-[9px] text-red-600 truncate max-w-[160px] mt-0.5" title={j.failureReason}>
                              {j.failureReason}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              onClick={() => setPreviewJob(j)}
                              className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 text-[10px] font-bold cursor-pointer"
                            >
                              Preview
                            </button>
                            {!j.isFilePurged && ['FAILED_PAPER_JAM', 'FAILED_TEST_CASE', 'COMPLETED', 'PRINTING'].includes(j.status) && (
                              <button
                                onClick={() => handleUpdateJobStatus(j.jobId, 'QUEUED')}
                                className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 text-[10px] font-bold cursor-pointer"
                              >
                                Re-Queue
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: STICKY LIVE QUEUE */}
        <div className="lg:col-span-4 lg:sticky lg:top-20 space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <h2 className="text-xs font-black text-slate-950 uppercase tracking-wider">Live Queue (FIFO)</h2>
              </div>
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-black text-white">
                {queue.length}
              </span>
            </div>

            {queue.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Printer className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-bold text-slate-700">Queue is Clear</p>
                <p className="text-[11px] text-slate-400">
                  New paid jobs for <strong>{shop.kioskId}</strong> will execute one-by-one here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[70vh] overflow-y-auto">
                {queue.map((job, idx) => (
                  <div key={job.jobId} className="p-3.5 space-y-2.5 hover:bg-slate-50/70">
                    <div className="flex items-start gap-2.5">
                      {!job.isFilePurged && (job.storageUrl || job.cloudinaryUrl) && job.fileType !== 'pdf' ? (
                        <img
                          src={job.storageUrl || job.cloudinaryUrl}
                          alt={job.fileName}
                          onClick={() => setPreviewJob(job)}
                          className="w-12 h-14 object-cover rounded border border-slate-300 bg-white shrink-0 cursor-pointer"
                          style={{ filter: !job.isColor ? 'grayscale(100%)' : 'none' }}
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-md bg-black text-white font-mono text-xs font-bold flex items-center justify-center shrink-0">
                          #{idx + 1}
                        </div>
                      )}
                      <div className="min-w-0 flex-1 cursor-pointer" onClick={() => setPreviewJob(job)}>
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[11px] font-bold text-slate-950 truncate">
                            #{idx + 1} {job.jobId}
                          </span>
                          <span className="font-mono text-[10px] font-bold text-slate-500 shrink-0">₹{Number(job.totalCost || 0).toFixed(0)}</span>
                        </div>
                        <p className="text-[11px] text-slate-700 truncate">{job.fileName}</p>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${STATUS_BADGE[job.status] || ''}`}>
                            {job.status}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500">
                            {job.isColor ? 'Color' : 'B&W'} • {job.copies}x • {job.rotation || 0}°
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      <button
                        onClick={() => setPreviewJob(job)}
                        className="py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" /> View
                      </button>
                      <button
                        disabled={job.isFilePurged || !(job.storageUrl || job.cloudinaryUrl)}
                        onClick={() => triggerBrowserPrint(job)}
                        className="py-1.5 rounded bg-black hover:bg-zinc-800 text-white text-[10px] font-bold flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer"
                      >
                        <Printer className="w-3 h-3" /> Print
                      </button>
                      <button
                        onClick={() => handleUpdateJobStatus(job.jobId, 'COMPLETED')}
                        className="py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold flex items-center justify-center cursor-pointer"
                        title="Mark Completed"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleUpdateJobStatus(job.jobId, 'FAILED_PAPER_JAM')}
                        className="py-1.5 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[10px] font-bold flex items-center justify-center cursor-pointer"
                        title="Mark Failed"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <JobPreviewDrawer
        job={previewJob}
        onClose={() => setPreviewJob(null)}
        onUpdateStatus={handleUpdateJobStatus}
      />
    </div>
  );
}
