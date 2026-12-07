package tools

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/vophuocthanh/figma-mcp-console/internal/bridge"
)

// tokenFile is the JSON shape export_tokens writes and import_tokens reads.
// Colors are "#rrggbb" ("#rrggbbaa" with transparency); "{other/name}" is an
// alias to another variable.
type tokenFile struct {
	Collections []tokenCollection `json:"collections"`
}

type tokenCollection struct {
	Name      string     `json:"name"`
	Modes     []string   `json:"modes"`
	Variables []tokenVar `json:"variables"`
}

type tokenVar struct {
	Name   string         `json:"name"`
	Type   string         `json:"type"`
	Values map[string]any `json:"values"`
}

// varDefs is the part of the plugin's get_variable_defs reply we read.
type varDefs struct {
	Collections []struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Modes []struct {
			ModeID string `json:"modeId"`
			Name   string `json:"name"`
		} `json:"modes"`
	} `json:"collections"`
	Variables []struct {
		ID           string                     `json:"id"`
		Name         string                     `json:"name"`
		ResolvedType string                     `json:"resolvedType"`
		CollectionID string                     `json:"collectionId"`
		ValuesByMode map[string]json.RawMessage `json:"valuesByMode"`
	} `json:"variables"`
}

func hexColor(r, g, b, a float64) string {
	c := func(x float64) int { return int(x*255 + 0.5) }
	s := fmt.Sprintf("#%02x%02x%02x", c(r), c(g), c(b))
	if a < 1 {
		s += fmt.Sprintf("%02x", c(a))
	}
	return s
}

// buildTokenFile converts the plugin's variable dump into tokenFile,
// resolving alias ids to variable names. collection filters by name when set.
func buildTokenFile(defs varDefs, collection string) (tokenFile, error) {
	nameByID := map[string]string{}
	for _, v := range defs.Variables {
		nameByID[v.ID] = v.Name
	}
	var out tokenFile
	for _, c := range defs.Collections {
		if collection != "" && !strings.EqualFold(c.Name, collection) {
			continue
		}
		tc := tokenCollection{Name: c.Name}
		for _, m := range c.Modes {
			tc.Modes = append(tc.Modes, m.Name)
		}
		for _, v := range defs.Variables {
			if v.CollectionID != c.ID {
				continue
			}
			tv := tokenVar{Name: v.Name, Type: v.ResolvedType, Values: map[string]any{}}
			for _, m := range c.Modes {
				raw, ok := v.ValuesByMode[m.ModeID]
				if !ok {
					continue
				}
				val, err := tokenValueFromJSON(raw, nameByID)
				if err != nil {
					return tokenFile{}, fmt.Errorf("variable %q, mode %q: %w", v.Name, m.Name, err)
				}
				tv.Values[m.Name] = val
			}
			tc.Variables = append(tc.Variables, tv)
		}
		out.Collections = append(out.Collections, tc)
	}
	if len(out.Collections) == 0 {
		if collection != "" {
			return out, fmt.Errorf("no variable collection named %q; check get_variable_defs", collection)
		}
		return out, fmt.Errorf("the file has no variable collections; create some with create_variable_collection")
	}
	return out, nil
}

func tokenValueFromJSON(raw json.RawMessage, nameByID map[string]string) (any, error) {
	var obj struct {
		Type string   `json:"type"`
		ID   string   `json:"id"`
		R    *float64 `json:"r"`
		G    *float64 `json:"g"`
		B    *float64 `json:"b"`
		A    *float64 `json:"a"`
	}
	if json.Unmarshal(raw, &obj) == nil {
		if obj.Type == "VARIABLE_ALIAS" {
			name, ok := nameByID[obj.ID]
			if !ok {
				return nil, fmt.Errorf("alias to unknown variable %s (a variable from a library?)", obj.ID)
			}
			return "{" + name + "}", nil
		}
		if obj.R != nil && obj.G != nil && obj.B != nil {
			a := 1.0
			if obj.A != nil {
				a = *obj.A
			}
			return hexColor(*obj.R, *obj.G, *obj.B, a), nil
		}
	}
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		return nil, err
	}
	return v, nil
}

