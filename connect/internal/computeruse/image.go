package computeruse

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"

	"golang.org/x/image/draw"
)

// maxShotWidth keeps a screenshot small enough for a model to read and for
// Ebox to keep: a 4K or Retina screen is scaled down, and coordinates the
// agent gives are mapped back by the same ratio.
const maxShotWidth = 1600

// encodeShot is img as base64 PNG, scaled to at most maxShotWidth, with the
// size the agent's coordinates refer to.
func encodeShot(img image.Image) (string, int, int, error) {
	b := img.Bounds()
	if b.Dx() > maxShotWidth {
		h := b.Dy() * maxShotWidth / b.Dx()
		dst := image.NewRGBA(image.Rect(0, 0, maxShotWidth, h))
		draw.ApproxBiLinear.Scale(dst, dst.Bounds(), img, b, draw.Src, nil)
		img = dst
	}
	var buf bytes.Buffer
	if err := (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&buf, img); err != nil {
		return "", 0, 0, err
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes()), img.Bounds().Dx(), img.Bounds().Dy(), nil
}

// decodeShot reads a PNG a browser gave.
func decodeShot(b []byte) (image.Image, error) {
	return png.Decode(bytes.NewReader(b))
}
