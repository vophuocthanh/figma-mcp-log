package tools

import (
	"context"
	"encoding/json"
	"image"
	"image/color"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func listToolNames(t *testing.T) map[string]bool {
	t.Helper()
	ctx := context.Background()
	server := mcp.NewServer(&mcp.Implementation{Name: "t", Version: "0"}, nil)
	Register(server, nil) // registration never touches the router
	ct, st := mcp.NewInMemoryTransports()
	if _, err := server.Connect(ctx, st, nil); err != nil {
		t.Fatal(err)
	}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "c", Version: "0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	res, err := session.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, tool := range res.Tools {
		names[tool.Name] = true
	}
	return names
}

func TestReadOnlyModeHidesEditingTools(t *testing.T) {
	t.Setenv("FIGMA_MCP_READONLY", "")
	all := listToolNames(t)
	if !all["create_frame"] || !all["batch"] || !all["undo"] || !all["import_image"] {
		t.Fatalf("default mode should register editing tools, got %d tools", len(all))
	}

	t.Setenv("FIGMA_MCP_READONLY", "1")
	ro := listToolNames(t)
	for name := range ro {
		if !readOnlyTools[name] {
			t.Errorf("read-only mode registered %q, which is not on the read-only list", name)
		}
	}
	for _, name := range []string{"create_frame", "batch", "undo", "import_image", "set_fills", "import_tokens", "set_node_note"} {
		if ro[name] {
			t.Errorf("read-only mode still registers %q", name)
		}
	}
	for _, name := range []string{"get_design_context", "get_screenshot", "download_assets", "export_tokens", "wait_for_selection", "compare_images"} {
		if !ro[name] {
			t.Errorf("read-only mode lost %q", name)
		}
	}
}

func TestBuildTokenFileResolvesAliasesAndColors(t *testing.T) {
	var defs varDefs
	err := json.Unmarshal([]byte(`{
	  "collections": [{"id":"C1","name":"colors","modes":[{"modeId":"m1","name":"light"},{"modeId":"m2","name":"dark"}]}],
	  "variables": [
	    {"id":"V1","name":"color/gray/900","resolvedType":"COLOR","collectionId":"C1","valuesByMode":{"m1":{"r":0,"g":0,"b":0,"a":1},"m2":{"r":1,"g":1,"b":1,"a":0.5}}},
	    {"id":"V2","name":"color/text","resolvedType":"COLOR","collectionId":"C1","valuesByMode":{"m1":{"type":"VARIABLE_ALIAS","id":"V1"},"m2":{"r":1,"g":1,"b":1,"a":1}}},
	    {"id":"V3","name":"space/4","resolvedType":"FLOAT","collectionId":"C1","valuesByMode":{"m1":16,"m2":16}}
	  ]}`), &defs)
	if err != nil {
		t.Fatal(err)
	}
	tf, err := buildTokenFile(defs, "")
	if err != nil {
		t.Fatal(err)
	}
	vars := tf.Collections[0].Variables
	if got := vars[0].Values["m1"]; got != nil {
		t.Errorf("values are keyed by mode name, not id: %v", got)
	}
	if got := vars[0].Values["dark"]; got != "#ffffff80" {
		t.Errorf("alpha color = %v, want #ffffff80", got)
	}
	if got := vars[1].Values["light"]; got != "{color/gray/900}" {
		t.Errorf("alias = %v, want {color/gray/900}", got)
	}

	css, skipped := formatCSS(tf, false, "px")
	for _, want := range []string{
		":root {", "--color-gray-900: #000000;", "--color-text: var(--color-gray-900);",
		"--space-4: 16px;", `[data-theme="dark"] {`, "--color-text: #ffffff;",
	} {
		if !strings.Contains(css, want) {
			t.Errorf("css missing %q in:\n%s", want, css)
		}
	}
	if skipped != 0 {
		t.Errorf("skipped = %d, want 0", skipped)
	}
	tw, _ := formatCSS(tf, true, "")
	if !strings.Contains(tw, "@theme {") || !strings.Contains(tw, "--space-4: 16;") {
		t.Errorf("tailwind output wrong:\n%s", tw)
	}

	if _, err := buildTokenFile(defs, "nope"); err == nil || !strings.Contains(err.Error(), "nope") {
		t.Errorf("unknown collection should error naming it, got %v", err)
	}
}

func TestValidateTokenFile(t *testing.T) {
	if err := validateTokenFile(tokenFile{}); err == nil {
		t.Error("empty file should be rejected")
	}
	bad := tokenFile{Collections: []tokenCollection{{Name: "c", Variables: []tokenVar{{Name: "x", Type: "COLOUR"}}}}}
	if err := validateTokenFile(bad); err == nil {
		t.Error("unknown type should be rejected")
	}
	ok := tokenFile{Collections: []tokenCollection{{Name: "c", Variables: []tokenVar{{Name: "x", Type: "COLOR"}}}}}
	if err := validateTokenFile(ok); err != nil {
		t.Errorf("valid file rejected: %v", err)
	}
}

func solid(w, h int, c color.NRGBA) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, c)
		}
	}
	return img
}

func TestDiffImagesFindsTheChangedRegion(t *testing.T) {
	white := color.NRGBA{255, 255, 255, 255}
	a := solid(80, 80, white)
	if res := diffImages(a, solid(80, 80, white), 16); res.Percent != 0 || len(res.Cells) != 0 {
		t.Fatalf("identical images differ: %.2f%% %v", res.Percent, res.Cells)
	}
	b := solid(80, 80, white)
	for y := 0; y < 20; y++ { // top-left 20x20 block turns black
		for x := 0; x < 20; x++ {
			b.SetNRGBA(x, y, color.NRGBA{0, 0, 0, 255})
		}
	}
	res := diffImages(a, b, 16)
	if want := 400.0 * 100 / 6400; res.Percent < want-0.01 || res.Percent > want+0.01 {
		t.Errorf("percent = %.2f, want %.2f", res.Percent, want)
	}
	if len(res.Cells) == 0 || res.Cells[0].X != 0 || res.Cells[0].Y != 0 {
		t.Errorf("worst cell should be at the top-left, got %+v", res.Cells)
	}
	// a change below the tolerance is ignored
	near := solid(80, 80, color.NRGBA{250, 250, 250, 255})
	if res := diffImages(a, near, 16); res.Percent != 0 {
		t.Errorf("within-tolerance change counted: %.2f%%", res.Percent)
	}
	// transparent compares as white
	clear := solid(80, 80, color.NRGBA{0, 0, 0, 0})
	if res := diffImages(a, clear, 16); res.Percent != 0 {
		t.Errorf("transparent vs white should match, got %.2f%%", res.Percent)
	}
}

func TestResizeAvgHalvesARetinaImage(t *testing.T) {
	src := solid(40, 40, color.NRGBA{10, 20, 30, 255})
	got := resizeAvg(src, 20, 20)
	if got.Bounds().Dx() != 20 || got.NRGBAAt(7, 7) != (color.NRGBA{10, 20, 30, 255}) {
		t.Errorf("resize changed the color or size: %v %v", got.Bounds(), got.NRGBAAt(7, 7))
	}
}
