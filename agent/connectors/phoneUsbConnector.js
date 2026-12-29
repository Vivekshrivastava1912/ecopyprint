import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const ADB_REMOTE_DIR = process.env.PHONE_ADB_DIR || '/sdcard/Download/EcopyPrints';
const OUTBOX_DIR = process.env.PHONE_OUTBOX_DIR || path.resolve(process.cwd(), 'outbox');

// Cache MTP phone detection for 15s so heartbeats stay instant & never hammer USB
let cachedMtp = { checkedAt: 0, phoneName: null };
const MTP_CACHE_TTL_MS = 15000;

const ensureDir = (dir) => {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const runTempPsScript = async (scriptBody, timeout = 30000) => {
  const scriptPath = path.join(
    os.tmpdir(),
    `ecopy_mtp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.ps1`
  );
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

// Spawn with stdio: 'inherit' and windowsHide: false so Windows Shell.Application.CopyHere works reliably
const runCopyPsScript = async (scriptBody, timeoutMs = 45000) => {
  const scriptPath = path.join(
    os.tmpdir(),
    `ecopy_mtp_copy_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.ps1`
  );
  fs.writeFileSync(scriptPath, scriptBody, 'utf8');
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { stdio: 'inherit', windowsHide: false }
      );
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('MTP copy script timed out'));
      }, timeoutMs);
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`MTP copy script exited with code ${code}`));
      });
    });
  } finally {
    try {
      fs.unlinkSync(scriptPath);
    } catch {
      // ignore
    }
  }
};

const checkAdbDevice = async () => {
  try {
    const { stdout } = await execFileAsync('adb', ['devices'], { timeout: 4000 });
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('List of devices') && l.endsWith('\tdevice'));
    return lines.length > 0 ? lines[0].split('\t')[0] : null;
  } catch {
    return null;
  }
};

const detectWindowsMtpPhone = async (forceRefresh = false) => {
  if (process.platform !== 'win32') return null;
  if (!forceRefresh && Date.now() - cachedMtp.checkedAt < MTP_CACHE_TTL_MS) {
    return cachedMtp.phoneName;
  }
  const ps = `
$shell = New-Object -ComObject Shell.Application
foreach ($item in $shell.NameSpace(17).Items()) {
  if ($item.Type -match 'Portable Device|Mobile Phone') {
    Write-Output $item.Name
    exit 0
  }
}
`;
  try {
    const { stdout } = await runTempPsScript(ps, 8000);
    const name = stdout.trim() || null;
    cachedMtp = { checkedAt: Date.now(), phoneName: name };
    return name;
  } catch {
    cachedMtp = { checkedAt: Date.now(), phoneName: null };
    return null;
  }
};

