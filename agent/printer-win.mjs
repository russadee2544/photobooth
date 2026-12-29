// Windows printing through PowerShell + System.Drawing. Values reach the script
// through environment variables, never through string interpolation.
import { spawn } from 'node:child_process';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const PRINT_TIMEOUT_MS = 90_000;

// Exit 2 = provably nothing was sent to a printer; 3 = failed after sending began.
const PRINT_SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Drawing
  $target = $env:PB_PRINTER
  if (-not $target) {
    $def = Get-CimInstance Win32_Printer | Where-Object { $_.Default -eq $true } | Select-Object -First 1
    if ($def) { $target = $def.Name }
  }
  if (-not $target) { exit 2 }
  $img = [System.Drawing.Image]::FromFile($env:PB_FILE)
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.PrinterSettings.PrinterName = $target
  if (-not $doc.PrinterSettings.IsValid) { exit 2 }
  $doc.PrinterSettings.Copies = [int]$env:PB_COPIES
  if ($env:PB_DOC) { $doc.DocumentName = $env:PB_DOC }
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
  # Colour photo paper (PB_PAPER_W/H, hundredths of an inch): the driver must offer that size, in
  # either orientation, or nothing is printed (a wrong size would waste a sheet and the customer's money).
  $photo = [bool]$env:PB_PAPER_W
  if ($photo) {
    $w = [int]$env:PB_PAPER_W; $h = [int]$env:PB_PAPER_H
    $size = $doc.PrinterSettings.PaperSizes | Where-Object {
      ([math]::Abs($_.Width - $w) -le 12 -and [math]::Abs($_.Height - $h) -le 12) -or
      ([math]::Abs($_.Width - $h) -le 12 -and [math]::Abs($_.Height - $w) -le 12) } | Select-Object -First 1
    if (-not $size) { Write-Output "PAPER_MISSING"; exit 2 }
    $doc.DefaultPageSettings.PaperSize = $size
    $doc.DefaultPageSettings.Landscape = $false
    $doc.DefaultPageSettings.Color = $true
    if ($env:PB_PRINT_FILE) { $doc.PrinterSettings.PrintToFile = $true; $doc.PrinterSettings.PrintFileName = $env:PB_PRINT_FILE }   # tests only
    # Same orientation as the paper, so the picture fills the sheet instead of shrinking.
    if (($img.Width -gt $img.Height) -ne ($size.Width -gt $size.Height)) { $img.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone) }
  }
  $doc.add_PrintPage({
    param($sender, $e)
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    if ($photo) {
      # Fill the whole sheet (borderless), cropping the overflow evenly; never stretch.
      # Windows puts 0,0 at the printer's unprintable margin; move back to the real corner of the sheet.
      $e.Graphics.TranslateTransform(-$e.PageSettings.HardMarginX, -$e.PageSettings.HardMarginY)
      $pw = $e.PageBounds.Width; $ph = $e.PageBounds.Height
      $scale = [math]::Max($pw / $img.Width, $ph / $img.Height)
      $dw = $img.Width * $scale; $dh = $img.Height * $scale
      $e.Graphics.DrawImage($img, [single](($pw - $dw) / 2), [single](($ph - $dh) / 2), [single]$dw, [single]$dh)
    } else {
      $pw = $e.PageBounds.Width; if ($pw -le 0) { $pw = 200 }
      $ph = [int]($img.Height * ($pw / $img.Width))
      $e.Graphics.DrawImage($img, 0, 0, $pw, $ph)
    }
    $e.HasMorePages = $false
  })
} catch { exit 2 }
try {
  $doc.Print()
  if ($env:PB_PRINT_FILE) {   # tests only. "Print to PDF" can lose the first job after a rest: try once more, never call a missing file printed
    $wait = { for ($i = 0; $i -lt 32 -and -not (Test-Path -LiteralPath $env:PB_PRINT_FILE); $i++) { Start-Sleep -Milliseconds 250 }; Test-Path -LiteralPath $env:PB_PRINT_FILE }
    if (-not (& $wait)) { $doc.Print(); if (-not (& $wait)) { exit 3 } }
  }
  Write-Output "PRINT_SUCCESS:$target"
} catch { exit 3 }
`;

function runPowerShell(script, env, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { env: { ...process.env, ...env }, windowsHide: true });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    const timer = setTimeout(() => { child.kill(); resolve({ code: 'timeout', stdout }); }, timeoutMs);
    child.on('error', () => { clearTimeout(timer); resolve({ code: 2, stdout }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout }); });
  });
}

export async function listPrinters() {
  const { stdout } = await runPowerShell(
    'Get-CimInstance Win32_Printer | Select-Object Name, Default, PortName, DriverName | ConvertTo-Json -Compress',
    {}, 15_000);
  try {
    const raw = JSON.parse(stdout.trim() || '[]');
    const list = Array.isArray(raw) ? raw : [raw];
    const printers = list.map((p) => ({ name: p.Name, isDefault: !!p.Default, port: p.PortName, driver: p.DriverName }));
    return { printers, defaultPrinter: printers.find((p) => p.isDefault)?.name || printers[0]?.name || '' };
  } catch {
    return { printers: [], defaultPrinter: '' };
  }
}

// Resolves { spooled: true, printer } once Windows accepted the job. Rejects with
// err.notPrinted === true only when nothing could have been sent to the printer;
// every other failure (including a timeout) is ambiguous by design.
// colorPaper = { width, height } (hundredths of an inch, print-kinds.mjs) prints a colour photo that
// fills that paper size; without it the picture is scaled to the page width (receipt through a driver).
export async function printImage({ bytes, ext = 'png', printerName = '', copies = 1, colorPaper = null, printToFile = '', documentName = '' }) {
  const file = join(tmpdir(), `pb_print_${randomUUID()}.${ext}`);
  await writeFile(file, bytes);
  const paperEnv = colorPaper ? { PB_PAPER_W: String(colorPaper.width), PB_PAPER_H: String(colorPaper.height) } : {};
  try {
    const { code, stdout } = await runPowerShell(PRINT_SCRIPT,
      { PB_FILE: file, PB_PRINTER: printerName, PB_COPIES: String(copies), ...paperEnv, ...(printToFile ? { PB_PRINT_FILE: printToFile } : {}), ...(documentName ? { PB_DOC: documentName } : {}) },
      PRINT_TIMEOUT_MS);
    const match = stdout.match(/PRINT_SUCCESS:(.+)/);
    if (code === 0 && match) return { spooled: true, printer: match[1].trim() };
    const err = new Error(stdout.includes('PAPER_MISSING') ? 'paper_size_missing' : (code === 2 ? 'printer_unavailable' : 'print_unconfirmed'));
    err.notPrinted = code === 2;
    throw err;
  } finally {
    unlink(file).catch(() => {});
  }
}

// Windows says "printed" as soon as it accepts a job. An inkjet with no paper keeps the job in its queue, so
// wait for the job to leave: true = gone (sent to the printer), false = still stuck, or the queue cannot be read.
export async function waitForPrintJob({ printerName, documentName, seconds = 120 }) {
  const { code, stdout } = await runPowerShell(`