var nonCSSName = regexp.MustCompile(`[^a-z0-9_-]+`)

// cssVarName turns "color/bg/Primary" into "--color-bg-primary".
func cssVarName(name string) string {
	n := nonCSSName.ReplaceAllString(strings.ToLower(strings.ReplaceAll(name, "/", "-")), "-")
	return "--" + strings.Trim(n, "-")
}

// formatCSS renders tokens as CSS custom properties: each collection's first
// mode goes in the base block (":root", or "@theme" for Tailwind v4), other
// modes in [data-theme="<mode>"]. BOOLEAN variables have no CSS form and are
// skipped; the count is returned.
func formatCSS(tf tokenFile, tailwind bool, floatUnit string) (string, int) {
	base := ":root"
	if tailwind {
		base = "@theme"
	}
	var root strings.Builder
	var modeOrder []string
	modeLines := map[string]*strings.Builder{}
	skipped := 0
	render := func(v tokenVar, val any) (string, bool) {
		switch x := val.(type) {
		case string:
			if strings.HasPrefix(x, "{") && strings.HasSuffix(x, "}") {
				return "var(" + cssVarName(x[1:len(x)-1]) + ")", true
			}
			if v.Type == "COLOR" {
				return x, true
			}
			return strconv.Quote(x), true
		case float64:
			return strconv.FormatFloat(x, 'f', -1, 64) + floatUnit, true
		}
		return "", false
	}
	for _, c := range tf.Collections {
		fmt.Fprintf(&root, "  /* %s */\n", c.Name)
		for mi, mode := range c.Modes {
			for _, v := range c.Variables {
				val, ok := v.Values[mode]
				if !ok {
					continue
				}
				text, ok := render(v, val)
				if !ok {
					if mi == 0 {
						skipped++
					}
					continue
				}
				line := fmt.Sprintf("%s: %s;\n", cssVarName(v.Name), text)
				if mi == 0 {
					root.WriteString("  " + line)
					continue
				}
				if modeLines[mode] == nil {
					modeLines[mode] = &strings.Builder{}
					modeOrder = append(modeOrder, mode)
				}
				modeLines[mode].WriteString("  " + line)
			}
		}
	}
	var out strings.Builder
	out.WriteString("/* Generated by figma-mcp export_tokens from the Figma variables. Re-run to update. */\n")
	fmt.Fprintf(&out, "%s {\n%s}\n", base, root.String())
	for _, mode := range modeOrder {
		fmt.Fprintf(&out, "\n[data-theme=%q] {\n%s}\n", mode, modeLines[mode].String())
	}
	return out.String(), skipped
}

type exportTokensArgs struct {
	fileArg
	Format     string `json:"format,omitempty" jsonschema:"json (default; also what import_tokens reads), css (CSS custom properties) or tailwind (Tailwind v4 @theme block)"`
	Collection string `json:"collection,omitempty" jsonschema:"export only this variable collection (default: all)"`
	Path       string `json:"path,omitempty" jsonschema:"destination file inside the project (default tokens.json for json, tokens.css for css and tailwind)"`
	FloatUnit  string `json:"float_unit,omitempty" jsonschema:"unit appended to FLOAT variables in css/tailwind: px (default) or none. Opacity and weight floats need none."`
}

type importTokensArgs struct {
	fileArg
	Path string `json:"path" jsonschema:"JSON file inside the project in the export_tokens json format"`
}

