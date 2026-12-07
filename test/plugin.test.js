// Tests for plugin/code.js against the fake Figma API in fake.js. Run: make test
const test = require("node:test");
const assert = require("node:assert");
const { load } = require("./fake");

test("batch resolves $N references between steps", async () => {
  const { call, nodes } = load();
  const res = await call("batch", {
    steps: [
      { tool: "create_frame", args: { name: "card", x: 0, y: 0, width: 200, height: 100 } },
      { tool: "create_rectangle", args: { name: "bg", x: 0, y: 0, width: 50, height: 50, parent_id: "$1.id" } },
      { tool: "set_node_props", args: { node_id: "$2.id", opacity: 0.5 } },
    ],
  });
  assert.strictEqual(res.result.completed, 3);
  const [frame, rect] = [res.result.results[0], res.result.results[1]];
  assert.strictEqual(nodes.get(rect.id).parent.id, frame.id);
  assert.strictEqual(nodes.get(rect.id).opacity, 0.5);
});

test("batch stops at the first error and reports the step", async () => {
  const { call, nodes } = load();
  const res = await call("batch", {
    steps: [
      { tool: "create_frame", args: { name: "a", x: 0, y: 0, width: 10, height: 10 } },
      { tool: "set_fills", args: { node_id: "9:9", color: "#ff0000" } },
      { tool: "create_frame", args: { name: "never", x: 0, y: 0, width: 10, height: 10 } },
    ],
  });
  assert.strictEqual(res.result.completed, 1);
  assert.strictEqual(res.result.failed.step, 2);
  assert.match(res.result.failed.error, /find_nodes|get_selection/); // hint present
  assert.strictEqual([...nodes.values()].filter((n) => n.name === "never").length, 0);
});

test("batch keeps literal $$ text and blocks nested tools", async () => {
  const { call } = load();
  const ok = await call("batch", {
    steps: [{ tool: "create_frame", args: { name: "$$1.99", x: 0, y: 0, width: 1, height: 1 } }],
  });
  assert.strictEqual(ok.result.results[0].name, "$1.99");
  const res = await call("batch", {
    steps: [{ tool: "batch", args: { steps: [] } }],
  });
  assert.strictEqual(res.result.failed.step, 1);
  assert.match(res.result.failed.error, /cannot run inside batch/);
});

test("create_frame builds nested children with auto-layout and sizing", async () => {
  const { call, nodes } = load();
  const res = await call("create_frame", {
    name: "card", x: 0, y: 0, width: 300, height: 100, corner_radius: 8,
    auto_layout: { layout_mode: "VERTICAL", item_spacing: 12, padding: 16 },
    children: [
      { type: "rectangle", name: "img", width: 10, height: 10, layout_sizing_horizontal: "FILL" },
      { type: "frame", name: "row", width: 10, height: 10, auto_layout: { layout_mode: "HORIZONTAL" },
        children: [{ type: "rectangle", name: "dot", width: 4, height: 4 }] },
    ],
  });
  const card = nodes.get(res.result.id);
  assert.strictEqual(card.cornerRadius, 8);
  assert.strictEqual(card.layoutMode, "VERTICAL");
  assert.strictEqual(card.paddingLeft, 16);
  assert.strictEqual(res.result.children.length, 2);
  assert.strictEqual(card.children[0].layoutSizingHorizontal, "FILL");
  assert.strictEqual(card.children[1].children[0].name, "dot");
});

test("create_frame rejects an unknown child type", async () => {
  const { call } = load();
  const res = await call("create_frame", {
    x: 0, y: 0, width: 10, height: 10, children: [{ type: "component" }],
  });
  assert.match(res.error, /unknown child type/);
});

