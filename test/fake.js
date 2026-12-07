// A small fake of the Figma plugin API, enough to run plugin/code.js and drive
// it the way the bridge does (postMessage in, reply out). Shared by the tests.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(opts = {}) {
  const nodes = new Map();
  let nextId = 1;
  class Node {
    constructor(type) {
      Object.assign(this, {
        id: "1:" + nextId++, type, name: type, x: 0, y: 0, width: 100, height: 100,
        children: [], parent: null, fills: [], strokes: [], effects: [], opacity: 1,
        visible: true, locked: false, rotation: 0, clipsContent: false, blendMode: "PASS_THROUGH",
        constraints: { horizontal: "MIN", vertical: "MIN" }, cornerRadius: 0, layoutMode: "NONE", strokeWeight: 1,
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0, itemSpacing: 0,
        layoutSizingHorizontal: "FIXED", layoutSizingVertical: "FIXED",
        layoutWrap: "NO_WRAP", counterAxisSpacing: null, minWidth: null, maxWidth: null, minHeight: null, maxHeight: null,
      });
      this.strokeAlign = "INSIDE";
      // Figma rejects non-numbers for x/y (e.g. undefined from an omitted field)
      for (const k of ["x", "y"]) {
        let v = this[k];
        Object.defineProperty(this, k, {
          enumerable: true,
          get: () => v,
          set: (n) => {
            if (typeof n !== "number" || Number.isNaN(n)) throw new Error("in set_" + k + ": expected number, got " + n);
            v = n;
          },
        });
      }
      // only containers can hold children, as in Figma ("appendChild" in node)
      if (["PAGE", "FRAME", "GROUP", "COMPONENT", "COMPONENT_SET", "SECTION", "BOOLEAN_OPERATION"].includes(type)) {
        this.appendChild = (c) => this.insertChild(this.children.length, c);
        this.insertChild = (i, c) => {
          if (c.parent) c.parent.children.splice(c.parent.children.indexOf(c), 1);
          c.parent = this;
          this.children.splice(i, 0, c);
        };
      }
      nodes.set(this.id, this);
    }
    resize(w, h) { this.width = w; this.height = h; }
    remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.removed = true; nodes.delete(this.id); }
    clone() { const c = new Node(this.type); Object.assign(c, { name: this.name, width: this.width, height: this.height, x: this.x, y: this.y }); if (this.parent) this.parent.appendChild(c); return c; }
    async exportAsync(settings) { this.exported = settings; return new Uint8Array([1, 2, 3]); }
    getRangeAllFontNames() { return [this.fontName]; }
    async setFillStyleIdAsync(id) { this.fillStyleId = id; }
    async setStrokeStyleIdAsync(id) { this.strokeStyleId = id; }
    async setTextStyleIdAsync(id) { this.textStyleId = id; }
    async setEffectStyleIdAsync(id) { this.effectStyleId = id; }
    createInstance() { const i = new Node("INSTANCE"); i.main = this; i.name = this.name; return i; }
    swapComponent(c) { this.main = c; }
    detachInstance() { this.type = "FRAME"; return this; }
    setBoundVariable(field, v) { (this.bound = this.bound || {})[field] = v.id; }
    findAll(fn) { return this.children.flatMap((c) => [c, ...c.findAll(fn)]).filter(fn); }
    resizeWithoutConstraints(w, h) { this.resize(w, h); }
    setPluginData(k, v) { (this.data = this.data || {})[k] = v; }
    getPluginData(k) { return (this.data && this.data[k]) || ""; }
    async setReactionsAsync(r) { this.reactions = r; }
    addComponentProperty(name, type, def) { this.props = (this.props || []).concat([{ name, type, def }]); return name + "#1:0"; }
    setProperties(p) { this.componentProperties = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { type: "TEXT", value: v }])); }
  }
  const page = new Node("PAGE");
  const replies = [];
  const messages = [];
  const handlersByEvent = {};
  const pages = [Object.assign(page, { name: "Page 1", selection: [] })];
  const calls = [];
  const styles = {
    list: [],
    add(type) { const st = { id: "S:" + (styles.list.length + 1), type, name: "" }; styles.list.push(st); return st; },
  };
  const variables = { cols: [], vars: [] };
  const figma = {
    fileKey: "KEY", editorType: opts.editorType || "figma",
    root: {
      name: "Test", getPluginData: () => "", setPluginData() {}, children: pages,
      findAllWithCriteria: ({ types }) => [...nodes.values()].filter((n) => types.includes(n.type)),
    },
    currentPage: page,
    clientStorage: { getAsync: async () => "", setAsync: async () => {} },
    ui: { postMessage: (m) => { messages.push(m); if (m.id) replies.push(m); }, resize() {}, onmessage: null },
    showUI() {}, mixed: Symbol("mixed"),
    on(ev, fn) { (handlersByEvent[ev] = handlersByEvent[ev] || []).push(fn); },
    off(ev, fn) { handlersByEvent[ev] = (handlersByEvent[ev] || []).filter((f) => f !== fn); },
    commitUndo() { calls.push("commitUndo"); },
    triggerUndo() { calls.push("triggerUndo"); },
    createFrame: () => new Node("FRAME"),
    createRectangle: () => new Node("RECTANGLE"),
    createEllipse: () => new Node("ELLIPSE"),
    createPage() { const p = new Node("PAGE"); p.selection = []; pages.push(p); return p; },
    async setCurrentPageAsync(p) { figma.currentPage = p; },
    createNodeFromSvg(svg) { if (!svg.includes("<svg")) throw new Error("bad svg"); return new Node("FRAME"); },
    union: (ns, parent) => { const n = new Node("BOOLEAN_OPERATION"); n.op = "union"; parent.appendChild(n); return n; },
    flatten: (ns, parent) => { const n = new Node("VECTOR"); parent.appendChild(n); return n; },
    combineAsVariants(comps, parent) {
      const set = new Node("COMPONENT_SET");
      comps.forEach((c) => set.appendChild(c));
      parent.appendChild(set);
      return set;
    },
    createSticky() { const n = new Node("STICKY"); n.text = { characters: "", fontName: { family: "Inter", style: "Medium" } }; return n; },
    createConnector() { const n = new Node("CONNECTOR"); n.text = { characters: "", fontName: { family: "Inter", style: "Medium" } }; return n; },
    createSection() { return new Node("SECTION"); },
    loadFontAsync: async () => {},
    createText() { const t = new Node("TEXT"); t.characters = ""; t.fontName = { family: "Inter", style: "Regular" }; t.fontSize = 12; return t; },
    createLine() { return new Node("LINE"); },
    group(ns, parent) { const g = new Node("GROUP"); parent.appendChild(g); ns.forEach((n) => g.appendChild(n)); return g; },
    ungroup(g) { const kids = [...g.children]; kids.forEach((k) => g.parent.appendChild(k)); g.remove(); return kids; },
    listAvailableFontsAsync: async () => [
      { fontName: { family: "Inter", style: "Regular" } }, { fontName: { family: "Inter", style: "Bold" } },
      { fontName: { family: "Roboto", style: "Regular" } },
    ],
    createImage: () => ({ hash: "h1", getSizeAsync: async () => ({ width: 40, height: 20 }) }),
    base64Decode: (s) => Buffer.from(s, "base64"),
    base64Encode: (b) => Buffer.from(b).toString("base64"),
    createComponentFromNode(n) { n.type = "COMPONENT"; return n; },
    createPaintStyle() { return styles.add("PAINT"); },
    createTextStyle() { return styles.add("TEXT"); },
    createEffectStyle() { return styles.add("EFFECT"); },
    getStyleByIdAsync: async (id) => styles.list.find((x) => x.id === id) || null,
    getLocalPaintStylesAsync: async () => styles.list.filter((x) => x.type === "PAINT"),
    getLocalTextStylesAsync: async () => styles.list.filter((x) => x.type === "TEXT"),
    getLocalEffectStylesAsync: async () => styles.list.filter((x) => x.type === "EFFECT"),
    getLocalGridStylesAsync: async () => [],
    loadAllPagesAsync: async () => {},
    viewport: { scrollAndZoomIntoView() {} },
    getNodeByIdAsync: async (id) => nodes.get(id) || null,
    variables: {
      getLocalVariableCollectionsAsync: async () => [...variables.cols], // copies, like Figma
      getLocalVariablesAsync: async () => [...variables.vars],
      createVariableCollection(name) {
        const c = { id: "C" + (variables.cols.length + 1), name, defaultModeId: "m0", modes: [{ modeId: "m0", name: "Mode 1" }],
          renameMode(id, n) { this.modes.find((m) => m.modeId === id).name = n; },
          addMode(n) { const modeId = "m" + this.modes.length; this.modes.push({ modeId, name: n }); return modeId; } };
        variables.cols.push(c);
        return c;
      },
      createVariable(name, col, type) {
        const v = { id: "V" + (variables.vars.length + 1), name, resolvedType: type, variableCollectionId: col.id, values: {},
          get valuesByMode() { return this.values; },
          setValueForMode(modeId, val) { this.values[modeId] = val; } };
        variables.vars.push(v);
        return v;
      },
      createVariableAlias: (v) => ({ type: "VARIABLE_ALIAS", id: v.id }),
      getVariableByIdAsync: async (id) => variables.vars.find((v) => v.id === id) || null,
      getVariableCollectionByIdAsync: async (id) => variables.cols.find((c) => c.id === id) || null,
      setBoundVariableForPaint: (paint, field, v) => ({ ...paint, boundVariables: { [field]: { type: "VARIABLE_ALIAS", id: v.id } } }),
    },
  };
  figma.currentPage.selection = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../plugin/code.js"), "utf8"), {
    figma, __html__: "", console, Promise, Math, Number, Object, Array, String, Error, Symbol, setTimeout, clearTimeout, JSON,
  });
  let id = 0;
  const call = async (command, params) => {
    const before = replies.length;
    await figma.ui.onmessage({ id: "m" + ++id, command, params });
    while (replies.length === before) await new Promise((r) => setTimeout(r, 1));
    // like postMessage, hand back a structured copy (also avoids vm-realm prototypes)
    return JSON.parse(JSON.stringify(replies[replies.length - 1]));
  };
  const emit = (ev) => (handlersByEvent[ev] || []).slice().forEach((fn) => fn());
  return { call, nodes, figma, messages, calls, emit, variables };
}

module.exports = { load };
