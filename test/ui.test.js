// Tests the bridge-connection logic in plugin/ui.html with a stub DOM and a
// scripted WebSocket. Run: make test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function boot(openPorts) {
  const html = fs.readFileSync(path.join(__dirname, "../plugin/ui.html"), "utf8");
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  const sockets = [];
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.port = Number(/:(\d+)\//.exec(url)[1]);
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
      // the server answers (or refuses) asynchronously, like a real socket
      setTimeout(() => {
        if (openPorts.includes(this.port)) {
          this.readyState = 1;
          this.onopen && this.onopen();
        } else {
          this.readyState = 3;
          this.onerror && this.onerror();
          this.onclose && this.onclose();
        }
      }, 1);
    }
    send(data) { this.sent.push(data); }
    close() { this.readyState = 3; this.onclose && this.onclose(); }
  }
  FakeSocket.OPEN = 1;
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, className: "", textContent: "", style: {}, addEventListener() {}, setAttribute() {} });
  const sandbox = {
    WebSocket: FakeSocket,
    document: { getElementById: el, addEventListener() {}, hidden: false },
    parent: { postMessage() {} },
    window: {},
    // swallow the 1s reconnect loop so the test process can exit
    setTimeout: (fn, ms) => (ms >= 500 ? 0 : setTimeout(fn, ms)), clearTimeout, JSON, console, Promise, Array, Object, Number, String, Math, Error,
    navigator: {},
  };
  sandbox.window = sandbox;
  vm.runInNewContext(script, sandbox);
  return { sockets, els, sandbox };
}

test("connects to the one port that answers and drops the other attempts", async () => {
  const { sockets, els } = boot([2003]);
  assert.deepStrictEqual(sockets.map((s) => s.port), [2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009]);
  await new Promise((r) => setTimeout(r, 20));
  assert.match(els.status.textContent, /^Connected \(port 2003\)$/);
  assert.strictEqual(els.dot.className, "on");
  assert.strictEqual(sockets.filter((s) => s.readyState === 1).length, 1);
});

test("the default port shows no port number, and nothing listening means searching", async () => {
  const a = boot([2000]);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(a.els.status.textContent, "Connected");
  const b = boot([]);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(b.els.status.textContent, "Searching for MCP server…");
  assert.strictEqual(b.els.dot.className, "");
});