test("set_node_props sets props and explains a sizing failure", async () => {
  const { call, nodes } = load();
  const f = (await call("create_frame", { x: 0, y: 0, width: 10, height: 10 })).result;
  const ok = await call("set_node_props", { node_id: f.id, rotation: 45, visible: false, layout_sizing_vertical: "HUG" });
  assert.strictEqual(nodes.get(f.id).rotation, 45);
  assert.strictEqual(nodes.get(f.id).visible, false);
  assert.strictEqual(nodes.get(f.id).layoutSizingVertical, "HUG");
  assert.ok(ok.result);
  // a node type without the property → named error with a hint
  nodes.get(f.id).type = "SLICE";
  delete nodes.get(f.id).opacity;
  const bad = await call("set_node_props", { node_id: f.id, opacity: 0.5 });
  assert.match(bad.error, /SLICE/);
  assert.match(bad.error, /Use a frame/);
});

test("get_design_context css format normalizes layout, size and color", async () => {
  const { call, nodes } = load();
  const f = (await call("create_frame", {
    name: "card", x: 0, y: 0, width: 300, height: 100, fill_color: "#ff0000", corner_radius: 8,
    auto_layout: { layout_mode: "HORIZONTAL", item_spacing: 12, padding: 16, primary_axis_align: "SPACE_BETWEEN" },
    children: [{ type: "rectangle", name: "r", width: 10, height: 10, layout_sizing_horizontal: "FILL" }],
  })).result;
  nodes.get(f.id).fills = [{ type: "SOLID", color: { r: 1, g: 0, b: 0 }, visible: true }];
  nodes.get(f.id).primaryAxisAlignItems = "SPACE_BETWEEN";
  nodes.get(f.id).counterAxisAlignItems = "MIN";
  nodes.get(f.id).children[0].parent = nodes.get(f.id);
  const out = (await call("get_design_context", { node_id: f.id, format: "css" })).result;
  assert.strictEqual(out.css.display, "flex");
  assert.strictEqual(out.css.flexDirection, "row");
  assert.strictEqual(out.css.gap, 12);
  assert.strictEqual(out.css.padding, "16px");
  assert.strictEqual(out.css.justifyContent, "space-between");
  assert.strictEqual(out.css.background, "#ff0000");
  assert.strictEqual(out.css.borderRadius, "8px");
  assert.strictEqual(out.children[0].css.width, "fill");
  const bad = await call("get_design_context", { node_id: f.id, format: "xml" });
  assert.match(bad.error, /unknown format/);
});

// objects built inside the vm context have another Object prototype
const plain = (x) => JSON.parse(JSON.stringify(x));

test("an undo point is committed before each editing command, not before reads", async () => {
  const { call, calls, messages } = load();
  await call("get_metadata", {});
  assert.deepStrictEqual(calls, []);
  await call("create_frame", { x: 0, y: 0, width: 10, height: 10 });
  assert.deepStrictEqual(calls, ["commitUndo"]);
  assert.ok(messages.some((m) => m.canUndo === true));
  await call("undo", {});
  assert.deepStrictEqual(calls, ["commitUndo", "triggerUndo"]);
  assert.strictEqual(messages[messages.length - 2].canUndo, false);
  // the UI button posts {undo: true}
  const { figma, calls: c2 } = load();
  await figma.ui.onmessage({ undo: true });
  assert.deepStrictEqual(c2, ["triggerUndo"]);
});

test("pages: list, create, switch and rename", async () => {
  const { call, figma } = load();
  const created = (await call("create_page", { name: "Screens", switch_to: true })).result;
  assert.strictEqual(created.current, true);
  assert.strictEqual(figma.currentPage.name, "Screens");
  const list = (await call("list_pages", {})).result;
  assert.deepStrictEqual(list.map((p) => [p.name, p.current]), [["Page 1", false], ["Screens", true]]);
  await call("rename_page", { page_id: created.id, name: "Flows" });
  assert.strictEqual(figma.currentPage.name, "Flows");
  const f = (await call("create_frame", { x: 0, y: 0, width: 5, height: 5 })).result;
  const bad = await call("set_current_page", { page_id: f.id });
  assert.match(bad.error, /list_pages/);
});

