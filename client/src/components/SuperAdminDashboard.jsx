import React, { useState, useEffect, useCallback } from 'react';
import {
  IndianRupee,
  Store,
  Wifi,
  WifiOff,
  Printer,
  Users,
  Plus,
  RefreshCw,
  Eye,
  X,
  CheckCircle2,
  XCircle,
  AlertCircle,
  ListOrdered
} from 'lucide-react';
import { apiFetch } from '../api';
import JobPreviewDrawer, { triggerBrowserPrint } from './JobPreviewDrawer';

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

export default function SuperAdminDashboard({ onInspectShop }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('shops'); // 'shops' | 'owners' | 'jobs'
  const [jobKioskFilter, setJobKioskFilter] = useState('ALL');
  const [previewJob, setPreviewJob] = useState(null);

  // Create Owner modal
  const [showOwnerModal, setShowOwnerModal] = useState(false);
  const [ownerForm, setOwnerForm] = useState({ name: '', email: '', password: '', kioskId: '', phone: '' });
  const [ownerMsg, setOwnerMsg] = useState('');

  // Create Kiosk modal
  const [showKioskModal, setShowKioskModal] = useState(false);
  const [kioskForm, setKioskForm] = useState({
    kioskId: '',
    name: '',
    location: '',
    supportsColor: true,
    bwPerPage: 2,
    colorPerPage: 10
  });
  const [kioskMsg, setKioskMsg] = useState('');

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiFetch('/api/admin/overview');
      setData(res);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
    const interval = setInterval(loadOverview, 3000);
    return () => clearInterval(interval);
  }, [loadOverview]);

  const handleCreateOwner = async (e) => {
    e.preventDefault();
    setOwnerMsg('');
    try {
      await apiFetch('/api/admin/owners', {
        method: 'POST',
        body: JSON.stringify(ownerForm)
      });
      setShowOwnerModal(false);
      setOwnerForm({ name: '', email: '', password: '', kioskId: '', phone: '' });
      loadOverview();
    } catch (err) {
      setOwnerMsg(err.message);
    }
  };

  const handleToggleOwner = async (owner) => {
    try {
      await apiFetch(`/api/admin/owners/${owner._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !owner.isActive })
      });
      loadOverview();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCreateKiosk = async (e) => {
    e.preventDefault();
    setKioskMsg('');
    try {
      await apiFetch('/api/admin/kiosks', {
        method: 'POST',
        body: JSON.stringify(kioskForm)
      });
      setShowKioskModal(false);
      setKioskForm({ kioskId: '', name: '', location: '', supportsColor: true, bwPerPage: 2, colorPerPage: 10 });
      loadOverview();
    } catch (err) {
      setKioskMsg(err.message);
    }
  };

  const handleUpdateJobStatus = async (job, status) => {
    try {
      const res = await apiFetch(`/api/shop/job/${job.jobId}/status?kioskId=${encodeURIComponent(job.kioskId)}`, {
        method: 'POST',
        body: JSON.stringify({ status })
      });
      if (previewJob?.jobId === job.jobId && res?.job) {
        setPreviewJob(res.job);
      }
      loadOverview();
    } catch (err) {
      setError(err.message);
    }
  };

  if (loading) {
    return <div className="py-16 text-center text-xs font-mono text-slate-500">Loading all shops & revenue...</div>;
  }

  const summary = data?.summary || {};
  const shops = data?.shops || [];
  const owners = data?.owners || [];
  const recentJobs = data?.recentJobs || [];
  const activeQueue = recentJobs
    .filter((j) => ['QUEUED', 'PROCESSING', 'PRINTING'].includes(j.status))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const filteredJobs = jobKioskFilter === 'ALL' ? recentJobs : recentJobs.filter((j) => j.kioskId === jobKioskFilter);
  const maxShopRevenue = Math.max(1, ...shops.map((s) => s.stats?.totalRevenue || 0));

  return (
    <div className="space-y-5">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-950">Super Admin Control Center</h1>
          <p className="text-xs text-slate-500">All shops, revenue & printer connections on the left • Live print queue on the right</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={loadOverview}
            className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <button
            onClick={() => {
              setKioskMsg('');
              setShowKioskModal(true);
            }}
            className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> New Shop
          </button>
          <button
            onClick={() => {
              setOwnerMsg('');
              setOwnerForm((f) => ({ ...f, kioskId: shops[0]?.kioskId || '' }));
              setShowOwnerModal(true);
            }}
            className="px-3 py-1.5 rounded-md bg-black hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Shop Owner
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {/* SPLIT LAYOUT: LEFT = ALL DETAILS | RIGHT = LIVE QUEUE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: KPIs, REVENUE, SHOPS, OWNERS, HISTORY */}
        <div className="lg:col-span-8 space-y-5 min-w-0">
          {/* Global KPI Cards */}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <IndianRupee className="w-3.5 h-3.5 text-slate-700" /> Total Revenue
              </p>
              <p className="text-xl font-black font-mono text-slate-950 mt-1">₹{(summary.totalRevenue || 0).toFixed(2)}</p>
              <p className="text-[10px] text-emerald-700 font-mono mt-0.5">Today: ₹{(summary.todayRevenue || 0).toFixed(2)}</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <Printer className="w-3.5 h-3.5 text-slate-700" /> Total Jobs
              </p>
              <p className="text-xl font-black font-mono text-slate-950 mt-1">{summary.totalJobs || 0}</p>
              <p className="text-[10px] text-slate-500 font-mono mt-0.5">
                {summary.completedJobs || 0} done • {summary.activeQueueCount || 0} live
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-emerald-600" /> PC Agents
              </p>
              <p className="text-xl font-black font-mono text-slate-950 mt-1">
                {summary.onlineAgentsCount || 0} / {summary.totalShops || 0}
              </p>
              <p className="text-[10px] text-slate-500 font-mono mt-0.5">Connected live</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-slate-700" /> Shop Owners
              </p>
              <p className="text-xl font-black font-mono text-slate-950 mt-1">{summary.totalOwners || 0}</p>
              <p className="text-[10px] text-slate-500 font-mono mt-0.5">{summary.totalShops || 0} shops</p>
            </div>
          </div>

          {/* Revenue by Shop Bars */}
          {shops.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-sm space-y-3">
              <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Revenue Breakdown by Shop</h2>
              <div className="space-y-2.5">
                {shops.map((s) => {
                  const rev = s.stats?.totalRevenue || 0;
                  const pct = Math.max(rev > 0 ? 4 : 0, Math.round((rev / maxShopRevenue) * 100));
                  return (
                    <div key={s.kioskId} className="space-y-1">
                      <div className="flex justify-between text-xs gap-2">
                        <span className="font-semibold text-slate-800 truncate">
                          <span className="font-mono text-[11px] text-slate-500 mr-1.5">{s.kioskId}</span>
                          {s.name}
                        </span>
                        <span className="font-mono font-bold text-slate-950 shrink-0">
                          ₹{rev.toFixed(2)} <span className="text-[10px] font-normal text-slate-500">({s.stats?.totalJobs || 0})</span>
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full bg-black rounded-full transition-all" style={{ width: `${pct}%` }}></div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tabs */}
          <div className="flex items-center gap-2 border-b border-slate-200 overflow-x-auto">
            {[
              { id: 'shops', label: `All Shops (${shops.length})`, icon: Store },
              { id: 'owners', label: `Shop Owners (${owners.length})`, icon: Users },
              { id: 'jobs', label: `All Print Jobs (${recentJobs.length})`, icon: ListOrdered }
            ].map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`px-3.5 py-2.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === id
                    ? 'border-black text-black'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>

          {/* TAB 1: SHOPS */}
          {activeTab === 'shops' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] text-slate-600 uppercase font-mono">
                    <tr>
                      <th className="px-4 py-3">Shop / Kiosk</th>
                      <th className="px-4 py-3">Owner</th>
                      <th className="px-4 py-3">PC Agent</th>
                      <th className="px-4 py-3">Revenue</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shops.map((s) => (
                      <tr key={s.kioskId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="font-bold text-slate-900">{s.name}</p>
                          <p className="text-[11px] font-mono text-slate-500">{s.kioskId} • {s.supportsColor ? 'B&W+Color' : 'B&W Only'}</p>
                        </td>
                        <td className="px-4 py-3">
                          {s.owner ? (
                            <div>
                              <p className="font-semibold text-slate-800">{s.owner.name}</p>
                              <p className="text-[10px] text-slate-500">{s.owner.email}</p>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">Unassigned</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="space-y-0.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${
                                s.agentOnline
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-500 border-slate-200'
                              }`}
                            >
                              {s.agentOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                              {s.agentOnline ? 'CONNECTED' : 'OFFLINE'}
                            </span>
                            <p className="text-[10px] text-slate-500 truncate max-w-[140px]">{s.agentPrinterName}</p>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-mono font-bold text-slate-950">₹{(s.stats?.totalRevenue || 0).toFixed(2)}</p>
                          <p className="text-[10px] text-slate-500 font-mono">{s.stats?.activeQueueCount || 0} in queue</p>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => onInspectShop(s.kioskId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-black hover:text-white hover:border-black text-[11px] font-bold transition-colors cursor-pointer"
                          >
                            <Eye className="w-3 h-3" /> Open
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: OWNERS */}
          {activeTab === 'owners' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] text-slate-600 uppercase font-mono">
                    <tr>
                      <th className="px-4 py-3">Name</th>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-4 py-3">Shop</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {owners.length === 0 ? (
                      <tr>
                        <td colSpan="5" className="px-4 py-8 text-center text-slate-400">
                          No shop owners yet.
                        </td>
                      </tr>
                    ) : (
                      owners.map((o) => (
                        <tr key={o._id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-bold text-slate-900">{o.name}</td>
                          <td className="px-4 py-3 font-mono text-slate-600">{o.email}</td>
                          <td className="px-4 py-3 font-mono font-bold text-slate-900">{o.kioskId}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${
                                o.isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-red-50 text-red-700 border-red-200'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" /> {o.isActive ? 'ACTIVE' : 'DISABLED'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => handleToggleOwner(o)}
                              className="px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100 text-[11px] font-semibold cursor-pointer"
                            >
                              {o.isActive ? 'Disable' : 'Enable'}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: ALL PRINT JOBS */}
          {activeTab === 'jobs' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">Filter Shop:</span>
                <select
                  value={jobKioskFilter}
                  onChange={(e) => setJobKioskFilter(e.target.value)}
                  className="bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-xs font-mono"
                >
                  <option value="ALL">ALL SHOPS</option>
                  {shops.map((s) => (
                    <option key={s.kioskId} value={s.kioskId}>
                      {s.kioskId} — {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[10px] text-slate-600 uppercase font-mono">
                      <tr>
                        <th className="px-4 py-3">Job</th>
                        <th className="px-4 py-3">Document</th>
                        <th className="px-4 py-3">Amount</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredJobs.length === 0 ? (
                        <tr>
                          <td colSpan="5" className="px-4 py-8 text-center text-slate-400">
                            No print jobs found.
                          </td>
                        </tr>
                      ) : (
                        filteredJobs.map((j) => (
                          <tr key={j.jobId} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <p className="font-mono font-bold text-slate-900">{j.jobId}</p>
                              <p className="text-[10px] font-mono text-slate-500">{j.kioskId}</p>
                            </td>
                            <td className="px-4 py-3 max-w-[180px]">
                              <p className="truncate text-slate-800">{j.fileName}</p>
                              <p className="text-[10px] text-slate-500">{j.pagesToPrintCount}pg × {j.copies} • {j.isColor ? 'Color' : 'B&W'}</p>
                            </td>
                            <td className="px-4 py-3 font-mono font-bold">₹{Number(j.totalCost || 0).toFixed(2)}</td>
                            <td className="px-4 py-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${STATUS_BADGE[j.status] || 'bg-slate-100 border-slate-200'}`}>
                                {j.status}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  onClick={() => setPreviewJob(j)}
                                  className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[10px] font-bold cursor-pointer"
                                >
                                  Preview
                                </button>
                                {!j.isFilePurged && (j.storageUrl || j.cloudinaryUrl) && (
                                  <button
                                    onClick={() => triggerBrowserPrint(j)}
                                    className="px-2 py-1 rounded bg-black hover:bg-zinc-800 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    Print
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
          )}
        </div>

        {/* RIGHT COLUMN: STICKY LIVE PRINT QUEUE */}
        <div className="lg:col-span-4 lg:sticky lg:top-20 space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <h2 className="text-xs font-black text-slate-950 uppercase tracking-wider">Live Print Queue</h2>
              </div>
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-black text-white">
                {activeQueue.length}
              </span>
            </div>

            {activeQueue.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Printer className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-bold text-slate-700">Queue is Clear</p>
                <p className="text-[11px] text-slate-400">
                  New paid print jobs across all shops will appear here live.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[70vh] overflow-y-auto">
                {activeQueue.map((job, idx) => (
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
                          <span className="font-mono text-[10px] font-bold text-slate-500 shrink-0">{job.kioskId}</span>
                        </div>
                        <p className="text-[11px] text-slate-700 truncate">{job.fileName}</p>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${STATUS_BADGE[job.status] || ''}`}>
                            {job.status}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500">
                            {job.isColor ? 'Color' : 'B&W'} • {job.copies}x • ₹{Number(job.totalCost || 0).toFixed(0)}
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
                        onClick={() => handleUpdateJobStatus(job, 'COMPLETED')}
                        className="py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold flex items-center justify-center cursor-pointer"
                        title="Mark Completed"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleUpdateJobStatus(job, 'FAILED_PAPER_JAM')}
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

      {/* CREATE SHOP OWNER MODAL */}
      {showOwnerModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-950">Create Shop Owner Account</h3>
              <button onClick={() => setShowOwnerModal(false)} className="text-slate-400 hover:text-black cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {ownerMsg && <p className="text-xs text-red-600 bg-red-50 border border-red-200 p-2 rounded">{ownerMsg}</p>}
            <form onSubmit={handleCreateOwner} className="space-y-3">
              <input
                required
                placeholder="Owner Name"
                value={ownerForm.name}
                onChange={(e) => setOwnerForm({ ...ownerForm, name: e.target.value })}
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-xs"
              />
              <input
                required
                type="email"
                placeholder="Login Email (e.g. ex02@ecopy.io)"
                value={ownerForm.email}
                onChange={(e) => setOwnerForm({ ...ownerForm, email: e.target.value })}
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-xs"
              />
              <input
                required
                type="password"
                minLength={6}
                placeholder="Password (min 6 chars)"
                value={ownerForm.password}
                onChange={(e) => setOwnerForm({ ...ownerForm, password: e.target.value })}
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-xs font-mono"
              />
              <select
                required
                value={ownerForm.kioskId}
                onChange={(e) => setOwnerForm({ ...ownerForm, kioskId: e.target.value })}
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-xs font-mono"
              >
                {shops.map((s) => (
                  <option key={s.kioskId} value={s.kioskId}>
                    {s.kioskId} — {s.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="w-full py-2.5 rounded-md bg-black hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer"
              >
                Create Shop Owner
              </button>
            </form>
          </div>
        </div>
      )}

      {/* CREATE NEW SHOP MODAL */}
      {showKioskModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-950">Add New Shop / Kiosk</h3>
              <button onClick={() => setShowKioskModal(false)} className="text-slate-400 hover:text-black cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {kioskMsg && <p className="text-xs text-red-600 bg-red-50 border border-red-200 p-2 rounded">{kioskMsg}</p>}
            <form onSubmit={handleCreateKiosk} className="space-y-3">
              <input
                required
                placeholder="Shop / Kiosk ID (e.g. EX-05)"
                value={kioskForm.kioskId}
                onChange={(e) => setKioskForm({ ...kioskForm, kioskId: e.target.value })}
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-xs font-mono uppercase"
              />
              <input
                required
                placeholder="Shop Name"
                value={kioskForm.name}
                onChange={(e) => setKioskForm({ ...kioskForm, name: e.target.value })}
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-xs"
              />
              <input
                required
                placeholder="Address / Location"
                value={kioskForm.location}
                onChange={(e) => setKioskForm({ ...kioskForm, location: e.target.value })}
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.5"
                  placeholder="B&W ₹/pg"
                  value={kioskForm.bwPerPage}
                  onChange={(e) => setKioskForm({ ...kioskForm, bwPerPage: e.target.value })}
                  className="border border-slate-300 rounded-md px-3 py-2 text-xs font-mono"
                />
                <input
                  type="number"
                  step="0.5"
                  placeholder="Color ₹/pg"
                  value={kioskForm.colorPerPage}
                  onChange={(e) => setKioskForm({ ...kioskForm, colorPerPage: e.target.value })}
                  className="border border-slate-300 rounded-md px-3 py-2 text-xs font-mono"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={kioskForm.supportsColor}
                  onChange={(e) => setKioskForm({ ...kioskForm, supportsColor: e.target.checked })}
                />
                Supports Color Printing
              </label>
              <button
                type="submit"
                className="w-full py-2.5 rounded-md bg-black hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer"
              >
                Create Shop
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Side Preview Drawer */}
      <JobPreviewDrawer
        job={previewJob}
        onClose={() => setPreviewJob(null)}
        onUpdateStatus={(jobId, status) => handleUpdateJobStatus(previewJob, status)}
      />
    </div>
  );
}
