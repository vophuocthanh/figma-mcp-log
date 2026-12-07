// Tests for the original tools (shapes, text, fills, styles, variables, export…)
// against the fake Figma API in fake.js. Run: make test
const test = require("node:test");
const assert = require("node:assert");
const { load } = require("./fake");

// objects built inside the vm context have another Object prototype
const plain = (x) => JSON.parse(JSON.stringify(x));
const frame = async (call, extra = {}) =>
  (await call("create_frame", { x: 0, y: 0, width: 100, height: 100, ...extra })).result;

test("unknown commands and missing nodes give actionable errors", async () => {
  const { call } = load();
  assert.match((await call("nope", {})).error, /unknown command: nope/);
  const r = await call("set_fills", { node_id: "9:9", color: "#ff0000" });
  assert.match(r.error, /node not found: 9:9/);
  assert.match(r.error, /get_selection or find_nodes/);
});

test("get_selection returns a share link built from the file key", async () => {
  const { call, figma, nodes } = load();
  const f = await frame(call, { name: "Hero" });
  figma.currentPage.selection = [nodes.get(f.id)];
  const sel = (await call("get_selection", {})).result;
  assert.strictEqual(sel[0].name, "Hero");
  assert.strictEqual(sel[0].link, "https://www.figma.com/design/KEY/Test?node-id=" + f.id.replace(":", "-"));
});

test("create_text applies font, color, wrapping; set_characters edits it; a missing font is explained", async () => {
  const { call, nodes, figma } = load();
  const t = (await call("create_text", {
    text: "Hello", x: 1, y: 2, font_size: 20, font_family: "Roboto", font_style: "Bold", fill_color: "#112233",
    max_width: 120, line_height: 28, letter_spacing: 1, text_align: "CENTER", name: "title",
  })).result;
  const n = nodes.get(t.id);
  assert.deepStrictEqual(plain(n.fontName), { family: "Roboto", style: "Bold" });
  assert.strictEqual(n.fontSize, 20);
  assert.strictEqual(n.textAutoResize, "HEIGHT");
  assert.strictEqual(n.width, 120);
  assert.strictEqual(n.textAlignHorizontal, "CENTER");
  assert.deepStrictEqual(plain(n.lineHeight), { value: 28, unit: "PIXELS" });
  assert.ok(Math.abs(n.fills[0].color.r - 0x11 / 255) < 1e-9);
  assert.strictEqual(t.text, "Hello");
  assert.strictEqual((await call("set_characters", { node_id: t.id, text: "Bye" })).result.text, "Bye");
  const f = await frame(call);
  assert.match((await call("set_characters", { node_id: f.id, text: "x" })).error, /not a TEXT node.*find_nodes/);
  figma.loadFontAsync = async (font) => { if (font.family === "Nope") throw new Error("missing"); };
  assert.match((await call("create_text", { text: "x", x: 0, y: 0, font_family: "Nope" })).error, /"Nope Regular" is not available.*list_available_fonts/);
});

test("set_fills: solid, gradient, opacity and bad input", async () => {
  const { call, nodes } = load();
  const f = await frame(call);
  await call("set_fills", { node_id: f.id, color: "#ff0000", opacity: 0.5 });
  assert.deepStrictEqual(plain(nodes.get(f.id).fills), [{ type: "SOLID", color: { r: 1, g: 0, b: 0 }, opacity: 0.5 }]);
  await call("set_fills", {
    node_id: f.id,
    gradient: { type: "RADIAL", stops: [{ position: 0, color: "#ff0000" }, { position: 1, color: "#0000ff", opacity: 0.5 }] },
  });
  const g = nodes.get(f.id).fills[0];
  assert.strictEqual(g.type, "GRADIENT_RADIAL");
  assert.strictEqual(g.gradientStops[1].color.a, 0.5);
  assert.match((await call("set_fills", { node_id: f.id, gradient: { stops: [{ position: 0, color: "#fff000" }] } })).error, /at least 2 stops/);
  assert.match((await call("set_fills", { node_id: f.id, color: "red" })).error, /invalid hex color/);
  assert.match((await call("set_fills", { node_id: f.id })).error, /needs color or gradient/);
});

