package tools

import (
	"context"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func promptSession(t *testing.T) *mcp.ClientSession {
	t.Helper()
	ctx := context.Background()
	server := mcp.NewServer(&mcp.Implementation{Name: "t", Version: "0"}, nil)
	RegisterPrompts(server)
	ct, st := mcp.NewInMemoryTransports()
	if _, err := server.Connect(ctx, st, nil); err != nil {
		t.Fatal(err)
	}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "c", Version: "0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { session.Close() })
	return session
}

func promptNames(t *testing.T, s *mcp.ClientSession) string {
	res, err := s.ListPrompts(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, p := range res.Prompts {
		names = append(names, p.Name)
	}
	return strings.Join(names, ",")
}

func TestImplementDesignPrompt(t *testing.T) {
	s := promptSession(t)
	if got := promptNames(t, s); got != "design_workflow,implement_design" {
		t.Errorf("prompts = %s", got)
	}
	get := func(args map[string]string) string {
		res, err := s.GetPrompt(context.Background(), &mcp.GetPromptParams{Name: "implement_design", Arguments: args})
		if err != nil {
			t.Fatal(err)
		}
		return res.Messages[0].Content.(*mcp.TextContent).Text
	}
	text := get(map[string]string{"frame": "https://figma.com/design/k/f?node-id=12-34", "target": "src/Pricing.tsx"})
	for _, want := range []string{"node-id=12-34", "src/Pricing.tsx", "compare_images", "width: 100%, HUG"} {
		if !strings.Contains(text, want) {
			t.Errorf("prompt is missing %q", want)
		}
	}
	if text := get(nil); !strings.Contains(text, "wait_for_selection") {
		t.Error("with no frame the prompt should fall back to the selection")
	}
}

func TestReadOnlyKeepsOnlyImplementDesign(t *testing.T) {
	t.Setenv("FIGMA_MCP_READONLY", "1")
	if got := promptNames(t, promptSession(t)); got != "implement_design" {
		t.Errorf("read-only prompts = %s, want implement_design only", got)
	}
}