test("set_reactions builds Figma reactions and rejects incomplete ones", async () => {
  const { call, nodes } = load();
  const a = (await call("create_frame", { x: 0, y: 0, width: 5, height: 5 })).result;
  const b = (await call("create_frame", { x: 0, y: 0, width: 5, height: 5 })).result;
  await call("set_reactions", {
    node_id: a.id,
    reactions: [{ destination_id: b.id, transition: { type: "PUSH", direction: "RIGHT" } }, { trigger: "AFTER_TIMEOUT", timeout_seconds: 2, action: "BACK" }],
  });
  const r = nodes.get(a.id).reactions;
  assert.strictEqual(r[0].trigger.type, "ON_CLICK");
  assert.strictEqual(r[0].actions[0].destinationId, b.id);
  assert.strictEqual(r[0].actions[0].transition.type, "PUSH");
  assert.strictEqual(r[0].actions[0].transition.direction, "RIGHT");
  assert.deepStrictEqual(plain(r[1].trigger), { type: "AFTER_TIMEOUT", timeout: 2 });
  assert.deepStrictEqual(plain(r[1].actions[0]), { type: "BACK" });
  const bad = await call("set_reactions", { node_id: a.id, reactions: [{ action: "NAVIGATE" }] });
  assert.match(bad.error, /destination_id/);
});

test("vectors: boolean needs two layers, svg import and flatten", async () => {
  const { call, nodes } = load();
  const a = (await call("create_rectangle", { x: 0, y: 0, width: 5, height: 5 })).result;
  const b = (await call("create_ellipse", { x: 0, y: 0, width: 5, height: 5 })).result;
  assert.match((await call("create_boolean", { node_ids: [a.id], operation: "UNION" })).error, /at least 2/);
  assert.match((await call("create_boolean", { node_ids: [a.id, b.id], operation: "MERGE" })).error, /UNION/);
  const u = (await call("create_boolean", { node_ids: [a.id, b.id], operation: "UNION", name: "combo" })).result;
  assert.strictEqual(nodes.get(u.id).name, "combo");
  const svg = (await call("create_vector_from_svg", { svg: "<svg></svg>", x: 3, name: "icon" })).result;
  assert.strictEqual(nodes.get(svg.id).x, 3);
  assert.match((await call("create_vector_from_svg", { svg: "nope" })).error, /could not read the SVG/);
  assert.strictEqual((await call("flatten_nodes", { node_ids: [a.id, b.id] })).result.type, "VECTOR");
});

test("components: variant set and properties", async () => {
  const { call, nodes } = load();
  const f1 = (await call("create_frame", { x: 0, y: 0, width: 5, height: 5 })).result;
  assert.match((await call("create_component_set", { component_ids: [f1.id] })).error, /create_component/);
  nodes.get(f1.id).type = "COMPONENT";
  const set = (await call("create_component_set", { component_ids: [f1.id], name: "Button" })).result;
  assert.strictEqual(set.variants.length, 1);
  const prop = (await call("add_component_property", { component_id: set.id, name: "Label", type: "TEXT" })).result;
  assert.strictEqual(prop.key, "Label#1:0");
  assert.strictEqual(nodes.get(set.id).props[0].def, "");
  assert.match((await call("add_component_property", { component_id: set.id, name: "Icon", type: "INSTANCE_SWAP" })).error, /default_value/);
  const layer = (await call("create_rectangle", { x: 0, y: 0, width: 5, height: 5 })).result;
  nodes.get(layer.id).componentPropertyReferences = {};
  await call("bind_component_property", { node_id: layer.id, field: "visible", property_key: prop.key });
  assert.deepStrictEqual(plain(nodes.get(layer.id).componentPropertyReferences), { visible: prop.key });
  nodes.get(layer.id).type = "INSTANCE";
  const inst = (await call("set_instance_properties", { instance_id: layer.id, properties: { Label: "Hi" } })).result;
  assert.deepStrictEqual(plain(inst.properties), { Label: "Hi" });
});