test("strokes, effects, corner radius and auto-layout", async () => {
  const { call, nodes } = load();
  const f = await frame(call);
  await call("set_strokes", { node_id: f.id, color: "#000000", weight: 2, align: "OUTSIDE", opacity: 0.4 });
  assert.strictEqual(nodes.get(f.id).strokeWeight, 2);
  assert.strictEqual(nodes.get(f.id).strokeAlign, "OUTSIDE");
  await call("set_strokes", { node_id: f.id }); // no color removes strokes
  assert.deepStrictEqual(plain(nodes.get(f.id).strokes), []);

  await call("set_effects", {
    node_id: f.id,
    effects: [{ type: "DROP_SHADOW", offset_y: 4, radius: 8, color: "#000000", color_opacity: 0.1 }, { type: "LAYER_BLUR", radius: 3 }],
  });
  const fx = nodes.get(f.id).effects;
  assert.strictEqual(fx[0].offset.y, 4);
  assert.strictEqual(fx[0].color.a, 0.1);
  assert.strictEqual(fx[1].type, "LAYER_BLUR");
  assert.match((await call("set_effects", { node_id: f.id, effects: [{ type: "GLOW" }] })).error, /unsupported effect type: GLOW/);

  await call("set_corner_radius", { node_id: f.id, radius: 12 });
  assert.strictEqual(nodes.get(f.id).cornerRadius, 12);
  assert.match((await call("set_corner_radius", { node_id: f.id, top_left: 4 })).error, /per-corner radius.*uniform/);

  await call("set_auto_layout", {
    node_id: f.id, layout_mode: "HORIZONTAL", item_spacing: 8, padding: 10, padding_left: 20,
    primary_axis_align: "CENTER", counter_axis_align: "MAX", primary_axis_sizing: "AUTO",
  });
  const n = nodes.get(f.id);
  assert.deepStrictEqual([n.layoutMode, n.itemSpacing, n.paddingTop, n.paddingLeft, n.primaryAxisAlignItems, n.counterAxisAlignItems, n.primaryAxisSizingMode],
    ["HORIZONTAL", 8, 10, 20, "CENTER", "MAX", "AUTO"]);
  delete n.layoutMode;
  assert.match((await call("set_auto_layout", { node_id: f.id, layout_mode: "VERTICAL" })).error, /does not support auto-layout.*Use a FRAME/);
});

test("move, resize and remove report what they touched", async () => {
  const { call, nodes } = load();
  const a = await frame(call, { name: "a" });
  const b = await frame(call, { name: "b" });
  const moved = (await call("move_nodes", { items: [{ node_id: a.id, x: 5, y: 6 }, { node_id: b.id, x: 7, y: 8 }] })).result;
  assert.deepStrictEqual(moved.map((m) => [m.x, m.y]), [[5, 6], [7, 8]]);
  await call("resize_nodes", { items: [{ node_id: a.id, width: 30, height: 40 }] });
  assert.deepStrictEqual([nodes.get(a.id).width, nodes.get(a.id).height], [30, 40]);
  const gone = (await call("remove_nodes", { node_ids: [a.id] })).result;
  assert.strictEqual(gone.deleted[0].name, "a");
  assert.match((await call("move_nodes", { items: [{ node_id: a.id, x: 0, y: 0 }] })).error, /node not found/);
  delete nodes.get(b.id).x;
  assert.match((await call("move_nodes", { items: [{ node_id: b.id, x: 0, y: 0 }] })).error, /cannot be moved/);
});

test("find_nodes filters by name, text and type and truncates", async () => {
  const { call } = load();
  await frame(call, { name: "Header" });
  await frame(call, { name: "header-2" });
  await call("create_text", { text: "Hello world", x: 0, y: 0, name: "label" });
  assert.strictEqual((await call("find_nodes", { name: "head" })).result.total, 2);
  assert.strictEqual((await call("find_nodes", { text: "HELLO" })).result.nodes[0].name, "label");
  assert.strictEqual((await call("find_nodes", { types: ["TEXT"] })).result.total, 1);
  const cut = (await call("find_nodes", { name: "head", max_results: 1 })).result;
  assert.deepStrictEqual([cut.total, cut.truncated, cut.nodes.length], [2, true, 1]);
  const f = await frame(call);
  assert.match((await call("find_nodes", { node_id: "9:9" })).error, /node not found/);
  assert.ok(f.id);
});

