package tools

import (
	"context"
	"log"
	"os"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/vophuocthanh/figma-mcp-console/internal/bridge"
)

// ReadOnly reports whether FIGMA_MCP_READONLY is set: the server then only
// registers tools that never change the Figma file.
func ReadOnly() bool {
	v := strings.ToLower(os.Getenv("FIGMA_MCP_READONLY"))
	return v != "" && v != "0" && v != "false"
}

// readOnlyTools are the tools that stay available in read-only mode.
// download_assets and export_tokens write to the project, not to Figma.
var readOnlyTools = map[string]bool{
	"list_files": true, "get_metadata": true, "get_selection": true, "get_design_context": true,
	"find_nodes": true, "list_available_fonts": true, "get_local_components": true,
	"get_local_styles": true, "get_variable_defs": true, "get_screenshot": true,
	"download_assets": true, "list_pages": true, "wait_for_selection": true,
	"get_node_notes": true, "export_tokens": true, "compare_images": true,
}

// allowed reports whether a tool may be registered in the current mode.
func allowed(name string) bool { return !ReadOnly() || readOnlyTools[name] }

// ---- argument types for the extra tools ----

type createPageArgs struct {
	fileArg
	Name     string `json:"name" jsonschema:"page name"`
	SwitchTo bool   `json:"switch_to,omitempty" jsonschema:"make the new page the current one, so later create_* calls land on it"`
}

type renamePageArgs struct {
	fileArg
	PageID string `json:"page_id" jsonschema:"page ID from list_pages"`
	Name   string `json:"name" jsonschema:"new page name"`
}

type pageArgs struct {
	fileArg
	PageID string `json:"page_id" jsonschema:"page ID from list_pages"`
}

type transitionSpec struct {
	Type      string   `json:"type" jsonschema:"DISSOLVE, SMART_ANIMATE, MOVE_IN, MOVE_OUT, PUSH, SLIDE_IN or SLIDE_OUT"`
	Duration  *float64 `json:"duration,omitempty" jsonschema:"seconds (default 0.3)"`
	Easing    string   `json:"easing,omitempty" jsonschema:"EASE_IN, EASE_OUT (default), EASE_IN_AND_OUT or LINEAR"`
	Direction string   `json:"direction,omitempty" jsonschema:"LEFT (default), RIGHT, TOP or BOTTOM for MOVE_*, PUSH and SLIDE_*"`
}

type reactionSpec struct {
	Trigger        string          `json:"trigger,omitempty" jsonschema:"ON_CLICK (default), ON_HOVER, ON_PRESS, ON_DRAG, MOUSE_ENTER, MOUSE_LEAVE or AFTER_TIMEOUT"`
	TimeoutSeconds *float64        `json:"timeout_seconds,omitempty" jsonschema:"delay for AFTER_TIMEOUT (default 1)"`
	Action         string          `json:"action,omitempty" jsonschema:"NAVIGATE (default), OVERLAY, SWAP, BACK, CLOSE or URL"`
	DestinationID  string          `json:"destination_id,omitempty" jsonschema:"target frame ID for NAVIGATE, OVERLAY and SWAP"`
	URL            string          `json:"url,omitempty" jsonschema:"address for the URL action"`
	Transition     *transitionSpec `json:"transition,omitempty" jsonschema:"animation for NAVIGATE, OVERLAY and SWAP (default: instant)"`
}

type setReactionsArgs struct {
	fileArg
	NodeID    string         `json:"node_id" jsonschema:"layer that reacts, e.g. a button"`
	Reactions []reactionSpec `json:"reactions" jsonschema:"the layer's full interaction list, replacing existing ones; empty list removes all"`
}

type booleanArgs struct {
	fileArg
	NodeIDs   []string `json:"node_ids" jsonschema:"at least 2 shapes or vectors to combine"`
	Operation string   `json:"operation" jsonschema:"UNION, SUBTRACT (first minus the rest), INTERSECT or EXCLUDE"`
	Name      string   `json:"name,omitempty" jsonschema:"name for the result"`
}

