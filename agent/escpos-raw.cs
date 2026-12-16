// Prints an image on a receipt printer as ESC/POS raster data sent straight to the Windows spooler
// (datatype RAW), so the printer driver's own image conversion is never used. Many receipt printer
// drivers print text fine but feed out a blank slip for pictures; this path avoids that.
// Each copy: photo (Floyd-Steinberg dithered to black/white dots) + paper feed + cut.
// Loaded by printer-win.mjs through PowerShell Add-Type.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class EscPosRaw
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    class DocInfo { public string Name = "Photobooth"; public string Output = null; public string DataType = "RAW"; }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern int StartDocPrinter(IntPtr handle, int level, [In] DocInfo info);
    [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);
    [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr handle);

    // Thermal dots bleed into each other, so a straight dither prints too dark. Grey levels are lifted
    // by this curve first (1 = as is, lower = lighter mid-tones; whites and blacks stay put).
    public static double Gamma = 0.72;

    // Pictures that did not pass through the kiosk's print page (phone prints) get the same touch-up the
    // page gives its own prints: sharpen (0 none, 1 sharp, 2 ultra), then brightness/contrast (100 = as is).
    public static int Sharpen = 0;
    public static double Brightness = 100, Contrast = 100;
    // Tight = feed only to the cutter and cut there (GS V 66 0), so almost no blank paper after the picture.
    public static bool Tight = false;

    // Image -> ESC/POS bytes for `copies` slips, `dots` wide (58 mm: 384, 80 mm: 576).
    public static byte[] Build(string imageFile, int dots, int copies, bool cut)
    {
        bool[,] black;
        int w = dots, h;
        using (var src = new Bitmap(imageFile))
        {
            h = Math.Max(1, (int)Math.Round(src.Height * (double)w / src.Width));
            using (var scaled = new Bitmap(w, h, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(scaled))
                {
                    g.Clear(Color.White);
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.DrawImage(src, 0, 0, w, h);
                }
                black = Dither(scaled);
            }
        }
        int bytesPerLine = (w + 7) / 8;
        var outp = new MemoryStream();
        for (int c = 0; c < copies; c++)
        {
            outp.Write(new byte[] { 0x1B, 0x40 }, 0, 2);                 // ESC @ reset
            const int band = 128;                                        // rows per GS v 0 block (small printer buffers)
            for (int y0 = 0; y0 < h; y0 += band)
            {
                int rows = Math.Min(band, h - y0);
                outp.Write(new byte[] { 0x1D, 0x76, 0x30, 0x00, (byte)(bytesPerLine & 0xFF), (byte)(bytesPerLine >> 8),
                                        (byte)(rows & 0xFF), (byte)(rows >> 8) }, 0, 8);
                var data = new byte[bytesPerLine * rows];
                for (int y = 0; y < rows; y++)
                    for (int x = 0; x < w; x++)
                        if (black[x, y0 + y]) data[y * bytesPerLine + (x >> 3)] |= (byte)(0x80 >> (x & 7));
                outp.Write(data, 0, data.Length);
            }
            if (Tight && cut)
            {
                outp.Write(new byte[] { 0x1D, 0x56, 0x42, 0x00 }, 0, 4);  // feed just to the cutter, then partial cut
            }
            else
            {
                outp.Write(new byte[] { 0x1B, 0x64, 0x04 }, 0, 3);           // feed 4 lines past the cutter
                if (cut) outp.Write(new byte[] { 0x1D, 0x56, 0x42, 0x00 }, 0, 4);  // partial cut
            }
        }
        return outp.ToArray();
    }

    // Several images in one job, one after another, each one cut off (e.g. a strip of redeem code slips).
    public static byte[] BuildMany(string imageFiles, int dots, bool cut)
    {
        var all = new MemoryStream();
        foreach (var f in imageFiles.Split('|'))
        {
            if (f.Length == 0) continue;
            var one = Build(f, dots, 1, cut);
            all.Write(one, 0, one.Length);
        }
        return all.ToArray();
    }

    // 3x3 sharpen on 24-bit BGR rows (the same kernels as print.html); edges stay as they are.
    static byte[] SharpenRgb(byte[] src, int w, int h, int stride, int level)
    {
        double[] k = level >= 2
            ? new double[] { -0.2, -0.4, -0.2, -0.4, 3.4, -0.4, -0.2, -0.4, -0.2 }
            : new double[] { 0, -0.35, 0, -0.35, 2.4, -0.35, 0, -0.35, 0 };
        var dst = (byte[])src.Clone();
        for (int y = 1; y < h - 1; y++)
            for (int x = 1; x < w - 1; x++)
                for (int c = 0; c < 3; c++)
                {
                    double sum = 0;
                    for (int ky = -1; ky <= 1; ky++)
                        for (int kx = -1; kx <= 1; kx++)
                            sum += k[(ky + 1) * 3 + (kx + 1)] * src[(y + ky) * stride + (x + kx) * 3 + c];
                    dst[y * stride + x * 3 + c] = (byte)Math.Max(0, Math.Min(255, Math.Round(sum)));
                }
        return dst;
    }

    static bool[,] Dither(Bitmap bmp)
    {
        int w = bmp.Width, h = bmp.Height;
        var gray = new float[w * h];
        var data = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        var bytes = new byte[data.Stride * h];
        Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
        bmp.UnlockBits(data);
        if (Sharpen > 0) bytes = SharpenRgb(bytes, w, h, data.Stride, Sharpen);
        bool adjust = Math.Abs(Brightness - 100) > 0.01 || Math.Abs(Contrast - 100) > 0.01;
        // Same formulas as print.html (renderEnhancedPrintImage), so a phone print matches a kiosk print.
        double bOffset = (Brightness - 100) * 1.5, cVal = (Contrast - 100) * 1.8;
        double cFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                int i = y * data.Stride + x * 3;
                double r = bytes[i + 2], g = bytes[i + 1], b = bytes[i];
                if (adjust)
                {
                    r = cFactor * (r - 128) + 128 + bOffset;
                    g = cFactor * (g - 128) + 128 + bOffset;
                    b = cFactor * (b - 128) + 128 + bOffset;
                }
                gray[y * w + x] = (float)Math.Max(0, Math.Min(255, r * 0.299 + g * 0.587 + b * 0.114));
            }
        if (Gamma > 0 && Math.Abs(Gamma - 1) > 0.001)
        {
            var lut = new float[256];
            for (int v = 0; v < 256; v++) lut[v] = (float)(255 * Math.Pow(v / 255.0, Gamma));
            for (int i = 0; i < gray.Length; i++) gray[i] = lut[(int)Math.Max(0, Math.Min(255, gray[i]))];
        }
        var black = new bool[w, h];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                int i = y * w + x;
                float old = gray[i], nv = old < 128 ? 0 : 255, err = old - nv;
                black[x, y] = nv == 0;
                if (x + 1 < w) gray[i + 1] += err * 7 / 16;
                if (y + 1 < h)
                {
                    if (x > 0) gray[i + w - 1] += err * 3 / 16;
                    gray[i + w] += err * 5 / 16;
                    if (x + 1 < w) gray[i + w + 1] += err * 1 / 16;
                }
            }
        return black;
    }

    // 0 = the spooler accepted every byte, 2 = nothing was sent (printer missing), 3 = failed part-way.
    public static int Send(string printer, byte[] payload)
    {
        if (printer.StartsWith("FILE:")) { File.WriteAllBytes(printer.Substring(5), payload); return 0; }   // tests
        IntPtr h;
        if (!OpenPrinter(printer, out h, IntPtr.Zero)) return 2;
        try
        {
            if (StartDocPrinter(h, 1, new DocInfo()) == 0) return 2;
            bool ok = StartPagePrinter(h);
            int written = 0;
            ok = ok && WritePrinter(h, payload, payload.Length, out written) && written == payload.Length;
            EndPagePrinter(h);
            EndDocPrinter(h);
            return ok ? 0 : 3;
        }
        finally { ClosePrinter(h); }
    }
}