const listMtpFiles = async (phoneName) => {
  const safePhone = phoneName.replace(/'/g, "''");
  const ps = `
$shell = New-Object -ComObject Shell.Application
$device = $shell.NameSpace(17).Items() | Where-Object { $_.Name -eq '${safePhone}' } | Select-Object -First 1
if (-not $device) { throw "Phone disconnected" }
$storage = $device.GetFolder.Items() | Select-Object -First 1
if (-not $storage) { throw "Phone storage locked" }
$dl = $storage.GetFolder.Items() | Where-Object { $_.Name -eq 'Download' } | Select-Object -First 1
if (-not $dl) { exit 0 }
$target = $dl.GetFolder.Items() | Where-Object { $_.Name -eq 'EcopyPrints' } | Select-Object -First 1
if (-not $target) { exit 0 }
foreach ($item in @($target.GetFolder.Items())) {
  Write-Output $item.Name
}
`;
  const { stdout } = await runTempPsScript(ps, 15000);
  return stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
};

const copySingleFileMtp = async (localPath, phoneName) => {
  const safePhone = phoneName.replace(/'/g, "''");
  const safeFile = localPath.replace(/'/g, "''");
  const sizeBytes = fs.existsSync(localPath) ? fs.statSync(localPath).size : 0;
  // Scale flush wait with file size so OPPO/ColorOS USB MTP never truncates larger images/PDFs
  const flushSeconds = Math.min(20, Math.max(8, Math.ceil(sizeBytes / (250 * 1024)) + 7));
  const ps = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject Shell.Application
$device = $shell.NameSpace(17).Items() | Where-Object { $_.Name -eq '${safePhone}' } | Select-Object -First 1
if (-not $device) { throw "Phone '${safePhone}' disconnected" }

$storage = $device.GetFolder.Items() | Select-Object -First 1
if (-not $storage) { throw "Phone storage locked - unlock screen and choose File Transfer (MTP)" }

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
Start-Sleep -Seconds ${flushSeconds}
Write-Output "COPY_OK"
`;
  await runCopyPsScript(ps, Math.max(45000, (flushSeconds + 15) * 1000));
};

const copyBatchToMtpPhone = async (localFiles, phoneName) => {
  for (const f of localFiles) {
    await copySingleFileMtp(f, phoneName);
  }

  // Verify in a fresh PowerShell process; retry any missing file once
  for (let pass = 1; pass <= 2; pass++) {
    const existing = await listMtpFiles(phoneName);
    const missingPaths = [];

    for (const localPath of localFiles) {
      const leaf = path.basename(localPath);
      const baseName = path.basename(localPath, path.extname(localPath));
      if (!existing.includes(leaf) && !existing.includes(baseName)) {
        missingPaths.push(localPath);
      }
    }

    if (missingPaths.length === 0) {
      return { verified: localFiles.length, total: localFiles.length };
    }

    if (pass === 1) {
      console.log(`[PHONE_USB/MTP] Retrying ${missingPaths.length} missing photo(s)...`);
      for (const mp of missingPaths) {
        await copySingleFileMtp(mp, phoneName);
      }
    } else {
      const missingNames = missingPaths.map((p) => path.basename(p));
      throw new Error(
        `MTP verified ${localFiles.length - missingNames.length}/${localFiles.length} file(s) on ${phoneName}. Missing: ${missingNames.join(', ')}`
      );
    }
  }

  return { verified: localFiles.length, total: localFiles.length };
};

export const getPhoneUsbStatus = async (forceRefresh = false) => {
  const adbSerial = await checkAdbDevice();
  if (adbSerial) {
    return {
      online: true,
      method: 'ADB',
      label: `PHONE_USB [ADB: ${adbSerial}]`
    };
  }

  const mtpName = await detectWindowsMtpPhone(forceRefresh);
  if (mtpName) {
    return {
      online: true,
      method: 'MTP',
      deviceName: mtpName,
      label: `PHONE_USB [MTP: ${mtpName}]`
    };
  }

  ensureDir(OUTBOX_DIR);
  return {
    online: true,
    method: 'OUTBOX',
    label: `PHONE_USB [Outbox ready - plug USB phone]`
  };
};

/**
 * PHONE_USB: Transfers ONLY the actual printable photo/PDF files (NO .txt ticket clutter on phone!).
 * Exact `job.copies` numbered copies are pushed so 5 copies requested => 5 exact files on phone.
 */
export const sendToPhoneUsb = async (filePaths, job) => {
  const copies = Math.max(1, Number(job.copies) || 1);
  const rawExt = String(job.fileType || 'jpg').replace(/^\./, '').toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  const baseSafe = String(job.fileName || 'print')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .substring(0, 22);

  const stageDir = ensureDir(path.join(OUTBOX_DIR, job.jobId));
  const generatedFiles = [];

  for (let c = 1; c <= copies; c++) {
    for (let p = 0; p < filePaths.length; p++) {
      const pageSuffix = filePaths.length > 1 ? `_p${p + 1}` : '';
      const modeTag = job.isColor ? 'COLOR' : 'BW';
      const fileName = `${job.jobId}_${baseSafe}_${modeTag}_copy${c}of${copies}${pageSuffix}.${ext}`;
      const destPath = path.join(stageDir, fileName);
      fs.copyFileSync(filePaths[p], destPath);
      generatedFiles.push(destPath);
    }
  }

  const status = await getPhoneUsbStatus(true);

  if (status.method === 'ADB') {
    await execFileAsync('adb', ['shell', 'mkdir', '-p', ADB_REMOTE_DIR]);
    for (const f of generatedFiles) {
      await execFileAsync('adb', ['push', f, `${ADB_REMOTE_DIR}/${path.basename(f)}`], { timeout: 30000 });
    }
    console.log(`[PHONE_USB/ADB] Pushed ${generatedFiles.length} photo/file(s) (${copies} copy) to ${ADB_REMOTE_DIR}`);
    return { deliveredVia: 'ADB', count: generatedFiles.length, target: ADB_REMOTE_DIR };
  }

  if (status.method === 'MTP' && status.deviceName) {
    const { verified, total } = await copyBatchToMtpPhone(generatedFiles, status.deviceName);
    console.log(`[PHONE_USB/MTP] VERIFIED ${verified}/${total} photo/file(s) on ${status.deviceName}/Download/EcopyPrints`);
    return {
      deliveredVia: 'MTP_VERIFIED',
      count: verified,
      target: `${status.deviceName}/Download/EcopyPrints`
    };
  }

  console.log(`[PHONE_USB/OUTBOX] Saved ${generatedFiles.length} photo/file(s) -> ${stageDir}`);
  return { deliveredVia: 'OUTBOX', count: generatedFiles.length, target: stageDir };
};