type flattenArgs struct {
	fileArg
	NodeIDs []string `json:"node_ids" jsonschema:"layers to merge into one vector"`
	Name    string   `json:"name,omitempty" jsonschema:"name for the result"`
}

type vectorFromSVGArgs struct {
	fileArg
	SVG      string  `json:"svg" jsonschema:"complete SVG markup, <svg>...</svg>"`
	X        float64 `json:"x,omitempty" jsonschema:"x position"`
	Y        float64 `json:"y,omitempty" jsonschema:"y position"`
	Width    float64 `json:"width,omitempty" jsonschema:"resize to this width (needs height too; default: the SVG's size)"`
	Height   float64 `json:"height,omitempty" jsonschema:"resize to this height"`
	Name     string  `json:"name,omitempty" jsonschema:"layer name"`
	ParentID string  `json:"parent_id,omitempty" jsonschema:"node ID to append into (default: current page)"`
}

type componentSetArgs struct {
	fileArg
	ComponentIDs []string `json:"component_ids" jsonschema:"COMPONENT nodes to combine as variants; name each Property=Value (e.g. Size=Large) before combining"`
	Name         string   `json:"name,omitempty" jsonschema:"component set name"`
}

type addComponentPropArgs struct {
	fileArg
	ComponentID  string `json:"component_id" jsonschema:"COMPONENT or COMPONENT_SET to add the property to"`
	Name         string `json:"name" jsonschema:"property name, e.g. Label or Show icon"`
	Type         string `json:"type" jsonschema:"BOOLEAN, TEXT or INSTANCE_SWAP (variant properties come from the variant names)"`
	DefaultValue any    `json:"default_value,omitempty" jsonschema:"default: true for BOOLEAN, empty string for TEXT; a component ID for INSTANCE_SWAP"`
}

type bindComponentPropArgs struct {
	fileArg
	NodeID      string `json:"node_id" jsonschema:"layer inside the component to drive"`
	Field       string `json:"field" jsonschema:"visible (BOOLEAN property), characters (TEXT property) or main_component (INSTANCE_SWAP property)"`
	PropertyKey string `json:"property_key" jsonschema:"key returned by add_component_property"`
}

type setInstancePropsArgs struct {
	fileArg
	InstanceID string         `json:"instance_id" jsonschema:"INSTANCE to change"`
	Properties map[string]any `json:"properties" jsonschema:"property key (from get_local_components or get_design_context) to new value; variants use their name, e.g. Size"`
}

type waitSelectionArgs struct {
	fileArg
	TimeoutSeconds int  `json:"timeout_seconds,omitempty" jsonschema:"how long to wait, 1..300 (default 60)"`
	OnlyNew        bool `json:"only_new,omitempty" jsonschema:"wait for the next selection change even if something is selected now"`
}

type stickyArgs struct {
	fileArg
	Text     string  `json:"text" jsonschema:"sticky text"`
	X        float64 `json:"x,omitempty" jsonschema:"x position"`
	Y        float64 `json:"y,omitempty" jsonschema:"y position"`
	Color    string  `json:"color,omitempty" jsonschema:"sticky color as hex"`
	Name     string  `json:"name,omitempty" jsonschema:"layer name"`
	ParentID string  `json:"parent_id,omitempty" jsonschema:"section or page to place it in"`
}

