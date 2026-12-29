import fs from 'fs';
import os from 'os';
import net from 'net';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import Kiosk from '../models/Kiosk.js';
import PrintJob from '../models/PrintJob.js';

const execFileAsync = promisify(execFile);
const OUTBOX_DIR = path.resolve(process.cwd(), 'outbox');

// Live in-memory worker state per kiosk
const workerState = new Map();
let workerTimer = null;
let globalBusy = false;

const getState = (kioskId) => {
  if (!workerState.has(kioskId)) {
    workerState.set(kioskId, {
      busy: false,
      currentJobId: null,
      lastError: '',
      lastSuccess: '',
      lastSuccessAt: null
    });
  }
  return workerState.get(kioskId);
};

export const getConnectorWorkerState = (kioskId) => getState(kioskId);

const runPsTemp = async (scriptBody, { timeout = 30000, inheritStdio = false } = {}) => {
  const scriptPath = path.join(
    os.tmpdir(),
    `ecopy_dev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.ps1`
  );
  fs.writeFileSync(scriptPath, scriptBody, 'utf8');
  try {
    if (inheritStdio) {
      await new Promise((resolve, reject) => {
        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
          { stdio: 'inherit', windowsHide: false }
        );
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('Device transfer timed out'));
        }, timeout);
        child.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.on('exit', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(`PowerShell exited with code ${code}`));
        });
      });
      return { stdout: '', stderr: '' };
    }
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

/**
 * Checks whether Google ADB is installed and detects connected USB Android phones.
 */
const scanAdbPhones = async () => {
  try {
    const { stdout } = await execFileAsync('adb', ['devices', '-l'], { timeout: 4000 });
    return stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('List of devices') && /\bdevice\b/.test(l))
      .map((line) => {
        const serial = line.split(/\s+/)[0];
        const modelMatch = line.match(/model:([^\s]+)/);
        const model = modelMatch ? modelMatch[1].replace(/_/g, ' ') : serial;
        return {
          id: `adb:${serial}`,
          type: 'PHONE',
          transport: 'USB_ADB',
          name: model,
          detail: `USB Cable (ADB fast mode) • ${serial}`,
          serial
        };
      });
  } catch {
    return [];
  }
};

/**
 * Scans ALL physical devices currently connected to the laptop:
 *  - USB Mobile Phones (ADB or Windows MTP Portable Device)
 *  - USB / Local / Network Windows Printers
 */
