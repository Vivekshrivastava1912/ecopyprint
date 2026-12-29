import React, { useState, useEffect } from 'react';
import {
  X,
  Printer,
  CheckCircle2,
  XCircle,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  ExternalLink,
  AlertCircle
} from 'lucide-react';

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

export function triggerBrowserPrint(job) {
  const urls =
    Array.isArray(job?.storageUrls) && job.storageUrls.length > 0
      ? job.storageUrls
      : [job?.storageUrl || job?.cloudinaryUrl].filter(Boolean);

  if (urls.length === 0 || job?.isFilePurged) {
    alert('File is already purged or unavailable for printing.');
    return;
  }

  const isPdf =
    String(job.fileType || '').toLowerCase() === 'pdf' ||
    urls[0].toLowerCase().includes('.pdf');

  if (isPdf) {
    // Open PDF directly in new tab so browser's native PDF viewer prints all pages cleanly
    const win = window.open(urls[0], '_blank', 'noopener,noreferrer');
    if (win) win.focus();
    return;
  }

  const copies = Math.max(1, Number(job.copies) || 1);
  const grayscaleCss = !job.isColor ? 'filter: grayscale(100%);' : '';
  const pagesHtml = [];

  for (let c = 0; c < copies; c++) {
    for (const url of urls) {
      pagesHtml.push(
        `<div class="sheet"><img src="${url}" style="${grayscaleCss}" /></div>`
      );
    }
  }

  const printWin = window.open('', '_blank', 'width=900,height=700');
  if (!printWin) {
    alert('Pop-up blocked! Please allow pop-ups for localhost:5174 to print.');
    return;
  }

  printWin.document.write(`<!DOCTYPE html>
<html>
<head>
  <title>Print ${job.jobId} - ${job.fileName}</title>
  <style>
    @page { size: A4; margin: 6mm; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .sheet {
      width: 100%;
      height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      page-break-after: always;
    }
    .sheet:last-child { page-break-after: auto; }
    img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
  </style>
</head>
<body>
  ${pagesHtml.join('\n')}
  <script>
    const imgs = Array.from(document.images);
    Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; })))
      .then(() => { setTimeout(() => { window.print(); }, 250); });
  </script>
</body>
</html>`);
  printWin.document.close();
}

export default function JobPreviewDrawer({ job, onClose, onUpdateStatus }) {
  const [pageIdx, setPageIdx] = useState(0);

  useEffect(() => {
    setPageIdx(0);
  }, [job?.jobId]);

  if (!job) return null;

  const urls =
    Array.isArray(job.storageUrls) && job.storageUrls.length > 0
      ? job.storageUrls
      : [job.storageUrl || job.cloudinaryUrl].filter(Boolean);

  const currentUrl = urls[pageIdx] || urls[0] || '';
  const isPdf =
    String(job.fileType || '').toLowerCase() === 'pdf' ||
    currentUrl.toLowerCase().includes('.pdf');
  const isPurged = Boolean(job.isFilePurged);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/40 backdrop-blur-[1px]" onClick={onClose}></div>

      {/* Right Side Preview Drawer */}
      <aside className="relative z-10 w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-black text-slate-950">{job.jobId}</span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${STATUS_BADGE[job.status] || 'bg-slate-100 border-slate-200'}`}>
                {job.status}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 truncate mt-0.5">{job.fileName}</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-500 hover:text-black hover:bg-slate-200 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Preview Area */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-100 overflow-hidden aspect-[3/4] flex items-center justify-center relative">
            {isPurged ? (
              <div className="text-center p-6 space-y-2">
                <CloudOff className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-xs font-bold text-slate-700">File Purged for Privacy</p>
                <p className="text-[11px] text-slate-500">
                  This document was deleted from cloud storage after receipt/timeout. Audit metadata remains saved.
                </p>
              </div>
            ) : !currentUrl ? (
              <div className="text-center p-6 space-y-2">
                <AlertCircle className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-500">No preview URL attached to this job.</p>
              </div>
            ) : isPdf ? (
              <iframe
                src={`${currentUrl}#toolbar=1&view=Fit`}
                title={`Preview ${job.jobId}`}
                className="w-full h-full border-0 bg-white"
              />
            ) : (
              <img
                src={currentUrl}
                alt={`${job.fileName} page ${pageIdx + 1}`}
                className="max-w-full max-h-full object-contain bg-white"
                style={{
                  filter: !job.isColor ? 'grayscale(100%)' : 'none'
                }}
              />
            )}
          </div>

          {/* Multi-page Switcher */}
          {!isPurged && urls.length > 1 && (
            <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5 text-xs">
              <button
                disabled={pageIdx === 0}
                onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono font-bold text-slate-800">
                Page {pageIdx + 1} / {urls.length}
              </span>
              <button
                disabled={pageIdx >= urls.length - 1}
                onClick={() => setPageIdx((p) => Math.min(urls.length - 1, p + 1))}
                className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Open Raw File Link */}
          {!isPurged && currentUrl && (
            <a
              href={currentUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full py-2 px-3 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open Full File in New Tab
            </a>
          )}

          {/* Print Specs Grid */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 grid grid-cols-2 gap-3 text-xs">
            <div>
              <p className="text-[10px] text-slate-500 uppercase font-mono">Shop / Kiosk</p>
              <p className="font-mono font-bold text-slate-900">{job.kioskId}</p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500 uppercase font-mono">Amount</p>
              <p className="font-mono font-bold text-slate-900">₹{Number(job.totalCost || 0).toFixed(2)}</p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500 uppercase font-mono">Color Mode</p>
              <p className="font-bold text-slate-900">{job.isColor ? 'Full Color' : 'Black & White'}</p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500 uppercase font-mono">Copies / Duplex</p>
              <p className="font-bold text-slate-900">
                {job.copies || 1}x • {job.isDuplex ? 'Duplex' : 'Single-sided'}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500 uppercase font-mono">Page Range</p>
              <p className="font-mono font-bold text-slate-900">{job.pageRange || 'All'} ({job.pagesToPrintCount || 1}pg)</p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500 uppercase font-mono">Rotation / Source</p>
              <p className="font-mono font-bold text-slate-900">
                {job.rotation || 0}° • {job.sourceType || 'upload'}
              </p>
            </div>
            {job.watermarkText && (
              <div className="col-span-2">
                <p className="text-[10px] text-slate-500 uppercase font-mono">Watermark</p>
                <p className="font-mono font-bold text-slate-900">{job.watermarkText}</p>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-2">
          {!isPurged && currentUrl && (
            <button
              onClick={() => triggerBrowserPrint(job)}
              className="w-full py-2.5 rounded-md bg-black hover:bg-zinc-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print Now (Browser Print Dialog)</span>
            </button>
          )}

          {onUpdateStatus && (
            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() => onUpdateStatus(job.jobId, 'COMPLETED')}
                className="py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Done
              </button>
              <button
                onClick={() => onUpdateStatus(job.jobId, 'FAILED_PAPER_JAM')}
                className="py-2 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" /> Fail
              </button>
              <button
                disabled={isPurged}
                onClick={() => onUpdateStatus(job.jobId, 'QUEUED')}
                className="py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[11px] font-bold flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Re-Queue
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
