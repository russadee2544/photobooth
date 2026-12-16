# Trims transparent margins off sticker PNGs and adds a white edge so black lettering stays readable on
# dark photos (thermal paper). Usage:
#   powershell -NoProfile -File scripts/theme-packs/sticker-trim.ps1 <srcDir> <srcPattern> <destDir> <destPrefix>
param([string]$src, [string]$pattern, [string]$dest, [string]$prefix, [int]$edge = 7, [int]$pad = 10)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class StickerTrim {
    public static string Run(string file, string outFile, int edge, int pad) {
        using (var bmp = new Bitmap(file)) {
            int w = bmp.Width, h = bmp.Height;
            var d = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            var px = new byte[d.Stride * h]; Marshal.Copy(d.Scan0, px, 0, px.Length); int st = d.Stride; bmp.UnlockBits(d);
            int x0 = w, y0 = h, x1 = -1, y1 = -1;
            for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) if (px[y * st + x * 4 + 3] > 8) {
                if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
            if (x1 < 0) return "empty";
            int m = edge + pad;
            int cx = Math.Max(0, x0 - m), cy = Math.Max(0, y0 - m), cw = Math.Min(w, x1 + m + 1) - cx, ch = Math.Min(h, y1 + m + 1) - cy;
            var o = new byte[cw * ch * 4];
            // white edge: any pixel within `edge` of ink becomes white (alpha = strongest nearby ink)
            var alpha = new byte[cw * ch];
            for (int y = 0; y < ch; y++) for (int x = 0; x < cw; x++) alpha[y * cw + x] = px[(y + cy) * st + (x + cx) * 4 + 3];
            int r2 = edge * edge;
            var halo = new byte[cw * ch];
            for (int y = 0; y < ch; y++) for (int x = 0; x < cw; x++) {
                byte a = alpha[y * cw + x]; if (a < 40) continue;
                for (int dy = -edge; dy <= edge; dy++) { int yy = y + dy; if (yy < 0 || yy >= ch) continue;
                    for (int dx = -edge; dx <= edge; dx++) { if (dx * dx + dy * dy > r2) continue; int xx = x + dx; if (xx < 0 || xx >= cw) continue;
                        int k = yy * cw + xx; if (halo[k] < 255) halo[k] = 255; } } }
            for (int y = 0; y < ch; y++) for (int x = 0; x < cw; x++) {
                int k = y * cw + x, s = (y + cy) * st + (x + cx) * 4, t = k * 4;
                double ia = alpha[k] / 255.0, ha = halo[k] / 255.0;
                double outA = ia + ha * (1 - ia);
                if (outA <= 0) continue;
                // ink colour over white halo
                for (int c = 0; c < 3; c++) o[t + c] = (byte)Math.Round((px[s + c] * ia + 255 * ha * (1 - ia)) / outA);
                o[t + 3] = (byte)Math.Round(outA * 255);
            }
            using (var ob = new Bitmap(cw, ch, PixelFormat.Format32bppArgb)) {
                var od = ob.LockBits(new Rectangle(0, 0, cw, ch), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                for (int y = 0; y < ch; y++) Marshal.Copy(o, y * cw * 4, od.Scan0 + y * od.Stride, cw * 4);
                ob.UnlockBits(od);
                ob.Save(outFile, ImageFormat.Png);
            }
            return cw + "x" + ch;
        }
    }
}
'@
New-Item -ItemType Directory -Force $dest | Out-Null
$i = 0
Get-ChildItem -Path $src -Filter $pattern | Sort-Object Name | ForEach-Object {
  $i++
  $out = Join-Path $dest ('{0}-{1:D2}.png' -f $prefix, $i)
  $size = [StickerTrim]::Run($_.FullName, $out, $edge, $pad)
  "{0} -> {1} {2}" -f $_.Name, (Split-Path -Leaf $out), $size
}