type shapeWithTextArgs struct {
	fileArg
	ShapeType string  `json:"shape_type,omitempty" jsonschema:"SQUARE, ELLIPSE, ROUNDED_RECTANGLE (default), DIAMOND, TRIANGLE_UP, TRIANGLE_DOWN, PARALLELOGRAM_RIGHT, PARALLELOGRAM_LEFT, ENG_DATABASE, ENG_QUEUE, ENG_FILE or ENG_FOLDER"`
	Text      string  `json:"text,omitempty" jsonschema:"text inside the shape"`
	X         float64 `json:"x,omitempty" jsonschema:"x position"`
	Y         float64 `json:"y,omitempty" jsonschema:"y position"`
	Width     float64 `json:"width,omitempty" jsonschema:"width (needs height too)"`
	Height    float64 `json:"height,omitempty" jsonschema:"height"`
	FillColor string  `json:"fill_color,omitempty" jsonschema:"fill as hex"`
	Name      string  `json:"name,omitempty" jsonschema:"layer name"`
	ParentID  string  `json:"parent_id,omitempty" jsonschema:"section or page to place it in"`
}

type connectorArgs struct {
	fileArg
	FromID      string `json:"from_id" jsonschema:"node ID where the connector starts"`
	ToID        string `json:"to_id" jsonschema:"node ID where the connector ends (gets the arrow)"`
	LineType    string `json:"line_type,omitempty" jsonschema:"ELBOWED, STRAIGHT or CURVED"`
	Label       string `json:"label,omitempty" jsonschema:"text on the connector"`
	StartMagnet string `json:"start_magnet,omitempty" jsonschema:"AUTO (default), TOP, BOTTOM, LEFT or RIGHT"`
	EndMagnet   string `json:"end_magnet,omitempty" jsonschema:"AUTO (default), TOP, BOTTOM, LEFT or RIGHT"`
}

type sectionArgs struct {
	fileArg
	Name      string  `json:"name,omitempty" jsonschema:"section name"`
	X         float64 `json:"x,omitempty" jsonschema:"x position"`
	Y         float64 `json:"y,omitempty" jsonschema:"y position"`
	Width     float64 `json:"width,omitempty" jsonschema:"width (needs height too)"`
	Height    float64 `json:"height,omitempty" jsonschema:"height"`
	FillColor string  `json:"fill_color,omitempty" jsonschema:"fill as hex"`
}

type setNoteArgs struct {
	fileArg
	NodeID   string `json:"node_id" jsonschema:"node to leave the note on"`
	Note     string `json:"note" jsonschema:"note text, e.g. \"AI changed spacing, please review\"; empty string removes the note"`
	Annotate *bool  `json:"annotate,omitempty" jsonschema:"also show it as a visible Figma annotation prefixed with a robot (default true); false stores it as hidden plugin data only"`
}

type getNotesArgs struct {
	fileArg
	NodeID   string `json:"node_id,omitempty" jsonschema:"read the notes of this node; omit to list every node on the current page that has an AI note"`
	AllPages bool   `json:"all_pages,omitempty" jsonschema:"when listing, search every page instead of the current one"`
}