export const scanConnectedDevices = async () => {
  const devices = [];

  if (process.platform === 'win32') {
    // 1. Scan ADB USB phones first (fastest & most reliable)
    const adbPhones = await scanAdbPhones();
    devices.push(...adbPhones);

    // 2. Scan Windows MTP Portable Devices (USB phones in File Transfer mode) + Printers
    const ps = `
$result = @()

# MTP Phones
try {
  $shell = New-Object -ComObject Shell.Application
  foreach ($item in $shell.NameSpace(17).Items()) {
    if ($item.Type -match 'Portable Device|Mobile Phone') {
      $result += [PSCustomObject]@{
        kind = 'PHONE'
        name = $item.Name
        port = 'USB_MTP'
        isDefault = $false
        status = 'READY'
      }
    }
  }
} catch {}

# Windows Printers (USB + Network/Wi-Fi) + real Driver check
try {
  $installedDrivers = @{}
  try {
    foreach ($drv in (Get-PrinterDriver -ErrorAction SilentlyContinue)) {
      $installedDrivers[$drv.Name] = $true
    }
  } catch {}
  $printers = Get-CimInstance Win32_Printer
  foreach ($p in $printers) {
    $isNet = ($p.PortName -match '^(\\d+\\.\\d+\\.\\d+\\.\\d+|WSD|IP_|HTTP|IPP)') -or ($p.Network -eq $true)
    $drvName = [string]$p.DriverName
    $hasDriver = [bool]($drvName -and ($installedDrivers.ContainsKey($drvName) -or ($p.PrinterStatus -ne 7 -and -not $p.WorkOffline)))
    $result += [PSCustomObject]@{
      kind = $(if ($isNet) { 'WIFI' } else { 'PRINTER' })
      name = $p.Name
      port = [string]$p.PortName
      driverName = $drvName
      driverInstalled = $hasDriver
      isDefault = [bool]$p.Default
      status = $(if ($p.WorkOffline) { 'OFFLINE' } else { 'READY' })
    }
  }
} catch {}

$result | ConvertTo-Json -Compress
`;
    try {
      const { stdout } = await runPsTemp(ps, { timeout: 12000 });
      const raw = stdout.trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of list) {
          if (item.kind === 'PHONE') {
            // Avoid duplicating a phone already detected via ADB
            const alreadyAdb = adbPhones.some((a) => a.name.toLowerCase().includes(item.name.toLowerCase()) || item.name.toLowerCase().includes(a.name.toLowerCase()));
            if (!alreadyAdb) {
              devices.push({
                id: `mtp:${item.name}`,
                type: 'PHONE',
                transport: 'USB_MTP',
                name: item.name,
                detail: 'USB Cable (File Transfer / MTP) • Photos Only',
                status: 'READY'
              });
            }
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
    } catch (err) {
      console.warn('[connector] Scan warning:', err.message);
    }
  }

  return devices;
};

const findSumatraPdf = () => {
  const candidates = [
    process.env.SUMATRA_PDF_PATH,
    'C:\\Program Files\\SumatraPDF\\SumatraPDF.exe',
    'C:\\Program Files (x86)\\SumatraPDF\\SumatraPDF.exe',
    process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}\\SumatraPDF\\SumatraPDF.exe` : ''
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || '';
};

/**
 * Send exact N copies to connected PHONE (ADB fast push OR verified Windows MTP copy).
 * Transfers ONLY printable image/PDF files — zero .txt clutter!
 */
const deliverToPhone = async (filePaths, job, device) => {
  const copies = Math.max(1, Number(job.copies) || 1);
  const rawExt = String(job.fileType || 'jpg').replace(/^\./, '').toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  const baseSafe = String(job.fileName || 'print')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .substring(0, 22);
  const modeTag = job.isColor ? 'COLOR' : 'BW';

  const stageDir = path.join(OUTBOX_DIR, job.jobId);
  fs.mkdirSync(stageDir, { recursive: true });
  const generated = [];

  for (let c = 1; c <= copies; c++) {
    for (let p = 0; p < filePaths.length; p++) {
      const pTag = filePaths.length > 1 ? `_p${p + 1}` : '';
      const dest = path.join(stageDir, `${job.jobId}_${baseSafe}_${modeTag}_copy${c}of${copies}${pTag}.${ext}`);
      fs.copyFileSync(filePaths[p], dest);
      generated.push(dest);
    }
  }

  // 1. Prefer ADB (0.1s per file, 100% synchronous, zero MTP errors!)
  if (device.id?.startsWith('adb:')) {
    const serial = device.id.slice(4);
    const remoteDir = '/sdcard/Download/EcopyPrints';
    await execFileAsync('adb', ['-s', serial, 'shell', 'mkdir', '-p', remoteDir]);
    for (const f of generated) {
      await execFileAsync('adb', ['-s', serial, 'push', f, `${remoteDir}/${path.basename(f)}`], { timeout: 30000 });
    }
    return { deliveredVia: 'USB_ADB', count: generated.length, target: `${device.name}:${remoteDir}` };
  }

  // 2. Fallback: Windows MTP USB transfer (runs directly inside user's interactive server terminal!)
  const phoneName = device.name;
  const safePhone = phoneName.replace(/'/g, "''");

  for (const f of generated) {
    const safeFile = f.replace(/'/g, "''");
    const sizeBytes = fs.statSync(f).size;
    const waitSec = Math.min(18, Math.max(7, Math.ceil(sizeBytes / (250 * 1024)) + 6));
    const ps = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject Shell.Application
$device = $shell.NameSpace(17).Items() | Where-Object { $_.Name -eq '${safePhone}' } | Select-Object -First 1
if (-not $device) { throw "Phone '${safePhone}' disconnected" }
$storage = $device.GetFolder.Items() | Select-Object -First 1
if (-not $storage) { throw "Phone storage locked - unlock screen and choose File Transfer" }
$dl = $storage.GetFolder.Items() | Where-Object { $_.Name -eq 'Download' } | Select-Object -First 1
if (-not $dl) { $dl = $storage }
$target = $dl.GetFolder.Items() | Where-Object { $_.Name -eq 'EcopyPrints' } | Select-Object -First 1
if (-not $target) {
  $dl.GetFolder.NewFolder('EcopyPrints')
  Start-Sleep -Milliseconds 1500
  $target = $dl.GetFolder.Items() | Where-Object { $_.Name -eq 'EcopyPrints' } | Select-Object -First 1
}
if (-not $target) { $target = $dl }
$target.GetFolder.CopyHere('${safeFile}', 0)
Start-Sleep -Seconds ${waitSec}
`;
    await runPsTemp(ps, (waitSec + 20) * 1000, { inheritStdio: true });
  }

  // Verify in a fresh PowerShell process
  const verifyPs = `
$shell = New-Object -ComObject Shell.Application
$device = $shell.NameSpace(17).Items() | Where-Object { $_.Name -eq '${safePhone}' } | Select-Object -First 1
if (-not $device) { throw "Phone disconnected during verify" }
$storage = $device.GetFolder.Items() | Select-Object -First 1
$dl = $storage.GetFolder.Items() | Where-Object { $_.Name -eq 'Download' } | Select-Object -First 1
$target = $dl.GetFolder.Items() | Where-Object { $_.Name -eq 'EcopyPrints' } | Select-Object -First 1
if (-not $target) { exit 0 }
foreach ($item in @($target.GetFolder.Items())) { Write-Output $item.Name }
`;
  const { stdout } = await runPsTemp(verifyPs, { timeout: 20000 });
  const existing = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const missing = generated.filter((f) => {
    const leaf = path.basename(f);
    const base = path.basename(f, path.extname(f));
    return !existing.includes(leaf) && !existing.includes(base);
  });

  if (missing.length > 0) {
    throw new Error(
      `Phone transfer incomplete (${generated.length - missing.length}/${generated.length}). Unlock phone screen & confirm File Transfer (MTP).`
    );
  }

  return { deliveredVia: 'USB_MTP', count: generated.length, target: `${phoneName}/Download/EcopyPrints` };
};

