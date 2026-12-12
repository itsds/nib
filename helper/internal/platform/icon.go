package platform

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"math"
)

// IconPNG draws the helper's icon, a pen nib, as a PNG of size×size pixels in
// one colour on a clear background (macOS uses it as a template image; the
// Windows tray in Nib's blue). Drawn here so the repository holds no binary.
func IconPNG(size int, c color.NRGBA) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	// The nib's outline, in units of the icon's size.
	outline := [][2]float64{{0.32, 0.06}, {0.68, 0.06}, {0.86, 0.50}, {0.50, 0.96}, {0.14, 0.50}}
	inside := func(x, y float64) bool {
		in := false
		for i, j := 0, len(outline)-1; i < len(outline); j, i = i, i+1 {
			xi, yi := outline[i][0], outline[i][1]
			xj, yj := outline[j][0], outline[j][1]
			if (yi > y) != (yj > y) && x < (xj-xi)*(y-yi)/(yj-yi)+xi {
				in = !in
			}
		}
		if !in {
			return false
		}
		// The breather hole and the slit down to the tip are clear.
		if math.Hypot(x-0.5, y-0.47) < 0.085 {
			return false
		}
		return !(y > 0.47 && math.Abs(x-0.5) < 0.035)
	}
	const samples = 4
	for py := 0; py < size; py++ {
		for px := 0; px < size; px++ {
			hits := 0
			for sy := 0; sy < samples; sy++ {
				for sx := 0; sx < samples; sx++ {
					x := (float64(px) + (float64(sx)+0.5)/samples) / float64(size)
					y := (float64(py) + (float64(sy)+0.5)/samples) / float64(size)
					if inside(x, y) {
						hits++
					}
				}
			}
			if hits > 0 {
				a := uint8(int(c.A) * hits / (samples * samples))
				img.SetNRGBA(px, py, color.NRGBA{c.R, c.G, c.B, a})
			}
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

// Blue is Nib's blue.
var Blue = color.NRGBA{0x2f, 0x6f, 0xeb, 0xff}
