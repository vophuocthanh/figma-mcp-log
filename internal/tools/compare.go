package tools

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"

	_ "image/jpeg" // decoders for the user's web screenshot

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/vophuocthanh/figma-mcp-console/internal/bridge"
)

const (
	diffGrid     = 8    // the image is split into diffGrid x diffGrid cells for the region report
	diffCellMin  = 2.0  // a cell is reported when at least this % of its pixels differ
	maxAspectGap = 0.02 // refuse to compare images whose aspect ratios differ by more than 2%
)

// cellDiff is one grid cell with noticeable differences, in the reference
// image's pixel coordinates.
type cellDiff struct {
	X, Y, W, H int
	Percent    float64
}

type diffResult struct {
	Percent float64 // share of pixels that differ, 0..100
	Cells   []cellDiff
	Overlay *image.NRGBA // reference, faded, with differing pixels in red
}

// resizeAvg scales src to w x h by averaging the source pixels under each
// destination pixel, which handles retina (2x) screenshots shrunk to 1x
// without the noise nearest-neighbour gives.
func resizeAvg(src image.Image, w, h int) *image.NRGBA {
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		y0 := y * sh / h
		y1 := (y + 1) * sh / h
		if y1 <= y0 {
			y1 = y0 + 1
		}
		for x := 0; x < w; x++ {
			x0 := x * sw / w
			x1 := (x + 1) * sw / w
			if x1 <= x0 {
				x1 = x0 + 1
			}
			var r, g, bl, a, n uint64
			for yy := y0; yy < y1 && yy < sh; yy++ {
				for xx := x0; xx < x1 && xx < sw; xx++ {
					pr, pg, pb, pa := src.At(b.Min.X+xx, b.Min.Y+yy).RGBA()
					r += uint64(pr)
					g += uint64(pg)
					bl += uint64(pb)
					a += uint64(pa)
					n++
				}
			}
			if n == 0 {
				continue
			}
			// RGBA() is alpha-premultiplied 16-bit; store as straight 8-bit.
			if a == 0 {
				dst.SetNRGBA(x, y, color.NRGBA{})
				continue
			}
			dst.SetNRGBA(x, y, color.NRGBA{
				R: uint8(r * 255 / a), G: uint8(g * 255 / a), B: uint8(bl * 255 / a),
				A: uint8(a * 255 / (n * 65535)),
			})
		}
	}
	return dst
}

// overWhite composites a pixel onto white so transparent areas compare as the
// white page a browser screenshot would show.
func overWhite(c color.NRGBA) (int, int, int) {
	a := int(c.A)
	f := func(v uint8) int { return (int(v)*a + 255*(255-a)) / 255 }
	return f(c.R), f(c.G), f(c.B)
}

// diffImages compares two images of the same size. A pixel counts as
// different when any color channel differs by more than threshold (0..255).
func diffImages(ref, other *image.NRGBA, threshold int) diffResult {
	w, h := ref.Bounds().Dx(), ref.Bounds().Dy()
	overlay := image.NewNRGBA(image.Rect(0, 0, w, h))
	cellTotal := make([]int, diffGrid*diffGrid)
	cellDiffs := make([]int, diffGrid*diffGrid)
	different := 0
	abs := func(x int) int {
		if x < 0 {
			return -x
		}
		return x
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			rr, rg, rb := overWhite(ref.NRGBAAt(x, y))
			or, og, ob := overWhite(other.NRGBAAt(x, y))
			cell := (y*diffGrid/h)*diffGrid + x*diffGrid/w
			cellTotal[cell]++
			if abs(rr-or) > threshold || abs(rg-og) > threshold || abs(rb-ob) > threshold {
				different++
				cellDiffs[cell]++
				overlay.SetNRGBA(x, y, color.NRGBA{R: 230, G: 40, B: 40, A: 255})
			} else {
				// faded reference so the red stands out
				overlay.SetNRGBA(x, y, color.NRGBA{R: uint8((rr + 3*255) / 4), G: uint8((rg + 3*255) / 4), B: uint8((rb + 3*255) / 4), A: 255})
			}
		}
	}
	res := diffResult{Overlay: overlay}
	if w*h > 0 {
		res.Percent = float64(different) * 100 / float64(w*h)
	}
	for i, total := range cellTotal {
		if total == 0 {
			continue
		}
		pct := float64(cellDiffs[i]) * 100 / float64(total)
		if pct < diffCellMin {
			continue
		}
		cx, cy := i%diffGrid, i/diffGrid
		res.Cells = append(res.Cells, cellDiff{
			X: cx * w / diffGrid, Y: cy * h / diffGrid,
			W: (cx+1)*w/diffGrid - cx*w/diffGrid, H: (cy+1)*h/diffGrid - cy*h/diffGrid,
			Percent: pct,
		})
	}
	sort.Slice(res.Cells, func(i, j int) bool { return res.Cells[i].Percent > res.Cells[j].Percent })
	return res
}

type compareArgs struct {
	fileArg
	NodeID    string  `json:"node_id" jsonschema:"Figma frame to compare against"`
	Image     string  `json:"image" jsonschema:"screenshot of the built page (PNG or JPG), path inside the project; capture the same area as the frame"`
	Scale     float64 `json:"scale,omitempty" jsonschema:"scale to capture the Figma frame at, 0.5..4 (default 1); the page screenshot is resized to match"`
	Threshold int     `json:"threshold,omitempty" jsonschema:"per-channel tolerance 0..255 before a pixel counts as different (default 16, absorbs anti-aliasing)"`
	DiffPath  string  `json:"diff_path,omitempty" jsonschema:"also save the diff image (differences in red) to this PNG file inside the project"`
}