test("group, ungroup, append_children and clone_node", async () => {
  const { call, nodes } = load();
  const a = await frame(call, { name: "a" });
  const b = await frame(call, { name: "b" });
  const g = (await call("group_nodes", { node_ids: [a.id, b.id], name: "G" })).result;
  assert.strictEqual(nodes.get(g.id).children.length, 2);
  assert.strictEqual((await call("ungroup_nodes", { node_ids: [g.id] })).result.released.length, 2);
  const rect = (await call("create_rectangle", { x: 0, y: 0, width: 5, height: 5 })).result;
  assert.match((await call("ungroup_nodes", { node_ids: [rect.id] })).error, /not a GROUP or FRAME/);

  const parent = await frame(call, { name: "parent" });
  await call("append_children", { parent_id: parent.id, node_ids: [a.id, b.id], index: 0 });
  assert.deepStrictEqual(nodes.get(parent.id).children.map((c) => c.name), ["a", "b"]);
  assert.match((await call("append_children", { parent_id: rect.id, node_ids: [a.id] })).error, /cannot have children/);

  const copy = (await call("clone_node", { node_id: a.id, x: 9, y: 9, name: "a copy" })).result;
  assert.deepStrictEqual([copy.name, copy.x, copy.y], ["a copy", 9, 9]);
});

test("list_available_fonts groups styles and filters", async () => {
  const { call } = load();
  const all = (await call("list_available_fonts", {})).result;
  assert.deepStrictEqual(all.families.map((f) => f.family), ["Inter", "Roboto"]);
  assert.deepStrictEqual(all.families[0].styles, ["Regular", "Bold"]);
  const one = (await call("list_available_fonts", { family: "rob", max_families: 5 })).result;
  assert.deepStrictEqual(one.families.map((f) => f.family), ["Roboto"]);
  assert.strictEqual((await call("list_available_fonts", { max_families: 1 })).result.truncated, true);
});

test("components: create, instantiate, swap and detach", async () => {
  const { call, nodes } = load();
  const f = await frame(call, { name: "Button" });
  const rect = (await call("create_rectangle", { x: 0, y: 0, width: 5, height: 5 })).result;
  assert.match((await call("create_component", { node_id: rect.id })).error, /not a FRAME.*create_frame/);
  assert.strictEqual((await call("create_component", { node_id: f.id })).result.type, "COMPONENT");
  const f2 = await frame(call, { name: "Other" });
  await call("create_component", { node_id: f2.id });
  const inst = (await call("create_instance", { component_id: f.id, x: 5, y: 6 })).result;
  assert.deepStrictEqual([inst.type, inst.x, inst.y], ["INSTANCE", 5, 6]);
  assert.match((await call("create_instance", { component_id: rect.id })).error, /not a COMPONENT.*get_local_components/);
  await call("swap_component", { instance_id: inst.id, component_id: f2.id });
  assert.strictEqual(nodes.get(inst.id).main.id, f2.id);
  assert.match((await call("swap_component", { instance_id: f.id, component_id: f2.id })).error, /not an INSTANCE/);
  assert.strictEqual((await call("detach_instance", { instance_id: inst.id })).result.type, "FRAME");
  const list = (await call("get_local_components", {})).result;
  assert.deepStrictEqual(list.map((c) => c.name).sort(), ["Button", "Other"]);
});

test("styles: create, list and apply", async () => {
  const { call, nodes } = load();
  const paint = (await call("create_paint_style", { name: "color/primary", color: "#ff0000", opacity: 0.5 })).result;
  const text = (await call("create_text_style", { name: "text/h1", font_family: "Roboto", font_style: "Bold", font_size: 32 })).result;
  const fx = (await call("create_effect_style", { name: "effect/card", effects: [{ type: "DROP_SHADOW", radius: 4 }] })).result;
  const list = (await call("get_local_styles", {})).result;
  assert.deepStrictEqual([list.paint.length, list.text.length, list.effect.length, list.grid.length], [1, 1, 1, 0]);

  const f = await frame(call);
  await call("apply_style", { node_id: f.id, style_id: paint.id });
  await call("apply_style", { node_id: f.id, style_id: paint.id, target: "stroke" });
  await call("apply_style", { node_id: f.id, style_id: fx.id });
  assert.deepStrictEqual([nodes.get(f.id).fillStyleId, nodes.get(f.id).strokeStyleId, nodes.get(f.id).effectStyleId], [paint.id, paint.id, fx.id]);
  assert.match((await call("apply_style", { node_id: f.id, style_id: text.id })).error, /not a TEXT node/);
  const t = (await call("create_text", { text: "x", x: 0, y: 0 })).result;
  await call("apply_style", { node_id: t.id, style_id: text.id });
  assert.strictEqual(nodes.get(t.id).textStyleId, text.id);
  assert.match((await call("apply_style", { node_id: f.id, style_id: "S:99" })).error, /style not found.*get_local_styles/);
});

