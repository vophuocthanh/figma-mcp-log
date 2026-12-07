package tools

import (
	"context"
	"fmt"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// RegisterPrompts adds the built-in workflow prompts to the MCP server.
func RegisterPrompts(s *mcp.Server) {
	// implement_design only reads Figma, so it stays available in read-only mode.
	s.AddPrompt(&mcp.Prompt{
		Name:        "implement_design",
		Description: "Step-by-step workflow for turning a Figma frame into code in this project, then checking it against the design.",
		Arguments: []*mcp.PromptArgument{
			{Name: "frame", Description: "Figma link to the frame (Copy link to selection), or a node id like 12:34. Leave empty to use the current selection"},
			{Name: "target", Description: "Where and how to build it, e.g. 'src/pages/Pricing.tsx with our Tailwind setup'. Leave empty to follow the project's conventions"},
		},
	}, func(ctx context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		frame := req.Params.Arguments["frame"]
		if frame == "" {
			frame = "the frame currently selected in Figma (call get_selection; if nothing is selected, call wait_for_selection and ask the user to click it)"
		}
		target := req.Params.Arguments["target"]
		if target == "" {
			target = "the place and stack this project already uses for similar screens"
		}
		text := fmt.Sprintf(`Implement this Figma design in our codebase: %s
Build it in: %s

Follow this workflow, using the figma-log MCP tools:

1. Find the node: in a Figma link the node id is the node-id query value with "-" replaced by ":" (node-id=12-34 → 12:34). With several files connected, pass the file parameter (see list_files).
2. Look first: get_screenshot of the frame, so you know what it should look like.
3. Read the structure: get_design_context with format "css" and depth 3. It returns code-ready values per layer: flex layout, fill/hug sizing, colors, borders, radius, shadows, typography, and for text with several styles a segments list. Call it again on deeper subtrees instead of guessing.
4. Use the design tokens: names under variables/styles in that output (e.g. color/bg/primary) map to the project's theme. Read get_variable_defs, find the matching tokens in the code and use them, never the raw hex. If the project has no tokens yet, offer export_tokens (css or tailwind).
5. Reuse before writing: search the codebase for existing components that match instances in the design (get_design_context shows their main component names) and use them.
6. Export real assets with download_assets into the project's asset folder: SVG for icons and logos, PNG at scale 2 for photos and layers with image fills. Do not redraw icons by hand.
7. Write the code in the project's own style. Map Figma auto-layout to flexbox (gap, padding, justify/align, wrap and row gap), FILL to flex: 1 / width: 100%%, HUG to auto size, min/max sizes as given.
8. Check against the design: run the app, take a screenshot of the built page at the frame's width showing the same area, save it in the project, then call compare_images with the frame's node_id. Fix the regions it reports and compare again, until the remaining differences are explained (real content, fonts not installed, anti-aliasing).
9. Report what you built, which tokens and components you reused, which assets you exported, and the final compare_images result.`, frame, target)
		return &mcp.GetPromptResult{
			Description: "Figma → code workflow",
			Messages: []*mcp.PromptMessage{
				{Role: "user", Content: &mcp.TextContent{Text: text}},
			},
		}, nil
	})

	if ReadOnly() {
		return // design_workflow tells the AI to edit the file
	}
	s.AddPrompt(&mcp.Prompt{
		Name:        "design_workflow",
		Description: "Step-by-step workflow for creating a design in Figma from a brief.",
		Arguments: []*mcp.PromptArgument{
			{Name: "brief", Description: "What to design (e.g. 'a login screen for a fintech app')", Required: true},
		},
	}, func(ctx context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		brief := req.Params.Arguments["brief"]
		text := fmt.Sprintf(`Design the following in Figma: %s

Follow this workflow, using the figma-log MCP tools:

1. Inspect first: call get_metadata and get_selection to understand the current file and where to place new work. In large files, locate existing layers with find_nodes instead of walking the tree.
2. Create a root frame with create_frame at an empty spot on the page, sized for the target device (e.g. 390x844 for mobile, 1440x900 for desktop). All other layers go inside it via parent_id.
3. Build the layout top-down with create_frame / create_rectangle / create_text, giving every node a descriptive name. Prefer set_auto_layout on container frames (direction, item_spacing, padding) over manual x/y positioning — only position absolutely when auto-layout does not fit.
4. Style: set_fills for fill colors, set_corner_radius for rounded corners, set_strokes for borders, set_effects for shadows and blurs.
5. Verify visually: call get_screenshot on the root frame after each meaningful chunk of work and compare against the brief.
6. Iterate: fix issues with move_nodes, resize_nodes, set_characters, set_fills, remove_nodes until the screenshot matches the intent.
7. Finish by calling set_selection on the root frame so the user can see the result. If the user wants assets in their codebase, export icons/images with download_assets — SVG for pure vector nodes (icons, logos), PNG at scale 2 for nodes with raster IMAGE fills or blur/shadow effects.`, brief)
		return &mcp.GetPromptResult{
			Description: "Figma design workflow",
			Messages: []*mcp.PromptMessage{
				{Role: "user", Content: &mcp.TextContent{Text: text}},
			},
		}, nil
	})
}