$ErrorActionPreference = 'Stop'
try {
  $until = (Get-Date).AddSeconds([int]$env:PB_WAIT)
  do {
    $job = Get-PrintJob -PrinterName $env:PB_PRINTER | Where-Object { $_.DocumentName -eq $env:PB_DOC }
    if (-not $job) { Write-Output 'GONE'; exit 0 }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $until)
  Write-Output 'STUCK'
} catch { exit 2 }`, { PB_PRINTER: printerName, PB_DOC: documentName, PB_WAIT: String(seconds) }, (seconds + 20) * 1000);
  return code === 0 && stdout.includes('GONE');
}

// What a printer's Windows driver offers: paper sizes (hundredths of an inch) and colour.
// Used by the admin page before the colour mode is switched on (a generic driver may only offer A4/Letter in grey).
export async function printerCapabilities(printerName) {
  const { stdout } = await runPowerShell(`
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Drawing
  $s = New-Object System.Drawing.Printing.PrinterSettings
  $s.PrinterName = $env:PB_PRINTER
  if (-not $s.IsValid) { Write-Output '{"valid":false}'; exit 0 }
  $sizes = @($s.PaperSizes | ForEach-Object { @{ name = $_.PaperName; width = $_.Width; height = $_.Height } })
  @{ valid = $true; color = $s.SupportsColor; sizes = $sizes } | ConvertTo-Json -Compress -Depth 4
} catch { Write-Output '{"valid":false}' }`, { PB_PRINTER: String(printerName || '') }, 20_000);
  try {
    const raw = JSON.parse(stdout.trim() || '{}');
    const sizes = (Array.isArray(raw.sizes) ? raw.sizes : raw.sizes ? [raw.sizes] : [])
      .map((s) => ({ name: String(s.name || ''), width: Number(s.width) || 0, height: Number(s.height) || 0 }));
    return { valid: raw.valid === true, color: raw.color === true, sizes };
  } catch {
    return { valid: false, color: false, sizes: [] };
  }
}

// The same size match the print script uses (either orientation, 0.12 inch slack).
export function findPaperSize(sizes, paper) {
  const near = (a, b) => Math.abs(a - b) <= 12;
  return sizes.find((s) => (near(s.width, paper.width) && near(s.height, paper.height))
    || (near(s.width, paper.height) && near(s.height, paper.width))) || null;
}

// ---- printer health for the dashboard -------------------------------------------------
// Windows only reports what the driver tells it; many USB thermal printers say little.
export function mapPrinterHealth(raw) {
  if (!raw) return { state: 'unknown', detail: 'printer_not_found' };
  const error = Number(raw.DetectedErrorState);
  const status = Number(raw.PrinterStatus);
  if (raw.WorkOffline === true || error === 10 || status === 7) return { state: 'offline', detail: 'offline' };
  const errorNames = { 4: 'no_paper', 6: 'no_toner', 8: 'door_open', 9: 'paper_jam', 11: 'service_requested' };
  if (errorNames[error]) return { state: 'error', detail: errorNames[error] };
  if (error === 3) return { state: 'ready', detail: 'low_paper' };
  if (error === 5) return { state: 'ready', detail: 'low_toner' };
  if (status === 4 || status === 5) return { state: 'busy', detail: status === 5 ? 'warming_up' : 'printing' };
  if (status === 1 || status === 2) return { state: 'unknown', detail: 'status_unknown' };
  return { state: 'ready', detail: '' };
}

export async function printerHealth(printerName = '') {
  const { stdout } = await runPowerShell(
    `$n = $env:PB_PRINTER
     $p = if ($n) { Get-CimInstance Win32_Printer | Where-Object { $_.Name -eq $n } | Select-Object -First 1 }
          else { Get-CimInstance Win32_Printer | Where-Object { $_.Default -eq $true } | Select-Object -First 1 }
     if ($p) { $p | Select-Object Name, PrinterStatus, WorkOffline, DetectedErrorState | ConvertTo-Json -Compress }`,
    { PB_PRINTER: printerName }, 15_000);
  let raw = null;
  try { raw = JSON.parse(stdout.trim() || 'null'); } catch { raw = null; }
  return { name: raw?.Name || printerName || '', ...mapPrinterHealth(raw) };
}

// ---- ESC/POS raw printing (receipt printers) ------------------------------------------
// The image is turned into ESC/POS raster data and handed to the spooler as RAW bytes, so the
// driver's picture handling (blank slips on some receipt drivers) is bypassed. Every copy is cut.
const ESCPOS_CS = join(import.meta.dirname, 'escpos-raw.cs');
const ESCPOS_SCRIPT = `
$ErrorActionPreference = 'Stop'
try { Add-Type -ReferencedAssemblies System.Drawing -Path $env:PB_CS } catch { exit 2 }
$target = $env:PB_PRINTER
if (-not $target) {
  $def = Get-CimInstance Win32_Printer | Where-Object { $_.Default -eq $true } | Select-Object -First 1
  if ($def) { $target = $def.Name }
}
if (-not $target) { exit 2 }
if ($env:PB_GAMMA) { [EscPosRaw]::Gamma = [double]::Parse($env:PB_GAMMA, [Globalization.CultureInfo]::InvariantCulture) }
if ($env:PB_BRIGHT) { [EscPosRaw]::Brightness = [double]::Parse($env:PB_BRIGHT, [Globalization.CultureInfo]::InvariantCulture) }
if ($env:PB_CONTRAST) { [EscPosRaw]::Contrast = [double]::Parse($env:PB_CONTRAST, [Globalization.CultureInfo]::InvariantCulture) }
if ($env:PB_SHARPEN) { [EscPosRaw]::Sharpen = [int]$env:PB_SHARPEN }
if ($env:PB_TIGHT -eq '1') { [EscPosRaw]::Tight = $true }
try { $payload = [EscPosRaw]::Build($env:PB_FILE, [int]$env:PB_DOTS, [int]$env:PB_COPIES, $true) } catch { exit 2 }
$code = [EscPosRaw]::Send($target, $payload)
if ($code -eq 0) { Write-Output "PRINT_SUCCESS:$target" }
exit $code
`;
export const RECEIPT_DOTS = { thermal58: 384, thermal80: 576, thermal100: 832 };

// Lightness levels for the admin page: 0 = as the image is ... 6 = lightest. Default 2.
export const RECEIPT_LIGHTNESS = [1, 0.85, 0.72, 0.6, 0.5, 0.42, 0.35];
const gammaOf = (level) => String(RECEIPT_LIGHTNESS[Number.isInteger(level) ? level : 2] ?? 0.72);

// Touch-up for pictures that skipped the kiosk's print page (phone prints): the kiosk's own print settings.
// brightness 70-140, contrast 80-160 (100 = as is), sharpness 'normal' | 'sharp' | 'ultra'. Anything else is ignored.
export function touchUpEnv(adjust) {
  if (!adjust || typeof adjust !== 'object') return {};
  const num = (v, lo, hi) => (Number.isFinite(Number(v)) ? String(Math.max(lo, Math.min(hi, Math.round(Number(v))))) : '');
  const env = {};
  const b = num(adjust.brightness, 70, 140), c = num(adjust.contrast, 80, 160);
  if (b) env.PB_BRIGHT = b;
  if (c) env.PB_CONTRAST = c;
  const sharpen = { normal: 0, sharp: 1, ultra: 2 }[adjust.sharpness];
  if (sharpen !== undefined) env.PB_SHARPEN = String(sharpen);
  return env;
}

export async function printImageEscPos({ bytes, ext = 'png', printerName = '', copies = 1, dots = 576, lightness, adjust, tight = false }) {
  const file = join(tmpdir(), `pb_print_${randomUUID()}.${ext}`);
  await writeFile(file, bytes);
  try {
    const { code, stdout } = await runPowerShell(ESCPOS_SCRIPT,
      { PB_CS: ESCPOS_CS, PB_FILE: file, PB_PRINTER: printerName, PB_COPIES: String(copies), PB_DOTS: String(dots), PB_GAMMA: gammaOf(lightness), PB_TIGHT: tight ? '1' : '', ...touchUpEnv(adjust) }, PRINT_TIMEOUT_MS);
    const match = stdout.match(/PRINT_SUCCESS:(.+)/);
    if (code === 0 && match) return { spooled: true, printer: match[1].trim() };
    const err = new Error(code === 2 ? 'printer_unavailable' : 'print_unconfirmed');
    err.notPrinted = code === 2;
    throw err;
  } finally {
    unlink(file).catch(() => {});
  }
}

// Several slips in one print job, each one cut (redeem code slips).
const ESCPOS_MANY_SCRIPT = ESCPOS_SCRIPT.replace('[EscPosRaw]::Build($env:PB_FILE, [int]$env:PB_DOTS, [int]$env:PB_COPIES, $true)',
  '[EscPosRaw]::BuildMany($env:PB_FILES, [int]$env:PB_DOTS, $true)');
export async function printImagesEscPos({ images, printerName = '', dots = 576, lightness, tight = false }) {
  const files = [];
  try {
    for (const image of images) {
      const file = join(tmpdir(), `pb_slip_${randomUUID()}.${image.ext || 'png'}`);
      await writeFile(file, image.bytes);
      files.push(file);
    }
    const { code, stdout } = await runPowerShell(ESCPOS_MANY_SCRIPT,
      { PB_CS: ESCPOS_CS, PB_FILES: files.join('|'), PB_PRINTER: printerName, PB_DOTS: String(dots), PB_GAMMA: gammaOf(lightness), PB_TIGHT: tight ? '1' : '' }, PRINT_TIMEOUT_MS);
    const match = stdout.match(/PRINT_SUCCESS:(.+)/);
    if (code === 0 && match) return { spooled: true, printer: match[1].trim() };
    const err = new Error(code === 2 ? 'printer_unavailable' : 'print_unconfirmed');
    err.notPrinted = code === 2;
    throw err;
  } finally {
    for (const f of files) unlink(f).catch(() => {});
  }
}