test("import_tokens creates collections, modes, variables and aliases, and updates on re-run", async () => {
  const { call, variables } = load();
  const tokens = {
    collections: [{
      name: "colors", modes: ["light", "dark"],
      variables: [
        { name: "color/gray", type: "COLOR", values: { light: "#000000", dark: "#ffffff80" } },
        { name: "color/text", type: "COLOR", values: { light: "{color/gray}", dark: "#ffffff" } },
        { name: "space/4", type: "FLOAT", values: { light: 16, dark: 16 } },
      ],
    }],
  };
  const first = (await call("import_tokens", tokens)).result;
  assert.deepStrictEqual([first.collections, first.variables, first.updated], [1, 3, 0]);
  const col = variables.cols[0];
  assert.deepStrictEqual(col.modes.map((m) => m.name), ["light", "dark"]);
  const [gray, text] = variables.vars;
  assert.ok(Math.abs(gray.values.m1.a - 128 / 255) < 1e-9);
  assert.deepStrictEqual(plain(text.values.m0), { type: "VARIABLE_ALIAS", id: gray.id });
  tokens.collections[0].variables[2].values.light = 20;
  const again = (await call("import_tokens", tokens)).result;
  assert.deepStrictEqual([again.collections, again.variables, again.updated], [0, 0, 3]);
  assert.strictEqual(variables.vars[2].values.m0, 20);
  const bad = await call("import_tokens", { collections: [{ name: "c", modes: ["a"], variables: [{ name: "x", type: "COLOR", values: { a: "red" } }] }] });
  assert.match(bad.error, /not a hex color/);
});

test("wait_for_selection returns at once, waits for a change, and times out", async () => {
  const { call, figma, emit } = load();
  const f = (await call("create_frame", { name: "pick", x: 0, y: 0, width: 5, height: 5 })).result;
  const pending = call("wait_for_selection", { timeout_seconds: 5 });
  await new Promise((r) => setTimeout(r, 5));
  figma.currentPage.selection = [{ id: f.id, name: "pick", type: "FRAME", parent: figma.currentPage }];
  emit("selectionchange");
  const got = (await pending).result;
  assert.strictEqual(got.timed_out, false);
  assert.strictEqual(got.selection[0].name, "pick");
  // already selected → immediate
  assert.strictEqual((await call("wait_for_selection", {})).result.timed_out, false);
  // nothing selected → times out (1s minimum)
  figma.currentPage.selection = [];
  const t = (await call("wait_for_selection", { timeout_seconds: 1 })).result;
  assert.strictEqual(t.timed_out, true);
});

test("FigJam tools refuse to run in a Figma design file and work in FigJam", async () => {
  const design = load();
  assert.match((await design.call("create_sticky", { text: "x" })).error, /FigJam/);
  const jam = load({ editorType: "figjam" });
  const st = (await jam.call("create_sticky", { text: "idea", x: 4, color: "#ffcc00" })).result;
  assert.strictEqual(jam.nodes.get(st.id).text.characters, "idea");
  const st2 = (await jam.call("create_sticky", { text: "next" })).result;
  const c = (await jam.call("create_connector", { from_id: st.id, to_id: st2.id, label: "then", line_type: "ELBOWED" })).result;
  const conn = jam.nodes.get(c.id);
  assert.strictEqual(conn.connectorStart.endpointNodeId, st.id);
  assert.strictEqual(conn.connectorEnd.magnet, "AUTO");
  assert.strictEqual(conn.text.characters, "then");
  assert.match((await jam.call("create_connector", { from_id: "9:9", to_id: st.id })).error, /not found/);
  const sec = (await design.call("create_section", { name: "Flow", width: 100, height: 50 })).result;
  assert.strictEqual(design.nodes.get(sec.id).width, 100);
});

