import crypto from 'crypto';

export const HEARTBEAT_TIMEOUT_MS = 90000; // 90s grace window so multi-copy transfers never flash OFFLINE

export const isKioskAgentOnline = (kiosk) => {
  if (!kiosk?.lastHeartbeatAt) return false;
  return Date.now() - new Date(kiosk.lastHeartbeatAt).getTime() <= HEARTBEAT_TIMEOUT_MS;
};

export const generateAgentKey = () => {
  return 'ag_' + crypto.randomBytes(18).toString('hex');
};

export const getStartOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

export const computeRevenueAndCounts = (jobs = []) => {
  const todayStart = getStartOfToday();

  let totalRevenue = 0;
  let todayRevenue = 0;
  let totalPagesPrinted = 0;
  let bwJobs = 0;
  let colorJobs = 0;
  let completedJobs = 0;
  let failedJobs = 0;
  let activeQueueCount = 0;

  for (const job of jobs) {
    const cost = Number(job.totalCost) || 0;
    const isPaid = job.paymentStatus === 'SUCCESS';
    const isToday = new Date(job.createdAt) >= todayStart;

    if (isPaid) {
      totalRevenue += cost;
      if (isToday) todayRevenue += cost;
    }

    if (['QUEUED', 'PROCESSING', 'PRINTING'].includes(job.status)) {
      activeQueueCount += 1;
    } else if (['COMPLETED', 'COLLECTED_PURGED', 'TIMEOUT_PURGED'].includes(job.status)) {
      completedJobs += 1;
      totalPagesPrinted += (Number(job.pagesToPrintCount) || 1) * (Number(job.copies) || 1);
    } else if (['FAILED_TEST_CASE', 'FAILED_PAPER_JAM'].includes(job.status)) {
      failedJobs += 1;
    }

    if (job.isColor) colorJobs += 1;
    else bwJobs += 1;
  }

  return {
    totalJobs: jobs.length,
    totalRevenue: Number(totalRevenue.toFixed(2)),
    todayRevenue: Number(todayRevenue.toFixed(2)),
    totalPagesPrinted,
    bwJobs,
    colorJobs,
    completedJobs,
    failedJobs,
    activeQueueCount
  };
};