test("variables: collections, modes, values and bindings", async () => {
  const { call, nodes, variables } = load();
  const col = (await call("create_variable_collection", { name: "colors", mode_name: "light" })).result;
  assert.strictEqual(col.modes[0].name, "light");
  const dark = (await call("add_variable_mode", { collection_id: col.id, name: "dark" })).result;
  assert.strictEqual(dark.name, "dark");
  const v = (await call("create_variable", { name: "color/x", collection_id: col.id, type: "COLOR", value: "#ff0000" })).result;
  assert.deepStrictEqual(plain(variables.vars[0].values[col.defaultModeId]), { r: 1, g: 0, b: 0, a: 1 });
  await call("set_variable_value", { variable_id: v.id, value: "#00ff00", mode_id: dark.modeId });
  assert.strictEqual(variables.vars[0].values[dark.modeId].g, 1);
  const defs = (await call("get_variable_defs", {})).result;
  assert.deepStrictEqual([defs.collections.length, defs.variables.length, defs.collections[0].modes.length], [1, 1, 2]);

  const f = await frame(call);
  await call("set_bound_variable", { node_id: f.id, field: "fills", variable_id: v.id });
  assert.strictEqual(nodes.get(f.id).fills[0].boundVariables.color.id, v.id);
  await call("set_bound_variable", { node_id: f.id, field: "opacity", variable_id: v.id });
  assert.strictEqual(nodes.get(f.id).bound.opacity, v.id);
  assert.match((await call("set_bound_variable", { node_id: f.id, field: "fills", variable_id: "V99" })).error, /variable not found.*get_variable_defs/);
  assert.match((await call("create_variable", { name: "y", collection_id: "C99", type: "FLOAT" })).error, /collection not found/);
});

test("download_assets exports each item and reports failures in place", async () => {
  const { call, nodes } = load();
  const f = await frame(call, { name: "icon" });
  const out = (await call("download_assets", {
    items: [
      { node_id: f.id, format: "SVG" },
      { node_id: f.id, format: "PNG", scale: 10 },
      { node_id: "9:9" },
      { node_id: f.id, format: "GIF" },
    ],
  })).result;
  assert.deepStrictEqual([out[0].format, out[0].data, out[0].name], ["SVG", "AQID", "icon"]);
  assert.strictEqual(out[1].format, "PNG");
  assert.match(out[2].error, /node not found/);
  assert.match(out[3].error, /unsupported format: GIF/);
  assert.strictEqual(nodes.get(f.id).exported.constraint.value, 4); // 10x is clamped to 4x
});

test("get_screenshot caps the output size and picks the target", async () => {
  const { call, nodes, figma } = load();
  const f = await frame(call, { width: 4000, height: 100 });
  const shot = (await call("get_screenshot", { node_id: f.id })).result;
  assert.strictEqual(shot.width, 2000);
  assert.strictEqual(nodes.get(f.id).exported.constraint.value, 0.5);
  const small = await frame(call, { width: 100, height: 100 });
  figma.currentPage.selection = [nodes.get(small.id)];
  const sel = (await call("get_screenshot", { scale: 2 })).result;
  assert.strictEqual(sel.width, 200); // one selected node is the target
});

test("import_image creates a rectangle sized to the image or fills an existing node", async () => {
  const { call, nodes } = load();
  const made = (await call("import_image", { data: "AQID", x: 1, y: 2, name: "photo" })).result;
  assert.deepStrictEqual([made.width, made.height, made.name], [40, 20, "photo"]);
  assert.strictEqual(nodes.get(made.id).fills[0].type, "IMAGE");
  const f = await frame(call);
  await call("import_image", { data: "AQID", node_id: f.id, scale_mode: "FIT" });
  assert.strictEqual(nodes.get(f.id).fills[0].scaleMode, "FIT");
  delete nodes.get(f.id).fills;
  assert.match((await call("import_image", { data: "AQID", node_id: f.id })).error, /has no fills.*omit node_id/);
});

test("set_selection selects and echoes the nodes", async () => {
  const { call, figma } = load();
  const a = await frame(call, { name: "a" });
  const out = (await call("set_selection", { node_ids: [a.id] })).result;
  assert.strictEqual(out[0].name, "a");
  assert.strictEqual(figma.currentPage.selection[0].id, a.id);
});