test("notes: set, read back, list and remove", async () => {
  const { call, nodes } = load();
  const f = (await call("create_frame", { x: 0, y: 0, width: 5, height: 5 })).result;
  nodes.get(f.id).annotations = [{ labelMarkdown: "human note" }];
  const set = (await call("set_node_note", { node_id: f.id, note: "please review" })).result;
  assert.strictEqual(set.annotated, true);
  assert.deepStrictEqual(nodes.get(f.id).annotations.map((a) => a.labelMarkdown), ["human note", "🤖 please review"]);
  const one = (await call("get_node_notes", { node_id: f.id })).result;
  assert.strictEqual(one.note, "please review");
  const list = (await call("get_node_notes", {})).result;
  assert.deepStrictEqual(list.nodes.map((n) => n.note), ["please review"]);
  await call("set_node_note", { node_id: f.id, note: "" });
  assert.deepStrictEqual(nodes.get(f.id).annotations.map((a) => a.labelMarkdown), ["human note"]);
  const hidden = (await call("set_node_note", { node_id: f.id, note: "quiet", annotate: false })).result;
  assert.strictEqual(hidden.annotated, undefined);
  assert.strictEqual(nodes.get(f.id).annotations.length, 1);
});

test("create_* without x/y (as Go sends x: 0) defaults to 0", async () => {
  const { call } = load();
  for (const tool of ["create_frame", "create_rectangle", "create_ellipse", "create_line"]) {
    const res = await call(tool, { width: 10, height: 10 });
    assert.ok(!res.error, tool + ": " + res.error);
    assert.strictEqual(res.result.x, 0);
  }
  const t = await call("create_text", { text: "hi" });
  assert.ok(!t.error, t.error);
});

test("get_screenshot reports the scale it actually used", async () => {
  const { call } = load();
  const f = (await call("create_frame", { width: 4000, height: 100 })).result;
  assert.strictEqual((await call("get_screenshot", { node_id: f.id, scale: 1 })).result.scale, 0.5);
});

test("set_selection does not add an undo point", async () => {
  const { call, calls } = load();
  const f = (await call("create_frame", { width: 10, height: 10 })).result;
  calls.length = 0;
  await call("set_selection", { node_ids: [f.id] });
  assert.deepStrictEqual(calls, []);
});

test("the selection panel skips SVG export for sections and very large nodes", async () => {
  const { call, nodes, figma, messages, emit } = load();
  const sec = (await call("create_section", { name: "s" })).result;
  const big = (await call("create_rectangle", { width: 3000, height: 3000 })).result;
  const icon = (await call("create_rectangle", { width: 24, height: 24 })).result;
  for (const id of [sec.id, big.id, icon.id]) nodes.get(id).exported = undefined;
  figma.currentPage.selection = [sec.id, big.id, icon.id].map((id) => nodes.get(id));
  emit("selectionchange");
  await new Promise((r) => setTimeout(r, 0));
  const items = messages.filter((m) => m.selection).pop().selection;
  assert.match(items[0].svgError, /too large/);
  assert.match(items[1].svgError, /too large/);
  assert.ok(items[2].svg !== undefined && !items[2].svgError);
  assert.strictEqual(nodes.get(big.id).exported, undefined); // never exported
});

test("get_design_context css lists the styled runs of a mixed text layer", async () => {
  const { call, nodes, figma } = load();
  const t = (await call("create_text", { text: "Build faster" })).result;
  const n = nodes.get(t.id);
  n.fontName = figma.mixed;
  Object.assign(n, { lineHeight: { unit: "AUTO" }, letterSpacing: { unit: "PIXELS", value: 0 } });
  n.getStyledTextSegments = () => [
    { characters: "Build ", fontName: { family: "Inter", style: "Regular" }, fontSize: 32, fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }], textDecoration: "NONE" },
    { characters: "faster", fontName: { family: "Inter", style: "Bold Italic" }, fontSize: 32, fills: [{ type: "SOLID", color: { r: 1, g: 0, b: 0 } }], textDecoration: "UNDERLINE" },
  ];
  const out = (await call("get_design_context", { node_id: t.id, format: "css" })).result;
  assert.strictEqual(out.css.fontFamily, "mixed");
  assert.deepStrictEqual(plain(out.segments), [
    { text: "Build ", css: { fontSize: 32, color: "#000000", fontFamily: "Inter", fontWeight: 400 } },
    { text: "faster", css: { fontSize: 32, color: "#ff0000", fontFamily: "Inter", fontWeight: 700, fontStyle: "italic", textDecoration: "underline" } },
  ]);
});