/**
 * 100% silent native Windows printing:
 *  - Exact copies loop (5 requested -> 5 printed!)
 *  - True grayscale ColorMatrix when !isColor (B&W -> pure B&W on any driver!)
 *  - PDFs via SumatraPDF CLI when installed
 */
const deliverToWindowsPrinter = async (filePaths, job, printerName) => {
  const copies = Math.max(1, Number(job.copies) || 1);
  const isColor = Boolean(job.isColor);
  const duplexVal = job.isDuplex ? 'Vertical' : 'Simplex';
  const colorMode = isColor ? 'color' : 'monochrome';
  const duplexMode = job.isDuplex ? 'duplex' : 'simplex';
  const safePrinter = String(printerName || '').replace(/'/g, "''");

  for (const filePath of filePaths) {
    if (filePath.toLowerCase().endsWith('.pdf')) {
      const sumatra = findSumatraPdf();
      if (sumatra) {
        const settings = [`${copies}x`, colorMode, duplexMode, job.pageRange && job.pageRange !== 'All' ? job.pageRange : '']
          .filter(Boolean)
          .join(',');
        await execFileAsync(sumatra, ['-print-to', printerName, '-print-settings', settings, '-silent', filePath]);
      } else {
        for (let i = 0; i < copies; i++) {
          await execFileAsync('powershell.exe', [
            '-NoProfile',
            '-Command',
            `Start-Process -FilePath '${filePath.replace(/'/g, "''")}' -Verb PrintTo -ArgumentList '${safePrinter}' -WindowStyle Hidden -PassThru | Wait-Process -Timeout 30 -ErrorAction SilentlyContinue`
          ]);
        }
      }
      continue;
    }

    const safeFile = filePath.replace(/'/g, "''");
    const ps = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${safeFile}')
$img = $src
try {
  if (-not $${isColor ? 'true' : 'false'}) {
    $bmp = New-Object System.Drawing.Bitmap($src.Width, $src.Height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $m = New-Object System.Drawing.Imaging.ColorMatrix(@(
      @(0.299,0.299,0.299,0,0),
      @(0.587,0.587,0.587,0,0),
      @(0.114,0.114,0.114,0,0),
      @(0,0,0,1,0),
      @(0,0,0,0,1)
    ))
    $a = New-Object System.Drawing.Imaging.ImageAttributes
    $a.SetColorMatrix($m)
    $g.DrawImage($src, (New-Object System.Drawing.Rectangle(0,0,$src.Width,$src.Height)), 0, 0, $src.Width, $src.Height, [System.Drawing.GraphicsUnit]::Pixel, $a)
    $a.Dispose(); $g.Dispose()
    $img = $bmp
  }
  for ($c = 1; $c -le ${copies}; $c++) {
    $doc = New-Object System.Drawing.Printing.PrintDocument
    $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
    if ('${safePrinter}' -ne '') { $doc.PrinterSettings.PrinterName = '${safePrinter}' }
    $doc.DefaultPageSettings.Color = $${isColor ? 'true' : 'false'}
    if ($doc.PrinterSettings.CanDuplex) { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::${duplexVal} }
    $doc.DefaultPageSettings.Landscape = ($img.Width -gt $img.Height)
    $doc.DocumentName = "Ecopy_${job.jobId}_copy$c"
    $doc.add_PrintPage({
      param($s, $e)
      $b = $e.MarginBounds
      $r = [Math]::Min($b.Width / $img.Width, $b.Height / $img.Height)
      $w = [int]($img.Width * $r); $h = [int]($img.Height * $r)
      $x = $b.Left + [int](($b.Width - $w) / 2); $y = $b.Top + [int](($b.Height - $h) / 2)
      $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $e.Graphics.DrawImage($img, $x, $y, $w, $h)
      $e.HasMorePages = $false
    })
    $doc.Print()
    $doc.Dispose()
  }
  Write-Output "PRINTED_OK"
} finally {
  if ($img -ne $src) { $img.Dispose() }
  $src.Dispose()
}
`;
    const { stdout } = await runPsTemp(ps, { timeout: Math.max(60000, copies * 25000) });
    if (!stdout.includes('PRINTED_OK')) {
      throw new Error(`Printing to "${printerName}" did not complete.`);
    }
  }

  return { deliveredVia: 'PRINTER', count: filePaths.length * copies, target: printerName, copies, colorMode };
};

const deliverToRawWifi = (filePaths, job, ip, port = 9100) =>
  new Promise(async (resolve, reject) => {
    const copies = Math.max(1, Number(job.copies) || 1);
    try {
      for (const fp of filePaths) {
        const buf = fs.readFileSync(fp);
        for (let c = 0; c < copies; c++) {
          await new Promise((res, rej) => {
            const sock = new net.Socket();
            sock.setTimeout(12000);
            sock.on('error', rej);
            sock.on('timeout', () => rej(new Error(`Wi-Fi printer ${ip}:${port} timed out`)));
            sock.connect(Number(port) || 9100, ip, () => {
              sock.write(buf, () => {
                sock.end();
                res();
              });
            });
          });
        }
      }
      resolve({ deliveredVia: 'WIFI_RAW_9100', count: filePaths.length * copies, target: `${ip}:${port}` });
    } catch (err) {
      reject(err);
    }
  });

const downloadToTemp = async (urls, job) => {
  const dir = path.join(os.tmpdir(), 'ecopyprint', job.jobId);
  fs.mkdirSync(dir, { recursive: true });
  const ext = String(job.fileType || 'jpg').replace(/^\./, '').toLowerCase();
  const safeExt = ext === 'jpeg' ? 'jpg' : ext;
  const out = [];
  await Promise.all(
    urls.map(async (url, idx) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const dest = path.join(dir, `page_${idx + 1}.${safeExt}`);
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      out[idx] = dest;
    })
  );
  return { dir, files: out.filter(Boolean) };
};

export const dispatchJobToDevice = async (job, device) => {
  const urls =
    Array.isArray(job.storageUrls) && job.storageUrls.length > 0
      ? job.storageUrls
      : [job.storageUrl || job.cloudinaryUrl].filter(Boolean);

  if (urls.length === 0) throw new Error('No file URL attached to this job.');

  const { dir, files } = await downloadToTemp(urls, job);
  try {
    if (device.type === 'PHONE') {
      return await deliverToPhone(files, job, device);
    }
    if (device.type === 'WIFI' && device.ip) {
      return await deliverToRawWifi(files, job, device.ip, device.port || 9100);
    }
    return await deliverToWindowsPrinter(files, job, device.name);
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
};

/**
 * Built-in server-side FIFO queue worker.
 * Runs cleanly inside `ecopyprint/server` — NO separate agent window required!
 */
const tickQueueWorker = async () => {
  if (globalBusy) return;
  globalBusy = true;

  try {
    const kiosks = await Kiosk.find({
      'connectedDevice.type': { $in: ['PHONE', 'PRINTER', 'WIFI'] },
      autoPrintEnabled: true
    });

    for (const kiosk of kiosks) {
      const st = getState(kiosk.kioskId);
      const job = await PrintJob.findOneAndUpdate(
        { kioskId: kiosk.kioskId, status: 'QUEUED' },
        {
          $set: {
            status: 'PRINTING',
            agentId: `connector:${kiosk.connectedDevice.name}`,
            lockedAt: new Date()
          }
        },
        { sort: { createdAt: 1 }, new: true }
      );

      if (!job) continue;

      st.busy = true;
      st.currentJobId = job.jobId;
      st.lastError = '';
      console.log(
        `[connector] ${kiosk.kioskId} -> ${job.jobId} (${job.copies}x ${job.isColor ? 'COLOR' : 'B&W'}) => ${kiosk.connectedDevice.type}: ${kiosk.connectedDevice.name}`
      );

      try {
        const result = await dispatchJobToDevice(job, kiosk.connectedDevice);
        job.status = 'COMPLETED';
        job.printedAt = new Date();
        job.failureReason = '';
        await job.save();
        st.lastSuccess = `${job.jobId} sent (${result.count} file(s)) to ${result.target}`;
        st.lastSuccessAt = new Date();
        console.log(`[connector] COMPLETED ${job.jobId} -> ${JSON.stringify(result)}`);
      } catch (err) {
        job.status = 'FAILED_PAPER_JAM';
        job.failureReason = err.message;
        await job.save();
        st.lastError = `${job.jobId}: ${err.message}`;
        console.error(`[connector] FAILED ${job.jobId}: ${err.message}`);
      } finally {
        st.busy = false;
        st.currentJobId = null;
      }
      // Process strictly ONE job per tick so queue stays strictly sequential & responsive
      break;
    }
  } catch (err) {
    console.warn('[connector] Worker tick warning:', err.message);
  } finally {
    globalBusy = false;
  }
};

export const startConnectorQueueWorker = () => {
  if (workerTimer) return;
  workerTimer = setInterval(tickQueueWorker, 2000);
  console.log('[connector] Built-in FIFO Device Queue Worker started (every 2s)');
};

/**
 * Checks Windows printer driver health, Print Spooler, SumatraPDF (silent PDF printing),
 * ADB (fast USB phone transfer), and flags any plugged-in PnP printers missing drivers.
 */
export const getSystemDriverHealth = async () => {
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
  let problemPrinters = [];
  let wingetAvailable = false;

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
    $probs += [PSCustomObject]@{ name = [string]$dev.FriendlyName; status = [string]$dev.Status; class = [string]$dev.Class }
  }
} catch {}
[PSCustomObject]@{
  spoolerRunning = $spool
  installedDriverCount = $drvCount
  wingetAvailable = $wg
  problemPrinters = $probs
} | ConvertTo-Json -Compress -Depth 3
`;
    try {
      const { stdout } = await runPsTemp(ps, { timeout: 10000 });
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
      // keep defaults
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

/**
 * Triggers safe, allowlisted Windows driver / tool install actions.
 */
export const runDriverInstallAction = async (action) => {
  if (process.platform !== 'win32') {
    throw new Error('Driver installation controls are supported on Windows only.');
  }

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
    await execFileAsync(
      'winget',
      [
        'install',
        '--id',
        'SumatraPDF.SumatraPDF',
        '-e',
        '--silent',
        '--accept-package-agreements',
        '--accept-source-agreements'
      ],
      { timeout: 180000 }
    );
    return { message: 'SumatraPDF installed! Silent PDF printing is now ready.' };
  }

  if (action === 'install-adb') {
    await execFileAsync(
      'winget',
      [
        'install',
        '--id',
        'Google.PlatformTools',
        '-e',
        '--silent',
        '--accept-package-agreements',
        '--accept-source-agreements'
      ],
      { timeout: 180000 }
    );
    return { message: 'Android Platform Tools (ADB) installed! Restart server once to enable instant USB phone transfers.' };
  }

  throw new Error(`Unsupported install action: ${action}`);
};