// registerExtra wires the tools added after the first release.
func registerExtra(s *mcp.Server, b *bridge.Router) {
	registerBridged[emptyArgs](s, b, "undo",
		"Undo the most recent change in the file (one AI command or one whole batch counts as one step). It uses Figma's undo, so "+
			"if the user edited the file after your last command, the user's edit is what gets undone: only call it right after your own change. "+
			"It reverts one step only; check with get_screenshot before assuming earlier steps are undone.",
		bridge.DefaultTimeout)
	registerBridged[emptyArgs](s, b, "list_pages",
		"List the pages of the file with their IDs and which one is current. create_* tools add to the current page.",
		bridge.DefaultTimeout)
	registerBridged[createPageArgs](s, b, "create_page", "Create a new page, optionally switching to it.", bridge.DefaultTimeout)
	registerBridged[renamePageArgs](s, b, "rename_page", "Rename a page.", bridge.DefaultTimeout)
	registerBridged[pageArgs](s, b, "set_current_page", "Switch to another page; later create_* and find_nodes calls act on it.", bridge.DefaultTimeout)
	registerBridged[setReactionsArgs](s, b, "set_reactions",
		"Set a layer's prototype interactions (click/hover/timeout → navigate, overlay, swap, back, close or open URL), "+
			"with optional transition. Replaces the layer's existing interactions. get_design_context (format css) shows them as `interactions`.",
		bridge.DefaultTimeout)
	registerBridged[booleanArgs](s, b, "create_boolean",
		"Combine shapes with a boolean operation (UNION, SUBTRACT, INTERSECT, EXCLUDE) into one layer.",
		bridge.DefaultTimeout)
	registerBridged[flattenArgs](s, b, "flatten_nodes", "Flatten layers into a single vector layer.", bridge.DefaultTimeout)
	registerBridged[vectorFromSVGArgs](s, b, "create_vector_from_svg",
		"Create vector layers from SVG markup (e.g. an icon from the codebase). Returns a frame containing the vectors.",
		bridge.DefaultTimeout)
	registerBridged[componentSetArgs](s, b, "create_component_set",
		"Combine COMPONENTs into a component set with variants. Name each component Property=Value first (e.g. Size=Large, State=Hover).",
		bridge.DefaultTimeout)
	registerBridged[addComponentPropArgs](s, b, "add_component_property",
		"Add a BOOLEAN, TEXT or INSTANCE_SWAP property to a component or component set. Returns its key; bind it to a layer with bind_component_property.",
		bridge.DefaultTimeout)
	registerBridged[bindComponentPropArgs](s, b, "bind_component_property",
		"Drive a layer inside a component from a component property (visibility, text content or swapped instance).",
		bridge.DefaultTimeout)
	registerBridged[setInstancePropsArgs](s, b, "set_instance_properties",
		"Set component property values (including variant choices) on an instance.",
		bridge.DefaultTimeout)
	registerBridged[stickyArgs](s, b, "create_sticky", "FigJam only: create a sticky note.", bridge.DefaultTimeout)
	registerBridged[shapeWithTextArgs](s, b, "create_shape_with_text", "FigJam only: create a shape with text inside (flowchart boxes, diamonds, database icons).", bridge.DefaultTimeout)
	registerBridged[connectorArgs](s, b, "create_connector", "FigJam only: draw a connector arrow between two nodes.", bridge.DefaultTimeout)
	registerBridged[sectionArgs](s, b, "create_section",
		"Create a section (a named container on the canvas). Works in Figma and FigJam; move layers into it with append_children.",
		bridge.DefaultTimeout)
	registerBridged[setNoteArgs](s, b, "set_node_note",
		"Leave a note on a node (stored with the node and shown as an annotation) to mark what the AI changed or what a person should review.",
		bridge.DefaultTimeout)
	registerBridged[getNotesArgs](s, b, "get_node_notes",
		"Read the AI note and annotations of one node, or list every node on the current page that has an AI note.",
		screenshotTimeout)

	if allowed("wait_for_selection") {
		mcp.AddTool(s, &mcp.Tool{
			Name: "wait_for_selection",
			Description: "Wait until the user selects something in Figma, then return the selection (names, ids, links). " +
				"Use it for \"I'll pick a frame, then you continue\". Returns immediately if something is already selected " +
				"unless only_new is set. timed_out is true when nothing was selected in time.",
		}, func(ctx context.Context, req *mcp.CallToolRequest, args waitSelectionArgs) (*mcp.CallToolResult, any, error) {
			secs := args.TimeoutSeconds
			if secs <= 0 {
				secs = 60
			}
			if secs > 300 {
				secs = 300
			}
			raw, err := b.Call(ctx, args.File, "wait_for_selection", args, time.Duration(secs+10)*time.Second)
			if err != nil {
				return nil, nil, err
			}
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(raw)}}}, nil, nil
		})
	}

	registerTokens(s, b)
	registerCompare(s, b)
}

func logReadOnly() {
	if ReadOnly() {
		log.Print("read-only mode (FIGMA_MCP_READONLY): editing tools are not registered")
	}
}
