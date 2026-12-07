package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/vophuocthanh/figma-mcp-console/internal/bridge"
)

// Benchmarks for the server's own overhead: real binary, real MCP client over
// stdio, real WebSocket bridge, and a fake plugin that answers at once. Figma's
// own work (creating nodes, exporting PNGs) is not included.
// Run: go test ./cmd/figma-mcp -run '^$' -bench . -benchtime 200x

func buildServer(b *testing.B) string {
	b.Helper()
	bin := filepath.Join(b.TempDir(), "figma-mcp")
	if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		b.Fatalf("build server: %v\n%s", err, out)
	}
	return bin
}

func freePort(b *testing.B) int {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		b.Fatal(err)
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port
}

func startServer(ctx context.Context, b *testing.B, bin string, port int) *mcp.ClientSession {
	cmd := exec.Command(bin)
	cmd.Dir = b.TempDir()
	cmd.Env = append(cmd.Environ(), fmt.Sprintf("FIGMA_MCP_PORT=%d", port))
	session, err := mcp.NewClient(&mcp.Implementation{Name: "bench", Version: "0"}, nil).
		Connect(ctx, &mcp.CommandTransport{Command: cmd}, nil)
	if err != nil {
		b.Fatalf("connect: %v", err)
	}
	return session
}

// connectedSession starts the server and attaches a fake plugin that echoes
// a small result for every command.
func connectedSession(ctx context.Context, b *testing.B) *mcp.ClientSession {
	port := freePort(b)
	session := startServer(ctx, b, buildServer(b), port)
	b.Cleanup(func() { session.Close() })
	var conn *websocket.Conn
	var err error
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if conn, _, err = websocket.Dial(ctx, fmt.Sprintf("ws://127.0.0.1:%d/ws", port), nil); err == nil {
			break
		}
	}
	if conn == nil {
		b.Fatalf("fake plugin could not dial: %v", err)
	}
	b.Cleanup(func() { conn.CloseNow() })
	go func() {
		for {
			var req bridge.Request
			if wsjson.Read(ctx, conn, &req) != nil {
				return
			}
			result, _ := json.Marshal(map[string]any{"id": "1:2", "name": "Frame", "type": "FRAME"})
			wsjson.Write(ctx, conn, bridge.Response{ID: req.ID, Result: result})
		}
	}()
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		res, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "get_selection"})
		if err == nil && !res.IsError {
			return session
		}
		if time.Now().After(deadline) {
			b.Fatalf("plugin never answered: %v %+v", err, res)
		}
	}
}

func call(ctx context.Context, b *testing.B, s *mcp.ClientSession, name string, args any) {
	res, err := s.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil || res.IsError {
		b.Fatalf("%s: %v %+v", name, err, res)
	}
}

// BenchmarkStartup: launch the server until the client has the tool list.
func BenchmarkStartup(b *testing.B) {
	bin := buildServer(b)
	ctx := context.Background()
	for i := 0; i < b.N; i++ {
		s := startServer(ctx, b, bin, freePort(b))
		if _, err := s.ListTools(ctx, nil); err != nil {
			b.Fatal(err)
		}
		s.Close()
	}
}

// BenchmarkToolCall: one round trip AI client → server → bridge → plugin → back.
func BenchmarkToolCall(b *testing.B) {
	ctx := context.Background()
	s := connectedSession(ctx, b)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		call(ctx, b, s, "get_selection", nil)
	}
}

const layoutSteps = 20

func frameArgs(i int) map[string]any {
	return map[string]any{"name": fmt.Sprintf("card %d", i), "x": 0, "y": i * 120, "width": 320, "height": 100}
}

// BenchmarkLayout20Separate: 20 create_frame calls, one by one.
func BenchmarkLayout20Separate(b *testing.B) {
	ctx := context.Background()
	s := connectedSession(ctx, b)
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for j := 0; j < layoutSteps; j++ {
			call(ctx, b, s, "create_frame", frameArgs(j))
		}
	}
}

// BenchmarkLayout20Batch: the same 20 frames in one batch call.
func BenchmarkLayout20Batch(b *testing.B) {
	ctx := context.Background()
	s := connectedSession(ctx, b)
	steps := make([]map[string]any, layoutSteps)
	for j := range steps {
		steps[j] = map[string]any{"tool": "create_frame", "args": frameArgs(j)}
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		call(ctx, b, s, "batch", map[string]any{"steps": steps})
	}
}