test("find_nodes and get_node_notes search every page with all_pages", async () => {
  const { call } = load();
  await call("create_frame", { name: "Primary button", width: 10, height: 10 });
  const p2 = (await call("create_page", { name: "Second", switch_to: true })).result;
  const other = (await call("create_frame", { name: "Primary button", width: 10, height: 10 })).result;
  await call("set_node_note", { node_id: other.id, note: "check", annotate: false });
  await call("set_current_page", { page_id: (await call("list_pages", {})).result[0].id });
  assert.strictEqual((await call("find_nodes", { name: "primary" })).result.total, 1);
  const all = (await call("find_nodes", { name: "primary", all_pages: true })).result;
  assert.strictEqual(all.total, 2);
  assert.strictEqual(all.nodes[1].page, "Second");
  assert.strictEqual(all.nodes[1].pageId, p2.id);
  assert.strictEqual((await call("get_node_notes", {})).result.total, 0);
  assert.strictEqual((await call("get_node_notes", { all_pages: true })).result.nodes[0].page, "Second");
});

test("import_tokens rejects a bad file before writing anything", async () => {
  const { call, variables } = load();
  for (const [bad, msg] of [
    [{ name: "x", type: "FLOAT", values: { light: "big" } }, /not a number/],
    [{ name: "x", type: "COLOR", values: { dusk: "#000000" } }, /unknown mode "dusk"/],
    [{ name: "x", type: "COLOR", values: { light: "{nowhere}" } }, /not in the file or the tokens/],
  ]) {
    const res = await call("import_tokens", { collections: [{ name: "c", modes: ["light"], variables: [{ name: "ok", type: "COLOR", values: { light: "#000000" } }, bad] }] });
    assert.match(res.error, msg);
    assert.strictEqual(variables.cols.length, 0);
    assert.strictEqual(variables.vars.length, 0);
  }
});

test("auto-layout wrap, row gap and min/max size are set and read back as css", async () => {
  const { call, nodes } = load();
  const f = (await call("create_frame", {
    width: 300, height: 100,
    auto_layout: { layout_mode: "HORIZONTAL", item_spacing: 8, layout_wrap: "WRAP", counter_axis_spacing: 12 },
  })).result;
  const n = nodes.get(f.id);
  assert.strictEqual(n.layoutWrap, "WRAP");
  assert.strictEqual(n.counterAxisSpacing, 12);
  await call("set_node_props", { node_id: f.id, min_width: 120, max_width: 640 });
  assert.deepStrictEqual([n.minWidth, n.maxWidth], [120, 640]);
  n.primaryAxisAlignItems = "MIN";
  n.counterAxisAlignItems = "MIN";
  const css = (await call("get_design_context", { node_id: f.id, format: "css" })).result.css;
  assert.deepStrictEqual([css.flexWrap, css.gap, css.rowGap, css.minWidth, css.maxWidth], ["wrap", 8, 12, 120, 640]);
  const v = (await call("create_frame", { width: 10, height: 10, auto_layout: { layout_mode: "VERTICAL" } })).result;
  const bad = await call("set_auto_layout", { node_id: v.id, layout_mode: "VERTICAL", layout_wrap: "WRAP" });
  assert.match(bad.error, /HORIZONTAL/);
});