// compareReport formats the findings in the frame's own pixel units.
func compareReport(res diffResult, w, h int, scale float64, threshold int) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Compared at %dx%d px (Figma scale %g, tolerance %d/255): %.2f%% of pixels differ.\n", w, h, scale, threshold, res.Percent)
	if len(res.Cells) == 0 {
		b.WriteString("No region has noticeable differences.")
		return b.String()
	}
	b.WriteString("Regions with the most differences (frame coordinates in Figma px):\n")
	for i, c := range res.Cells {
		if i == 8 {
			fmt.Fprintf(&b, "… and %d more regions\n", len(res.Cells)-8)
			break
		}
		fmt.Fprintf(&b, "- x=%.0f y=%.0f w=%.0f h=%.0f: %.1f%% differ\n",
			float64(c.X)/scale, float64(c.Y)/scale, float64(c.W)/scale, float64(c.H)/scale, c.Percent)
	}
	return strings.TrimRight(b.String(), "\n")
}

func registerCompare(s *mcp.Server, b *bridge.Router) {
	if !allowed("compare_images") {
		return
	}
	mcp.AddTool(s, &mcp.Tool{
		Name: "compare_images",
		Description: "Measure how far a built page is from its Figma frame: captures the frame, resizes your page screenshot to the same size and " +
			"reports the percentage of differing pixels, the regions that differ most (in frame coordinates) and a diff image with differences in red. " +
			"Use it after implementing a design; the screenshot must show the same area, with the same aspect ratio, as the frame.",
	}, func(ctx context.Context, req *mcp.CallToolRequest, args compareArgs) (*mcp.CallToolResult, any, error) {
		if args.NodeID == "" {
			return nil, nil, fmt.Errorf("node_id is required")
		}
		scale := args.Scale
		if scale == 0 {
			scale = 1
		}
		scale = math.Max(0.5, math.Min(scale, 4))
		threshold := args.Threshold
		if threshold <= 0 {
			threshold = 16
		}
		if threshold > 255 {
			threshold = 255
		}
		imgPath, err := resolveProjectPath(args.Image)
		if err != nil {
			return nil, nil, err
		}
		var diffDest string
		if args.DiffPath != "" {
			if diffDest, err = resolveProjectPath(args.DiffPath); err != nil {
				return nil, nil, err
			}
		}
		page, err := os.ReadFile(imgPath)
		if err != nil {
			return nil, nil, fmt.Errorf("read page screenshot: %w", err)
		}
		if len(page) > maxImageBytes {
			return nil, nil, fmt.Errorf("%s exceeds %d MB", args.Image, maxImageBytes>>20)
		}
		pageImg, _, err := image.Decode(bytes.NewReader(page))
		if err != nil {
			return nil, nil, fmt.Errorf("%s is not a PNG or JPG image: %w", imgPath, err)
		}
		raw, err := b.Call(ctx, args.File, "get_screenshot", map[string]any{"node_id": args.NodeID, "scale": scale}, screenshotTimeout)
		if err != nil {
			return nil, nil, err
		}
		var shot screenshotResult
		if err := json.Unmarshal(raw, &shot); err != nil {
			return nil, nil, fmt.Errorf("bad screenshot payload from plugin: %w", err)
		}
		pngBytes, err := base64.StdEncoding.DecodeString(shot.Data)
		if err != nil {
			return nil, nil, fmt.Errorf("decode screenshot base64: %w", err)
		}
		figImg, err := png.Decode(bytes.NewReader(pngBytes))
		if err != nil {
			return nil, nil, fmt.Errorf("decode Figma screenshot: %w", err)
		}
		fw, fh := figImg.Bounds().Dx(), figImg.Bounds().Dy()
		pw, ph := pageImg.Bounds().Dx(), pageImg.Bounds().Dy()
		if fw == 0 || fh == 0 || pw == 0 || ph == 0 {
			return nil, nil, fmt.Errorf("an image is empty")
		}
		fa, pa := float64(fw)/float64(fh), float64(pw)/float64(ph)
		if math.Abs(fa-pa)/fa > maxAspectGap {
			return nil, nil, fmt.Errorf("the frame is %dx%d (ratio %.3f) but %s is %dx%d (ratio %.3f); capture the same area so they line up",
				fw, fh, fa, args.Image, pw, ph, pa)
		}
		ref := resizeAvg(figImg, fw, fh)
		other := resizeAvg(pageImg, fw, fh)
		res := diffImages(ref, other, threshold)

		var buf bytes.Buffer
		if err := png.Encode(&buf, res.Overlay); err != nil {
			return nil, nil, err
		}
		if shot.Scale > 0 {
			scale = shot.Scale // the plugin lowers the scale for frames over 2000px
		}
		text := compareReport(res, fw, fh, scale, threshold)
		if diffDest != "" {
			if err := os.MkdirAll(filepath.Dir(diffDest), 0o755); err != nil {
				return nil, nil, fmt.Errorf("create directory: %w", err)
			}
			if err := os.WriteFile(diffDest, buf.Bytes(), 0o644); err != nil {
				return nil, nil, fmt.Errorf("write diff image: %w", err)
			}
			text += "\nDiff image saved to " + diffDest
		}
		return &mcp.CallToolResult{Content: []mcp.Content{
			&mcp.TextContent{Text: text},
			&mcp.ImageContent{Data: buf.Bytes(), MIMEType: "image/png"},
		}}, nil, nil
	})
}
