// New Year 9:16 receipt frames from the owner's Canva design (1080 x 1920 exports, see build-newyear.mjs).
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class NewYearTheme
{
    static Bitmap Scaled(string file, int w, int h)
    {
        using (var src = new Bitmap(file))
        {
            var o = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(o))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(src, new Rectangle(0, 0, w, h));
            }
            return o;
        }
    }

    public static void Paper(string src, string dest, int w, int h)
    {
        using (var b = Scaled(src, w, h)) b.Save(dest, ImageFormat.Png);
    }

    // Front layer of the double-photo frame: white wherever the torn-edge shape is NOT (inside the background
    // photo's box), then the tape and white border on top, with a clear window where the front photo goes.
    public static void DoubleOver(string maskSrc, string borderSrc, string dest, int w, int h,
        int bgX, int bgY, int bgW, int bgH, int winX, int winY, int winW, int winH)
    {
        using (var mask = Scaled(maskSrc, w, h))
        using (var border = Scaled(borderSrc, w, h))
        using (var o = new Bitmap(w, h, PixelFormat.Format32bppArgb))
        {
            var md = mask.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            var mp = new byte[md.Stride * h]; Marshal.Copy(md.Scan0, mp, 0, mp.Length); int ms = md.Stride; mask.UnlockBits(md);
            var od = o.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            var op = new byte[od.Stride * h]; int os = od.Stride;
            for (int y = bgY; y < Math.Min(h, bgY + bgH); y++)
                for (int x = bgX; x < Math.Min(w, bgX + bgW); x++)
                {
                    int a = 255 - mp[y * ms + x * 4 + 3];
                    int i = y * os + x * 4;
                    op[i] = op[i + 1] = op[i + 2] = 255; op[i + 3] = (byte)a;
                }
            Marshal.Copy(op, 0, od.Scan0, op.Length); o.UnlockBits(od);
            using (var g = Graphics.FromImage(o))
            {
                g.DrawImage(border, 0, 0, w, h);
                g.CompositingMode = CompositingMode.SourceCopy;
                using (var clear = new SolidBrush(Color.Transparent)) g.FillRectangle(clear, winX, winY, winW, winH);
            }
            o.Save(dest, ImageFormat.Png);
        }
    }
}
