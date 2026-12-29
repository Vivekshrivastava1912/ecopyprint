import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { findSumatraPdf } from './connectors/windowsPrinter.js';

const execFileAsync = promisify(execFile);
const BRIDGE_PORT = Number(process.env.BRIDGE_PORT || 5075);

const runPsTemp = async (scriptBody, timeout = 12000) => {
  const scriptPath = path.join(os.tmpdir(), `ecopy_bridge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.ps1`);
  fs.writeFileSync(scriptPath, scriptBody, 'utf8');
  try {
    return await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { timeout }
    );
  } finally {
    try {
      fs.unlinkSync(scriptPath);
    } catch {
      // ignore
    }
  }
};

const scanDevices = async () => {
  const devices = [];
  if (process.platform !== 'win32') return devices;

  try {
    const { stdout } = await execFileAsync('adb', ['devices', '-l'], { timeout: 4000 });
    for (const line of stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('List of devices') && /\bdevice\b/.test(l))) {
      const serial = line.split(/\s+/)[0];
      const modelMatch = line.match(/model:([^\s]+)/);
      devices.push({
        id: `adb:${serial}`,
        type: 'PHONE',
        transport: 'USB_ADB',
        name: modelMatch ? modelMatch[1].replace(/_/g, ' ') : serial,
        detail: `USB Cable (ADB fast mode) • ${serial}`,
        status: 'READY'
      });
    }
  } catch {
    // adb optional
  }

  const ps = `
$result = @()
try {
  $shell = New-Object -ComObject Shell.Application
  foreach ($item in $shell.NameSpace(17).Items()) {
    if ($item.Type -match 'Portable Device|Mobile Phone') {
      $result += [PSCustomObject]@{ kind='PHONE'; name=$item.Name; port='USB_MTP'; driverName=''; driverInstalled=$true; isDefault=$false; status='READY' }
    }
  }
} catch {}
try {
  $installed = @{}
  foreach ($d in (Get-PrinterDriver -ErrorAction SilentlyContinue)) { $installed[$d.Name] = $true }
  foreach ($p in (Get-CimInstance Win32_Printer)) {
    $isNet = ($p.PortName -match '^(\\d+\\.\\d+\\.\\d+\\.\\d+|WSD|IP_|HTTP|IPP)') -or ($p.Network -eq $true)
    $drv = [string]$p.DriverName
    $hasDrv = [bool]($drv -and ($installed.ContainsKey($drv) -or ($p.PrinterStatus -ne 7 -and -not $p.WorkOffline)))
    $result += [PSCustomObject]@{
      kind = $(if ($isNet) { 'WIFI' } else { 'PRINTER' })
      name = $p.Name
      port = [string]$p.PortName
      driverName = $drv
      driverInstalled = $hasDrv
      isDefault = [bool]$p.Default
      status = $(if ($p.WorkOffline) { 'OFFLINE' } else { 'READY' })
    }
  }
} catch {}
$result | ConvertTo-Json -Compress
`;
  try {
    const { stdout } = await runPsTemp(ps, 12000);
    const raw = stdout.trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
        if (item.kind === 'PHONE') {
          devices.push({
            id: `mtp:${item.name}`,
            type: 'PHONE',
            transport: 'USB_MTP',
            name: item.name,
            detail: 'USB Cable (File Transfer / MTP) • Photos Only',
            status: 'READY'
          });
        } else {
          devices.push({
            id: `win:${item.name}`,
            type: item.kind,
            transport: item.kind === 'WIFI' ? 'WI-FI / LAN' : 'USB / LOCAL',
            name: item.name,
            driverName: item.driverName || '',
            driverInstalled: Boolean(item.driverInstalled),
            detail: `${item.port}${item.isDefault ? ' • Default' : ''}`,
            status: item.status
          });
        }
      }
    }
  } catch {
    // ignore
  }
  return devices;
};

