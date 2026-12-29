import { getPhoneUsbStatus, sendToPhoneUsb } from './phoneUsbConnector.js';
import { detectDefaultWindowsPrinter, printViaWindowsPrinter } from './windowsPrinter.js';
import { getWifiPrinterStatus, printViaWifiPrinter } from './wifiPrinter.js';

/**
 * Resolves the active connection STRICTLY separating:
 *   - CABLE (PHONE)   -> USB cable to laptop -> connected Android phone (photo-only, exact N copies)
 *   - CABLE (PRINTER) -> USB cable to laptop -> connected USB/local printer (exact N copies + true B&W)
 *   - WIFI            -> Wi-Fi / LAN device ONLY (WIFI_PRINTER_IP:port OR Windows Wi-Fi printer queue)
 *   - DRY_RUN         -> Fallback log-only test mode
 *
 * Live dashboard settings (`liveConfig`) always override .env defaults so Shop Owner / Super Admin
 * can switch USB Cable <-> Wi-Fi in real time without restarting the agent!
 */
export const resolveEffectiveConfig = (liveConfig = null) => {
  // Prioritize unified ERP-style connectedDevice selected from the Dashboard UI!
  const dev = liveConfig?.connectedDevice;
  if (dev && dev.type && dev.type !== 'NONE' && (dev.name || dev.ip)) {
    if (dev.type === 'PHONE') return { mode: 'PHONE_USB' };
    if (dev.type === 'WIFI') {
      return {
        mode: 'PRINTER_WIFI',
        wifiPrinterIp: (dev.ip || '').trim(),
        wifiPrinterPort: Number(dev.port || 9100),
        wifiPrinterName: dev.ip ? '' : (dev.name || '').trim()
      };
    }
    return {
      mode: 'PRINTER_USB',
      usbPrinterName: (dev.name || '').trim()
    };
  }

  if (liveConfig && (liveConfig.connectionMode === 'CABLE' || liveConfig.connectionMode === 'WIFI')) {
    if (liveConfig.connectionMode === 'WIFI') {
      return {
        mode: 'PRINTER_WIFI',
        wifiPrinterIp: (liveConfig.wifiPrinterIp || process.env.WIFI_PRINTER_IP || '').trim(),
        wifiPrinterPort: Number(liveConfig.wifiPrinterPort || process.env.WIFI_PRINTER_PORT || 9100),
        wifiPrinterName: (liveConfig.wifiPrinterName || '').trim()
      };
    }

    // CABLE mode: strictly USB phone OR USB printer on the laptop
    const target = liveConfig.cableTarget === 'PRINTER' ? 'PRINTER' : 'PHONE';
    if (target === 'PHONE') {
      return { mode: 'PHONE_USB' };
    }
    return {
      mode: 'PRINTER_USB',
      usbPrinterName: (liveConfig.usbPrinterName || process.env.PRINTER_NAME || '').trim()
    };
  }

  // Fallback to .env when no liveConfig has arrived yet
  const envMode = (process.env.OUTPUT_MODE || '').toUpperCase().trim();
  if (envMode === 'PRINTER_WIFI') {
    return {
      mode: 'PRINTER_WIFI',
      wifiPrinterIp: (process.env.WIFI_PRINTER_IP || '').trim(),
      wifiPrinterPort: Number(process.env.WIFI_PRINTER_PORT || 9100),
      wifiPrinterName: (process.env.PRINTER_NAME || '').trim()
    };
  }
  if (envMode === 'PRINTER_USB') {
    return {
      mode: 'PRINTER_USB',
      usbPrinterName: (process.env.PRINTER_NAME || '').trim()
    };
  }
  if (envMode === 'PHONE_USB') {
    return { mode: 'PHONE_USB' };
  }
  return { mode: 'DRY_RUN' };
};

export const getConnectorStatus = async (liveConfig = null) => {
  const cfg = resolveEffectiveConfig(liveConfig);

  if (cfg.mode === 'PHONE_USB') {
    const st = await getPhoneUsbStatus();
    return { ...st, label: `CABLE -> ${st.label.replace(/^PHONE_USB\s*/, '')}` };
  }

  if (cfg.mode === 'PRINTER_WIFI') {
    const st = await getWifiPrinterStatus({
      ip: cfg.wifiPrinterIp,
      port: cfg.wifiPrinterPort,
      windowsPrinterName: cfg.wifiPrinterName
    });
    return { ...st, label: `WIFI -> ${st.label.replace(/^PRINTER_WIFI\s*/, '')}` };
  }

  if (cfg.mode === 'PRINTER_USB') {
    const printer = await detectDefaultWindowsPrinter(cfg.usbPrinterName);
    return { online: true, printer, label: `CABLE -> USB Printer [${printer}]` };
  }

  const printer = await detectDefaultWindowsPrinter();
  return { online: true, printer, label: `DRY_RUN [${printer}]` };
};

export const dispatchPrintJob = async (filePaths, job, liveConfig = null) => {
  const cfg = resolveEffectiveConfig(liveConfig);

  if (cfg.mode === 'PHONE_USB') {
    return sendToPhoneUsb(filePaths, job);
  }

  if (cfg.mode === 'PRINTER_WIFI') {
    const opts = {
      ip: cfg.wifiPrinterIp,
      port: cfg.wifiPrinterPort,
      windowsPrinterName: cfg.wifiPrinterName
    };
    const results = [];
    for (const fp of filePaths) {
      results.push(await printViaWifiPrinter(fp, job, opts));
    }
    return results;
  }

  if (cfg.mode === 'PRINTER_USB') {
    const printer = await detectDefaultWindowsPrinter(cfg.usbPrinterName);
    const results = [];
    for (const fp of filePaths) {
      results.push(await printViaWindowsPrinter(fp, printer, job));
    }
    return results;
  }

  console.log(
    `[DRY_RUN] Would print ${filePaths.length} file(s) | Copies: ${job.copies} | ${job.isColor ? 'COLOR' : 'B&W'}`
  );
  await new Promise((r) => setTimeout(r, 1000));
  return { engine: 'DRY_RUN', count: filePaths.length };
};