func registerTokens(s *mcp.Server, b *bridge.Router) {
	if allowed("export_tokens") {
		mcp.AddTool(s, &mcp.Tool{
			Name: "export_tokens",
			Description: "Write the file's variables (design tokens) to a file in the project: json, CSS custom properties or a Tailwind v4 @theme block, " +
				"one value per mode (light/dark). Deterministic: re-run after the design changes. CSS variable names come from the variable names " +
				"(color/bg/primary → --color-bg-primary), so for Tailwind name variables with its namespaces (color/…, spacing/…, radius/…).",
		}, func(ctx context.Context, req *mcp.CallToolRequest, args exportTokensArgs) (*mcp.CallToolResult, any, error) {
			format := strings.ToLower(args.Format)
			if format == "" {
				format = "json"
			}
			if format != "json" && format != "css" && format != "tailwind" {
				return nil, nil, fmt.Errorf("unknown format %q; use json, css or tailwind", args.Format)
			}
			path := args.Path
			if path == "" {
				path = "tokens.json"
				if format != "json" {
					path = "tokens.css"
				}
			}
			dest, err := resolveProjectPath(path)
			if err != nil {
				return nil, nil, err
			}
			raw, err := b.Call(ctx, args.File, "get_variable_defs", map[string]any{}, bridge.DefaultTimeout)
			if err != nil {
				return nil, nil, err
			}
			var defs varDefs
			if err := json.Unmarshal(raw, &defs); err != nil {
				return nil, nil, fmt.Errorf("bad variables payload from plugin: %w", err)
			}
			tf, err := buildTokenFile(defs, args.Collection)
			if err != nil {
				return nil, nil, err
			}
			var content string
			skipped := 0
			if format == "json" {
				data, err := json.MarshalIndent(tf, "", "  ")
				if err != nil {
					return nil, nil, err
				}
				content = string(data) + "\n"
			} else {
				unit := "px"
				if strings.EqualFold(args.FloatUnit, "none") {
					unit = ""
				}
				content, skipped = formatCSS(tf, format == "tailwind", unit)
			}
			if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
				return nil, nil, fmt.Errorf("create directory: %w", err)
			}
			if err := os.WriteFile(dest, []byte(content), 0o644); err != nil {
				return nil, nil, fmt.Errorf("write file: %w", err)
			}
			vars := 0
			for _, c := range tf.Collections {
				vars += len(c.Variables)
			}
			msg := fmt.Sprintf("Wrote %s: %d collection(s), %d variable(s) as %s.", dest, len(tf.Collections), vars, format)
			if skipped > 0 {
				msg += fmt.Sprintf(" Skipped %d BOOLEAN variable(s): CSS has no form for them.", skipped)
			}
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: msg}}}, nil, nil
		})
	}

	if allowed("import_tokens") {
		mcp.AddTool(s, &mcp.Tool{
			Name: "import_tokens",
			Description: "Create or update the file's variable collections, modes and variables from a JSON file in the export_tokens json format. " +
				"Existing variables with the same name are updated in place, so it can be re-run. \"{name}\" values become aliases.",
		}, func(ctx context.Context, req *mcp.CallToolRequest, args importTokensArgs) (*mcp.CallToolResult, any, error) {
			path, err := resolveProjectPath(args.Path)
			if err != nil {
				return nil, nil, err
			}
			data, err := os.ReadFile(path)
			if err != nil {
				return nil, nil, fmt.Errorf("read tokens file: %w", err)
			}
			if len(data) > 5<<20 {
				return nil, nil, fmt.Errorf("tokens file is over 5 MB")
			}
			var tf tokenFile
			if err := json.Unmarshal(data, &tf); err != nil {
				return nil, nil, fmt.Errorf("tokens file is not valid JSON: %w", err)
			}
			if err := validateTokenFile(tf); err != nil {
				return nil, nil, err
			}
			raw, err := b.Call(ctx, args.File, "import_tokens", tf, screenshotTimeout)
			if err != nil {
				return nil, nil, err
			}
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(raw)}}}, nil, nil
		})
	}
}

func validateTokenFile(tf tokenFile) error {
	if len(tf.Collections) == 0 {
		return fmt.Errorf(`tokens file needs a "collections" list (see export_tokens json output)`)
	}
	for _, c := range tf.Collections {
		if c.Name == "" {
			return fmt.Errorf("a collection has no name")
		}
		for _, v := range c.Variables {
			if v.Name == "" {
				return fmt.Errorf("collection %q has a variable without a name", c.Name)
			}
			switch v.Type {
			case "", "COLOR", "FLOAT", "STRING", "BOOLEAN":
			default:
				return fmt.Errorf("variable %q has type %q; use COLOR, FLOAT, STRING or BOOLEAN", v.Name, v.Type)
			}
		}
	}
	return nil
}
