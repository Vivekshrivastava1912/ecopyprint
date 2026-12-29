import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const SUMATRA_CANDIDATES = [
  process.env.SUMATRA_PDF_PATH,
  'C:\\Program Files\\SumatraPDF\\SumatraPDF.exe',
  'C:\\Program Files (x86)\\SumatraPDF\\SumatraPDF.exe',
  process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}\\SumatraPDF\\SumatraPDF.exe` : ''
].filter(Boolean);

export const findSumatraPdf = () => {
  return SUMATRA_CANDIDATES.find((p) => fs.existsSync(p)) || '';
};

export const detectDefaultWindowsPrinter = async (override = '') => {
  if (override) return override;
  if (process.platform !== 'win32') return 'Non-Windows Printer';
  try {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-Command',
      '(Get-CimInstance Win32_Printer | Where-Object { $_.Default -eq $true } | Select-Object -First 1 -ExpandProperty Name)'
    ]);
    return stdout.trim() || 'No Default Printer Found';
  } catch {
    return 'Unknown Printer';
  }
};

/**
 * 100% EXACT & SILENT native Windows image printing using .NET PrintDocument:
 *  - ZERO popup (StandardPrintController suppresses printing dialog completely!)
 *  - EXACT copies: loops $doc.Print() N times (never fails on drivers that ignore PrinterSettings.Copies!)
 *  - TRUE Black & White: applies real ColorMatrix grayscale transform to pixels when !isColor
 *    so even stubborn color printer drivers ALWAYS print pure B&W!
 *  - Fit-to-page centered A4 scaling (zero cropping!)
 */
const printImageSilentlyWindows = async (imagePath, printerName, job) => {
  const copies = Math.max(1, Number(job.copies) || 1);
  const isColor = Boolean(job.isColor);
  const duplexVal = job.isDuplex ? 'Vertical' : 'Simplex';
  const safePath = imagePath.replace(/'/g, "''");
  const safePrinter = String(printerName || '').replace(/'/g, "''");

  const scriptPath = path.join(os.tmpdir(), `ecopy_print_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.ps1`);
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$srcImg = [System.Drawing.Image]::FromFile('${safePath}')
$useImg = $srcImg

try {
  # If Black & White requested, bake TRUE grayscale pixels using ColorMatrix
  if (-not $${isColor ? 'true' : 'false'}) {
    $bmp = New-Object System.Drawing.Bitmap($srcImg.Width, $srcImg.Height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $matrix = New-Object System.Drawing.Imaging.ColorMatrix(
      @(
        @(0.299, 0.299, 0.299, 0, 0),
        @(0.587, 0.587, 0.587, 0, 0),
        @(0.114, 0.114, 0.114, 0, 0),
        @(0,     0,     0,     1, 0),
        @(0,     0,     0,     0, 1)
      )
    )
    $attrs = New-Object System.Drawing.Imaging.ImageAttributes
    $attrs.SetColorMatrix($matrix)
    $destRect = New-Object System.Drawing.Rectangle(0, 0, $srcImg.Width, $srcImg.Height)
    $g.DrawImage($srcImg, $destRect, 0, 0, $srcImg.Width, $srcImg.Height, [System.Drawing.GraphicsUnit]::Pixel, $attrs)
    $attrs.Dispose()
    $g.Dispose()
    $useImg = $bmp
  }

  for ($c = 1; $c -le ${copies}; $c++) {
    $doc = New-Object System.Drawing.Printing.PrintDocument
    $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
    if ('${safePrinter}' -ne '') {
      $doc.PrinterSettings.PrinterName = '${safePrinter}'
    }
    $doc.DefaultPageSettings.Color = $${isColor ? 'true' : 'false'}
    if ($doc.PrinterSettings.CanDuplex) {
      $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::${duplexVal}
    }
    # Auto-switch landscape vs portrait to maximize printed image clarity
    $doc.DefaultPageSettings.Landscape = ($useImg.Width -gt $useImg.Height)
    $doc.DocumentName = "Ecopy_${job.jobId}_copy$c"

    $doc.add_PrintPage({
      param($sender, $e)
      $bounds = $e.MarginBounds
      $ratio = [Math]::Min($bounds.Width / $useImg.Width, $bounds.Height / $useImg.Height)
      $w = [int]($useImg.Width * $ratio)
      $h = [int]($useImg.Height * $ratio)
      $x = $bounds.Left + [int](($bounds.Width - $w) / 2)
      $y = $bounds.Top + [int](($bounds.Height - $h) / 2)
      $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $e.Graphics.DrawImage($useImg, $x, $y, $w, $h)
      $e.HasMorePages = $false
    })

    $doc.Print()
    $doc.Dispose()
    Write-Output "PRINTED_COPY:$c/${copies}"
  }
} finally {
  if ($useImg -ne $srcImg) { $useImg.Dispose() }
  $srcImg.Dispose()
}
`;

  fs.writeFileSync(scriptPath, psScript, 'utf8');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { timeout: Math.max(60000, copies * 25000) }
    );
    const printedMatches = stdout.match(/PRINTED_COPY:/g) || [];
    if (printedMatches.length !== copies) {
      throw new Error(`Expected ${copies} printed copies, confirmed ${printedMatches.length}.`);
    }
  } finally {
    try {
      fs.unlinkSync(scriptPath);
    } catch {
      // ignore
    }
  }
};

export const printViaWindowsPrinter = async (filePath, printerName, job) => {
  if (process.platform !== 'win32') {
    throw new Error('Windows printing requires Windows OS.');
  }

  const isPdf = filePath.toLowerCase().endsWith('.pdf');
  const copies = Math.max(1, Number(job.copies) || 1);
  const colorMode = job.isColor ? 'color' : 'monochrome';
  const duplexMode = job.isDuplex ? 'duplex' : 'simplex';

  if (isPdf) {
    const sumatra = findSumatraPdf();
    if (sumatra) {
      const printSettings = [
        `${copies}x`,
        colorMode,
        duplexMode,
        job.pageRange && job.pageRange !== 'All' ? job.pageRange : ''
      ]
        .filter(Boolean)
        .join(',');

      await execFileAsync(sumatra, [
        '-print-to',
        printerName,
        '-print-settings',
        printSettings,
        '-silent',
        filePath
      ]);
      return { engine: 'SumatraPDF', printer: printerName, copies, colorMode, duplexMode };
    }

    for (let i = 0; i < copies; i++) {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-Command',
        `Start-Process -FilePath '${filePath.replace(/'/g, "''")}' -Verb PrintTo -ArgumentList '${printerName.replace(/'/g, "''")}' -WindowStyle Hidden -PassThru | Wait-Process -Timeout 30 -ErrorAction SilentlyContinue`
      ]);
    }
    return { engine: 'WindowsShellFallback', printer: printerName, copies, colorMode };
  }

  // Images: exact copies loop + true ColorMatrix grayscale + zero popup!
  await printImageSilentlyWindows(filePath, printerName, job);
  return { engine: 'DotNetPrintDocument', printer: printerName, copies, colorMode, duplexMode };
};
