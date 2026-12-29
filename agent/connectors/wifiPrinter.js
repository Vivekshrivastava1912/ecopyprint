import fs from 'fs';
import net from 'net';
import { printViaWindowsPrinter } from './windowsPrinter.js';

/**
 * Checks TCP reachability to a Wi-Fi / LAN printer (typically port 9100 JetDirect RAW).
 */
export const checkWifiPrinterReachable = (ip, port = 9100, timeoutMs = 2500) =>
  new Promise((resolve) => {
    if (!ip) return resolve(false);
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(Number(port) || 9100, ip);
  });

/**
 * Sends a file buffer directly to a Wi-Fi / LAN printer over raw TCP socket (JetDirect port 9100).
 * Works directly with most HP, Brother, Epson, Canon, Zebra network printers without popup!
 */
const sendRawTcpPrint = (filePath, ip, port, copies = 1) =>
  new Promise((resolve, reject) => {
    const buffer = fs.readFileSync(filePath);
    let sentCount = 0;

    const sendNextCopy = () => {
      if (sentCount >= copies) return resolve({ engine: 'RAW_TCP_9100', target: `${ip}:${port}`, copies });
      const socket = new net.Socket();
      socket.setTimeout(15000);

      socket.on('error', (err) => {
        socket.destroy();
        reject(new Error(`Wi-Fi printer ${ip}:${port} error: ${err.message}`));
      });

      socket.on('timeout', () => {
        socket.destroy();
        reject(new Error(`Wi-Fi printer ${ip}:${port} timed out.`));
      });

      socket.connect(Number(port) || 9100, ip, () => {
        socket.write(buffer, () => {
          socket.end();
          sentCount += 1;
          setTimeout(sendNextCopy, 250);
        });
      });
    };

    sendNextCopy();
  });

export const getWifiPrinterStatus = async ({ ip, port = 9100, windowsPrinterName = '' }) => {
  if (ip) {
    const reachable = await checkWifiPrinterReachable(ip, port);
    return {
      online: reachable,
      label: `PRINTER_WIFI [${ip}:${port} — ${reachable ? 'REACHABLE' : 'UNREACHABLE'}]`
    };
  }
  if (windowsPrinterName) {
    return {
      online: true,
      label: `PRINTER_WIFI [Win: ${windowsPrinterName}]`
    };
  }
  return {
    online: false,
    label: 'PRINTER_WIFI [Set WIFI_PRINTER_IP or PRINTER_NAME]'
  };
};

export const printViaWifiPrinter = async (filePath, job, { ip, port = 9100, windowsPrinterName = '' }) => {
  const copies = Math.max(1, Number(job.copies) || 1);

  // If a Windows network/WSD printer queue name is configured, prefer it for exact color/duplex driver control
  if (windowsPrinterName) {
    return printViaWindowsPrinter(filePath, windowsPrinterName, job);
  }

  // Otherwise send directly over Wi-Fi RAW TCP JetDirect socket (port 9100)
  if (!ip) {
    throw new Error('PRINTER_WIFI mode requires WIFI_PRINTER_IP (or PRINTER_NAME) in agent/.env');
  }

  const reachable = await checkWifiPrinterReachable(ip, port);
  if (!reachable) {
    throw new Error(`Wi-Fi printer ${ip}:${port} is not reachable on this network.`);
  }

  return sendRawTcpPrint(filePath, ip, port, copies);
};