const getDriverHealth = async () => {
  const sumatraPath = findSumatraPdf();
  let adbInstalled = false;
  try {
    await execFileAsync('adb', ['version'], { timeout: 3000 });
    adbInstalled = true;
  } catch {
    adbInstalled = false;
  }

  let spoolerRunning = false;
  let installedDriverCount = 0;
  let wingetAvailable = false;
  let problemPrinters = [];

  if (process.platform === 'win32') {
    const ps = `
$spool = (Get-Service -Name Spooler -ErrorAction SilentlyContinue).Status -eq 'Running'
$drvCount = @(Get-PrinterDriver -ErrorAction SilentlyContinue).Count
$wg = [bool](Get-Command winget -ErrorAction SilentlyContinue)
$probs = @()
try {
  foreach ($dev in (Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object {
    $_.Status -ne 'OK' -and ($_.Class -in @('Printer','USBPrint','PrintQueue','WPD','Unknown') -or $_.FriendlyName -match 'Printer|HP|Canon|Epson|Brother|MTP|Android')
  })) {
    $probs += [PSCustomObject]@{ name=[string]$dev.FriendlyName; status=[string]$dev.Status; class=[string]$dev.Class }
  }
} catch {}
[PSCustomObject]@{ spoolerRunning=$spool; installedDriverCount=$drvCount; wingetAvailable=$wg; problemPrinters=$probs } | ConvertTo-Json -Compress -Depth 3
`;
    try {
      const { stdout } = await runPsTemp(ps, 10000);
      const parsed = JSON.parse(stdout.trim() || '{}');
      spoolerRunning = Boolean(parsed.spoolerRunning);
      installedDriverCount = Number(parsed.installedDriverCount) || 0;
      wingetAvailable = Boolean(parsed.wingetAvailable);
      problemPrinters = Array.isArray(parsed.problemPrinters)
        ? parsed.problemPrinters
        : parsed.problemPrinters
          ? [parsed.problemPrinters]
          : [];
    } catch {
      // ignore
    }
  }

  return {
    platform: process.platform,
    spoolerRunning,
    installedDriverCount,
    sumatraInstalled: Boolean(sumatraPath),
    sumatraPath,
    adbInstalled,
    wingetAvailable,
    problemPrinters
  };
};

const runInstall = async (action) => {
  if (action === 'open-settings') {
    spawn('cmd.exe', ['/c', 'start', '', 'ms-settings:printers'], { detached: true, stdio: 'ignore' }).unref();
    return { message: 'Opened Windows Printers & Scanners settings.' };
  }
  if (action === 'windows-scan') {
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', 'pnputil /scan-devices'], { timeout: 20000 }).catch(() => {});
    spawn('cmd.exe', ['/c', 'start', '', 'ms-settings:printers'], { detached: true, stdio: 'ignore' }).unref();
    return { message: 'Triggered Windows hardware driver scan & opened Printers settings.' };
  }
  if (action === 'install-sumatra') {
    await execFileAsync('winget', ['install', '--id', 'SumatraPDF.SumatraPDF', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { timeout: 180000 });
    return { message: 'SumatraPDF installed!' };
  }
  if (action === 'install-adb') {
    await execFileAsync('winget', ['install', '--id', 'Google.PlatformTools', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { timeout: 180000 });
    return { message: 'Android Platform Tools (ADB) installed!' };
  }
  throw new Error(`Unsupported install action: ${action}`);
};

const sendJson = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true'
  });
  res.end(JSON.stringify(data));
};

export const startLocalBridgeServer = () => {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Private-Network': 'true'
      });
      res.end();
      return;
    }

    const urlPath = (req.url || '').split('?')[0];

    try {
      if (urlPath === '/health') {
        return sendJson(res, 200, { status: 'ONLINE', bridge: 'ecopyprint-local-bridge', port: BRIDGE_PORT });
      }
      if (urlPath === '/devices' && req.method === 'GET') {
        const devices = await scanDevices();
        return sendJson(res, 200, { success: true, count: devices.length, devices });
      }
      if (urlPath === '/drivers' && req.method === 'GET') {
        const health = await getDriverHealth();
        return sendJson(res, 200, { success: true, health });
      }
      if (urlPath === '/install' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            const parsed = JSON.parse(body || '{}');
            const result = await runInstall(parsed.action);
            const health = await getDriverHealth();
            sendJson(res, 200, { success: true, ...result, health });
          } catch (err) {
            sendJson(res, 500, { success: false, error: err.message });
          }
        });
        return;
      }
      sendJson(res, 404, { success: false, error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { success: false, error: err.message });
    }
  });

  server.listen(BRIDGE_PORT, '127.0.0.1', () => {
    console.log(`[bridge] Local Windows hardware bridge listening on http://127.0.0.1:${BRIDGE_PORT}`);
  });
  return server;
};
