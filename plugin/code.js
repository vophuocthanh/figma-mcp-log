// Figma MCP Log — plugin main thread.
// Receives {id, command, params} from the Go bridge (relayed through ui.html),
// executes it against the Figma Plugin API, and replies {id, result|error}.

figma.showUI(__html__, { width: 420, height: 202 })

// Tell the UI which file this plugin window runs in; the UI forwards it to
// the bridge on every (re)connect so calls can be routed per file when
// several files run the plugin at once. figma.fileKey is undefined for
// non-published dev plugins, so the file name is the primary identifier.
figma.ui.postMessage({
  register: { key: figma.fileKey || undefined, name: figma.root.name },
})

// ---------- helpers ----------

function hexToRGB(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) throw new Error('invalid hex color: ' + hex + ' (expected #RRGGBB)')
  const v = parseInt(m[1], 16)
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255 }
}

async function node(id) {
  const n = await figma.getNodeByIdAsync(id)
  if (!n) {
    throw new Error(
      'node not found: ' +
        id +
        '. It may have been deleted; ids look like 12:34 — get a current one from get_selection or find_nodes.',
    )
  }
  return n
}

// Error for "this node can't do that", naming the node and what to do instead.
function cant(n, what, hint) {
  return new Error(
    'node "' + n.name + '" (' + n.id + ', ' + n.type + ') ' + what + (hint ? '. ' + hint : ''),
  )
}

// Mixed values (figma.mixed) are Symbols, which postMessage cannot clone.
function val(x) {
  return x === figma.mixed ? 'mixed' : x
}

function summarize(n) {
  const s = { id: n.id, name: n.name, type: n.type }
  if (n.parent) s.parentId = n.parent.id
  if ('x' in n) {
    s.x = n.x
    s.y = n.y
  }
  if ('width' in n) {
    s.width = n.width
    s.height = n.height
  }
  if (n.type === 'TEXT') s.text = n.characters
  return s
}

// The file key needed to build share links. figma.fileKey is part of the
// private plugin API, which the manifest opts into with enablePrivatePluginApi
// — that also covers local plugins run from a manifest, so this is normally
// filled in automatically. The pasted-URL fallback below stays for the cases
// it isn't (e.g. a build of this plugin published publicly).
const FILE_KEY_DATA = 'figma-mcp-file-key'
// Second home for the key: setPluginData throws in view-only files and in
// files the user can't edit, so mirror it into clientStorage (per user, keyed
// by file name) and read it back on start.
const FILE_KEY_STORE = 'figma-mcp-file-key:' + figma.root.name
let fileKey = figma.fileKey || ''
try {
  if (!fileKey) fileKey = figma.root.getPluginData(FILE_KEY_DATA) || ''
} catch (e) {}
if (!fileKey) {
  figma.clientStorage
    .getAsync(FILE_KEY_STORE)
    .then((k) => {
      if (!fileKey && typeof k === 'string' && k) {
        fileKey = k
        postSelection()
      }
    })
    .catch(() => {})
}

function setFileKey(key) {
  fileKey = key || ''
  try {
    figma.root.setPluginData(FILE_KEY_DATA, fileKey)
  } catch (e) {}
  try {
    figma.clientStorage.setAsync(FILE_KEY_STORE, fileKey).catch(() => {})
  } catch (e) {}
}

// nodeLink builds a shareable figma.com URL that jumps straight to a node (the
// same link as Figma's "Copy link to selection"). Returns null when no file
// key is known yet, so callers simply omit the link.
function nodeLink(id) {
  if (!fileKey) return null
  return (
    'https://www.figma.com/design/' +
    fileKey +
    '/' +
    encodeURIComponent(figma.root.name) +
    '?node-id=' +
    id.replace(/:/g, '-')
  )
}

function serialize(n, depth) {
  const s = summarize(n)
  if ('visible' in n) s.visible = n.visible
  if ('opacity' in n) s.opacity = n.opacity
  if ('fills' in n && Array.isArray(n.fills)) s.fills = n.fills
  if ('strokes' in n && n.strokes.length) {
    s.strokes = n.strokes
    s.strokeWeight = val(n.strokeWeight)
  }
  if ('effects' in n && n.effects.length) s.effects = n.effects
  if ('reactions' in n && n.reactions.length) s.reactions = n.reactions
  if ('cornerRadius' in n && n.cornerRadius !== 0) s.cornerRadius = val(n.cornerRadius)
  if (n.type === 'TEXT') {
    s.fontSize = val(n.fontSize)
    s.fontName = val(n.fontName)
  }
  if ('layoutMode' in n && n.layoutMode !== 'NONE') {
    s.layoutMode = n.layoutMode
    s.itemSpacing = n.itemSpacing
    s.padding = {
      top: n.paddingTop,
      right: n.paddingRight,
      bottom: n.paddingBottom,
      left: n.paddingLeft,
    }
    s.primaryAxisAlignItems = n.primaryAxisAlignItems
    s.counterAxisAlignItems = n.counterAxisAlignItems
  }
  if ('children' in n) {
    s.childCount = n.children.length
    if (depth > 0) s.children = n.children.map((c) => serialize(c, depth - 1))
  }
  return s
}

function selectionList() {
  return figma.currentPage.selection.map((n) => {
    const s = summarize(n)
    const link = nodeLink(n.id)
    if (link) s.link = link
    return s
  })
}

async function parentOf(params) {
  if (params.parent_id) {
    const p = await node(params.parent_id)
    if (!('appendChild' in p))
      throw cant(p, 'cannot have children', 'Use a FRAME, GROUP, COMPONENT or SECTION as parent_id')
    return p
  }
  return figma.currentPage
}

// Builds a GradientPaint; the transform rotates the gradient around the
// node's center by `angle` degrees (0 = left-to-right).
function buildGradient(g) {
  const stops = (g.stops || []).map((s) => {
    const c = hexToRGB(s.color)
    return {
      position: s.position,
      color: {
        r: c.r,
        g: c.g,
        b: c.b,
        a: s.opacity === undefined || s.opacity === null ? 1 : s.opacity,
      },
    }
  })
  if (stops.length < 2) throw new Error('gradient needs at least 2 stops')
  const rad = ((g.angle || 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return {
    type: (g.type || 'LINEAR').toUpperCase() === 'RADIAL' ? 'GRADIENT_RADIAL' : 'GRADIENT_LINEAR',
    gradientTransform: [
      [cos, sin, 0.5 - 0.5 * cos - 0.5 * sin],
      [-sin, cos, 0.5 + 0.5 * sin - 0.5 * cos],
    ],
    gradientStops: stops,
  }
}

// COLOR variables take {r,g,b,a}; accept hex strings for convenience.
function variableValue(v, value) {
  if (v.resolvedType === 'COLOR' && typeof value === 'string') {
    const c = hexToRGB(value)
    return { r: c.r, g: c.g, b: c.b, a: 1 }
  }
  return value
}

function buildEffects(list) {
  return (list || []).map((e) => {
    const type = e.type
    if (type === 'LAYER_BLUR' || type === 'BACKGROUND_BLUR') {
      return { type, radius: e.radius || 0, visible: true }
    }
    if (type !== 'DROP_SHADOW' && type !== 'INNER_SHADOW') {
      throw new Error('unsupported effect type: ' + type)
    }
    const color = hexToRGB(e.color || '#000000')
    color.a = e.color_opacity === undefined ? 0.25 : e.color_opacity
    return {
      type,
      color,
      offset: { x: e.offset_x || 0, y: e.offset_y || 0 },
      radius: e.radius || 0,
      spread: e.spread || 0,
      visible: true,
      blendMode: 'NORMAL',
    }
  })
}

function applyShapeParams(n, params) {
  n.x = params.x || 0
  n.y = params.y || 0
  if (params.width > 0 && params.height > 0) n.resize(params.width, params.height)
  if (params.name) n.name = params.name
  if (params.fill_color) n.fills = [{ type: 'SOLID', color: hexToRGB(params.fill_color) }]
}

// Properties shared by every create_* tool. Runs after the node is appended:
// layout sizing only exists inside an auto-layout parent, and children need
// the parent's auto-layout to be set first so FILL/HUG resolve correctly.
async function applyExtras(n, params) {
  if (params.corner_radius !== undefined && params.corner_radius !== null) {
    await handlers.set_corner_radius({ node_id: n.id, radius: params.corner_radius })
  }
  if (params.stroke) await handlers.set_strokes({ node_id: n.id, ...params.stroke })
  if (params.auto_layout) await handlers.set_auto_layout({ node_id: n.id, ...params.auto_layout })
  await applyLayoutSizing(n, params)
  const kids = []
  for (const child of params.children || []) {
    if (CHILD_TYPES.indexOf(child.type) === -1) {
      throw new Error(
        'unknown child type "' +
          child.type +
          '" under "' +
          n.name +
          '"; use frame, rectangle, ellipse, line or text',
      )
    }
    kids.push(await handlers['create_' + child.type]({ ...child, parent_id: n.id }))
  }
  return kids
}

const CHILD_TYPES = ['frame', 'rectangle', 'ellipse', 'line', 'text']

// Result of a create_* call: the node summary, plus the summaries (with ids)
// of any children created with it so a follow-up call can target them.
function withKids(n, kids) {
  const s = summarize(n)
  if (kids.length) s.children = kids
  return s
}

async function applyLayoutSizing(n, params) {
  if (params.layout_sizing_horizontal) n.layoutSizingHorizontal = params.layout_sizing_horizontal
  if (params.layout_sizing_vertical) n.layoutSizingVertical = params.layout_sizing_vertical
}

// ---------- command handlers (names match MCP tool names) ----------

const handlers = {
  async get_metadata() {
    return {
      file: figma.root.name,
      currentPage: { id: figma.currentPage.id, name: figma.currentPage.name },
      children: figma.currentPage.children.map(summarize),
    }
  },

  async get_selection() {
    return selectionList()
  },

  async get_design_context(params) {
    const depth = params.depth === undefined ? 2 : params.depth
    const n = await node(params.node_id)
    if (params.format === 'css') return describe(n, depth)
    if (params.format && params.format !== 'raw')
      throw new Error('unknown format "' + params.format + '"; use raw or css')
    return serialize(n, depth)
  },

  async create_frame(params) {
    const f = figma.createFrame()
    applyShapeParams(f, params)
    ;(await parentOf(params)).appendChild(f)
    return withKids(f, await applyExtras(f, params))
  },

  async create_rectangle(params) {
    const r = figma.createRectangle()
    applyShapeParams(r, params)
    ;(await parentOf(params)).appendChild(r)
    return withKids(r, await applyExtras(r, params))
  },

  async create_ellipse(params) {
    const e = figma.createEllipse()
    applyShapeParams(e, params)
    ;(await parentOf(params)).appendChild(e)
    return withKids(e, await applyExtras(e, params))
  },

  async create_line(params) {
    const l = figma.createLine()
    l.x = params.x || 0
    l.y = params.y || 0
    l.resize(params.length > 0 ? params.length : 100, 0)
    l.strokes = [{ type: 'SOLID', color: hexToRGB(params.stroke_color || '#000000') }]
    if (params.stroke_weight) l.strokeWeight = params.stroke_weight
    if (params.rotation !== undefined && params.rotation !== null) l.rotation = params.rotation
    if (params.name) l.name = params.name
    ;(await parentOf(params)).appendChild(l)
    await applyLayoutSizing(l, params)
    return summarize(l)
  },

  async import_image(params) {
    const image = figma.createImage(figma.base64Decode(params.data))
    const paint = { type: 'IMAGE', imageHash: image.hash, scaleMode: params.scale_mode || 'FILL' }
    let n
    if (params.node_id) {
      n = await node(params.node_id)
      if (!('fills' in n))
        throw cant(
          n,
          'has no fills',
          'Apply the image to a FRAME, RECTANGLE or ELLIPSE, or omit node_id to create a new rectangle',
        )
      n.fills = [paint]
    } else {
      const size = await image.getSizeAsync()
      n = figma.createRectangle()
      n.x = params.x || 0
      n.y = params.y || 0
      n.resize(
        params.width > 0 ? params.width : size.width,
        params.height > 0 ? params.height : size.height,
      )
      if (params.name) n.name = params.name
      n.fills = [paint]
      ;(await parentOf(params)).appendChild(n)
    }
    return summarize(n)
  },

  async create_text(params) {
    const font = { family: params.font_family || 'Inter', style: params.font_style || 'Regular' }
    try {
      await figma.loadFontAsync(font)
    } catch (e) {
      throw new Error(
        'font "' +
          font.family +
          ' ' +
          font.style +
          '" is not available. Check list_available_fonts for installed families and styles.',
      )
    }
    const t = figma.createText()
    t.fontName = font
    t.characters = params.text
    t.x = params.x || 0
    t.y = params.y || 0
    if (params.font_size) t.fontSize = params.font_size
    if (params.fill_color) t.fills = [{ type: 'SOLID', color: hexToRGB(params.fill_color) }]
    if (params.line_height) t.lineHeight = { value: params.line_height, unit: 'PIXELS' }
    if (params.letter_spacing !== undefined && params.letter_spacing !== null) {
      t.letterSpacing = { value: params.letter_spacing, unit: 'PIXELS' }
    }
    if (params.text_align) t.textAlignHorizontal = params.text_align
    if (params.max_width > 0) {
      t.textAutoResize = 'HEIGHT'
      t.resize(params.max_width, t.height)
    }
    if (params.name) t.name = params.name
    ;(await parentOf(params)).appendChild(t)
    await applyLayoutSizing(t, params)
    return summarize(t)
  },

  async set_characters(params) {
    const t = await node(params.node_id)
    if (t.type !== 'TEXT')
      throw cant(
        t,
        'is not a TEXT node',
        'Find the text layer inside it with find_nodes (types: ["TEXT"]) and pass that id',
      )
    if (t.characters.length > 0) {
      const fonts = t.getRangeAllFontNames(0, t.characters.length)
      await Promise.all(fonts.map(figma.loadFontAsync))
    } else {
      await figma.loadFontAsync(t.fontName)
    }
    t.characters = params.text
    return summarize(t)
  },

  async set_fills(params) {
    const n = await node(params.node_id)
    if (!('fills' in n))
      throw cant(
        n,
        'has no fills',
        'Target a shape, frame or text node; for a GROUP, set the fill on its children (see get_design_context)',
      )
    let paint
    if (params.gradient) {
      paint = buildGradient(params.gradient)
    } else if (params.color) {
      paint = { type: 'SOLID', color: hexToRGB(params.color) }
    } else {
      throw new Error('set_fills needs color or gradient')
    }
    if (params.opacity !== undefined && params.opacity !== null) paint.opacity = params.opacity
    n.fills = [paint]
    return summarize(n)
  },

  async move_nodes(params) {
    const out = []
    for (const item of params.items) {
      const n = await node(item.node_id)
      if (!('x' in n)) throw cant(n, 'cannot be moved', 'Only layers with a position can be moved')
      n.x = item.x
      n.y = item.y
      out.push(summarize(n))
    }
    return out
  },

  async resize_nodes(params) {
    const out = []
    for (const item of params.items) {
      const n = await node(item.node_id)
      if (!('resize' in n))
        throw cant(
          n,
          'cannot be resized',
          'Resize a frame, shape or text layer; a GROUP resizes through its children',
        )
      n.resize(item.width, item.height)
      out.push(summarize(n))
    }
    return out
  },

  async remove_nodes(params) {
    const deleted = []
    for (const id of params.node_ids) {
      const n = await node(id)
      deleted.push(summarize(n))
      n.remove()
    }
    return { deleted }
  },

  async set_auto_layout(params) {
    const n = await node(params.node_id)
    if (!('layoutMode' in n))
      throw cant(
        n,
        'does not support auto-layout',
        'Use a FRAME or COMPONENT; wrap other layers in a frame with create_frame and append_children',
      )
    n.layoutMode = params.layout_mode
    if (params.layout_mode === 'NONE') return summarize(n)
    if (params.item_spacing !== undefined) n.itemSpacing = params.item_spacing
    if (params.padding !== undefined) {
      n.paddingTop = n.paddingRight = n.paddingBottom = n.paddingLeft = params.padding
    }
    if (params.padding_top !== undefined) n.paddingTop = params.padding_top
    if (params.padding_right !== undefined) n.paddingRight = params.padding_right
    if (params.padding_bottom !== undefined) n.paddingBottom = params.padding_bottom
    if (params.padding_left !== undefined) n.paddingLeft = params.padding_left
    if (params.primary_axis_align) n.primaryAxisAlignItems = params.primary_axis_align
    if (params.counter_axis_align) n.counterAxisAlignItems = params.counter_axis_align
    if (params.primary_axis_sizing) n.primaryAxisSizingMode = params.primary_axis_sizing
    if (params.counter_axis_sizing) n.counterAxisSizingMode = params.counter_axis_sizing
    if (params.layout_wrap) {
      if (params.layout_wrap === 'WRAP' && n.layoutMode !== 'HORIZONTAL')
        throw cant(n, 'cannot wrap a VERTICAL auto-layout', 'Wrap only works with layout_mode HORIZONTAL')
      n.layoutWrap = params.layout_wrap
    }
    // counterAxisSpacing is the gap between wrapped rows; Figma ignores it without WRAP.
    if (params.counter_axis_spacing !== undefined) n.counterAxisSpacing = params.counter_axis_spacing
    return summarize(n)
  },

  async set_corner_radius(params) {
    const n = await node(params.node_id)
    if (params.radius !== undefined) {
      if (!('cornerRadius' in n))
        throw cant(n, 'has no corner radius', 'Use a frame, rectangle or vector layer')
      n.cornerRadius = params.radius
    }
    if (!('topLeftRadius' in n)) {
      if (params.radius === undefined)
        throw cant(n, 'has no per-corner radius', 'Pass radius for a uniform value instead')
      return summarize(n)
    }
    if (params.top_left !== undefined) n.topLeftRadius = params.top_left
    if (params.top_right !== undefined) n.topRightRadius = params.top_right
    if (params.bottom_right !== undefined) n.bottomRightRadius = params.bottom_right
    if (params.bottom_left !== undefined) n.bottomLeftRadius = params.bottom_left
    return summarize(n)
  },

  async set_strokes(params) {
    const n = await node(params.node_id)
    if (!('strokes' in n)) throw cant(n, 'has no strokes', 'Use a shape, frame, line or text layer')
    if (params.color) {
      const paint = { type: 'SOLID', color: hexToRGB(params.color) }
      if (params.opacity !== undefined && params.opacity !== null) paint.opacity = params.opacity
      n.strokes = [paint]
    } else {
      n.strokes = []
    }
    if (params.weight !== undefined && 'strokeWeight' in n) n.strokeWeight = params.weight
    if (params.align && 'strokeAlign' in n) n.strokeAlign = params.align
    return summarize(n)
  },

  async set_effects(params) {
    const n = await node(params.node_id)
    if (!('effects' in n))
      throw cant(n, 'has no effects', 'Use a frame, shape, group or text layer')
    n.effects = buildEffects(params.effects)
    return summarize(n)
  },

  async set_node_props(params) {
    const n = await node(params.node_id)
    const set = (key, prop, v) => {
      if (v === undefined || v === null) return
      if (!(prop in n)) throw cant(n, 'has no ' + key, 'Use a frame, shape, text or group layer')
      n[prop] = v
    }
    set('name', 'name', params.name)
    set('opacity', 'opacity', params.opacity)
    set('rotation', 'rotation', params.rotation)
    set('visible', 'visible', params.visible)
    set('locked', 'locked', params.locked)
    set('clips_content', 'clipsContent', params.clips_content)
    set('blend_mode', 'blendMode', params.blend_mode)
    set('min_width', 'minWidth', params.min_width)
    set('max_width', 'maxWidth', params.max_width)
    set('min_height', 'minHeight', params.min_height)
    set('max_height', 'maxHeight', params.max_height)
    if (params.constraints) {
      if (!('constraints' in n))
        throw cant(
          n,
          'has no constraints',
          'Constraints apply to layers inside a plain (non-auto-layout) frame',
        )
      n.constraints = {
        horizontal: params.constraints.horizontal || n.constraints.horizontal,
        vertical: params.constraints.vertical || n.constraints.vertical,
      }
    }
    try {
      await applyLayoutSizing(n, params)
    } catch (e) {
      throw cant(
        n,
        'rejected layout sizing (' + String((e && e.message) || e) + ')',
        'FILL needs the node inside an auto-layout frame; HUG works on auto-layout frames and text. Set auto-layout on the parent first with set_auto_layout',
      )
    }
    return summarize(n)
  },

  async download_assets(params) {
    const out = []
    // One bad item (stale node id, un-exportable type) must not sink the
    // whole batch — report it in place and keep exporting the rest.
    for (const item of params.items) {
      try {
        const target = await node(item.node_id)
        if (!('exportAsync' in target))
          throw cant(
            target,
            'cannot be exported',
            'Pick a visible layer such as a frame, shape or component',
          )
        const format = (item.format || 'PNG').toUpperCase()
        let settings
        if (format === 'SVG') {
          settings = { format: 'SVG' }
        } else if (format === 'PNG' || format === 'JPG') {
          let scale = item.scale || 1
          scale = Math.max(0.5, Math.min(scale, 4))
          settings = { format, constraint: { type: 'SCALE', value: scale } }
        } else {
          throw new Error('unsupported format: ' + format + ' (use PNG, JPG or SVG)')
        }
        const bytes = await target.exportAsync(settings)
        out.push({
          data: figma.base64Encode(bytes),
          format,
          name: target.name,
          width: 'width' in target ? target.width : 0,
          height: 'height' in target ? target.height : 0,
        })
      } catch (e) {
        out.push({ error: String((e && e.message) || e) })
      }
    }
    return out
  },

  async set_selection(params) {
    const nodes = await Promise.all(params.node_ids.map(node))
    figma.currentPage.selection = nodes
    figma.viewport.scrollAndZoomIntoView(nodes)
    return nodes.map(summarize)
  },

  async find_nodes(params) {
    const scope = params.node_id ? await node(params.node_id) : figma.currentPage
    if (params.all_pages && params.node_id)
      throw new Error('use either node_id or all_pages, not both')
    if (!('findAll' in scope))
      throw cant(
        scope,
        'has no children to search',
        'Pass a frame, group or page id, or omit node_id to search the current page',
      )
    const name = params.name ? params.name.toLowerCase() : null
    const text = params.text ? params.text.toLowerCase() : null
    const types = params.types && params.types.length ? params.types : null
    const matches = await findIn(params.all_pages ? null : scope, (n) => {
      if (types && types.indexOf(n.type) === -1) return false
      if (name && n.name.toLowerCase().indexOf(name) === -1) return false
      if (text && (n.type !== 'TEXT' || n.characters.toLowerCase().indexOf(text) === -1))
        return false
      return true
    })
    const max = params.max_results || 50
    return {
      total: matches.length,
      truncated: matches.length > max,
      nodes: matches.slice(0, max).map((n) => withPage(summarize(n), n, params.all_pages)),
    }
  },

  async group_nodes(params) {
    const nodes = await Promise.all(params.node_ids.map(node))
    const group = figma.group(nodes, nodes[0].parent)
    if (params.name) group.name = params.name
    return summarize(group)
  },

  async ungroup_nodes(params) {
    const released = []
    for (const id of params.node_ids) {
      const n = await node(id)
      if (n.type !== 'GROUP' && n.type !== 'FRAME') {
        throw cant(n, 'is not a GROUP or FRAME', 'Only groups and frames can be ungrouped')
      }
      released.push(...figma.ungroup(n).map(summarize))
    }
    return { released }
  },

  async append_children(params) {
    const parent = await node(params.parent_id)
    if (!('appendChild' in parent))
      throw cant(
        parent,
        'cannot have children',
        'Use a FRAME, GROUP, COMPONENT or SECTION as parent_id',
      )
    const out = []
    let index = params.index
    for (const id of params.node_ids) {
      const n = await node(id)
      if (index === undefined || index === null) {
        parent.appendChild(n)
      } else {
        parent.insertChild(index++, n)
      }
      out.push(summarize(n))
    }
    return out
  },

  async clone_node(params) {
    const n = await node(params.node_id)
    if (!('clone' in n))
      throw cant(
        n,
        'cannot be cloned',
        'Clone a layer inside a page, not the page or document itself',
      )
    const copy = n.clone()
    if (params.parent_id) {
      const p = await node(params.parent_id)
      if (!('appendChild' in p))
        throw cant(
          p,
          'cannot have children',
          'Use a FRAME, GROUP, COMPONENT or SECTION as parent_id',
        )
      p.appendChild(copy)
    }
    if (params.x !== undefined) copy.x = params.x
    if (params.y !== undefined) copy.y = params.y
    if (params.name) copy.name = params.name
    return summarize(copy)
  },

  async list_available_fonts(params) {
    const fonts = await figma.listAvailableFontsAsync()
    const filter = params.family ? params.family.toLowerCase() : null
    const byFamily = {}
    const order = []
    for (const f of fonts) {
      const fam = f.fontName.family
      if (filter && fam.toLowerCase().indexOf(filter) === -1) continue
      if (!byFamily[fam]) {
        byFamily[fam] = []
        order.push(fam)
      }
      byFamily[fam].push(f.fontName.style)
    }
    const max = params.max_families || 50
    return {
      total: order.length,
      truncated: order.length > max,
      families: order.slice(0, max).map((fam) => ({ family: fam, styles: byFamily[fam] })),
    }
  },

  // ---------- components ----------

  async create_component(params) {
    const n = await node(params.node_id)
    if (n.type !== 'FRAME')
      throw cant(
        n,
        'is not a FRAME',
        'Wrap it in a frame first (create_frame + append_children), then convert that frame',
      )
    return summarize(figma.createComponentFromNode(n))
  },

  async get_local_components() {
    await figma.loadAllPagesAsync()
    const comps = figma.root.findAllWithCriteria({ types: ['COMPONENT', 'COMPONENT_SET'] })
    return comps.map((c) => {
      const info = {
        id: c.id,
        name: c.name,
        type: c.type,
        description: c.description || '',
        page: c.parent && c.parent.type === 'PAGE' ? c.parent.name : undefined,
      }
      try {
        // throws for a variant inside a set; the set itself carries the properties
        const defs = c.componentPropertyDefinitions
        if (defs && Object.keys(defs).length) info.properties = defs
      } catch (e) {}
      return info
    })
  },

  async create_instance(params) {
    const c = await node(params.component_id)
    if (c.type !== 'COMPONENT')
      throw cant(
        c,
        'is not a COMPONENT',
        'List components with get_local_components, or turn a frame into one with create_component',
      )
    const inst = c.createInstance()
    if (params.x !== undefined) inst.x = params.x
    if (params.y !== undefined) inst.y = params.y
    ;(await parentOf(params)).appendChild(inst)
    return summarize(inst)
  },

  async swap_component(params) {
    const inst = await node(params.instance_id)
    if (inst.type !== 'INSTANCE')
      throw cant(inst, 'is not an INSTANCE', 'Create one with create_instance first')
    const c = await node(params.component_id)
    if (c.type !== 'COMPONENT')
      throw cant(c, 'is not a COMPONENT', 'List components with get_local_components')
    inst.swapComponent(c)
    return summarize(inst)
  },

  async detach_instance(params) {
    const inst = await node(params.instance_id)
    if (inst.type !== 'INSTANCE')
      throw cant(inst, 'is not an INSTANCE', 'Only component instances can be detached')
    return summarize(inst.detachInstance())
  },

  // ---------- styles ----------

  async get_local_styles() {
    const [paint, text, effect, grid] = await Promise.all([
      figma.getLocalPaintStylesAsync(),
      figma.getLocalTextStylesAsync(),
      figma.getLocalEffectStylesAsync(),
      figma.getLocalGridStylesAsync(),
    ])
    const brief = (s) => ({ id: s.id, name: s.name })
    return {
      paint: paint.map(brief),
      text: text.map(brief),
      effect: effect.map(brief),
      grid: grid.map(brief),
    }
  },

  async create_paint_style(params) {
    const s = figma.createPaintStyle()
    s.name = params.name
    const paint = { type: 'SOLID', color: hexToRGB(params.color) }
    if (params.opacity !== undefined && params.opacity !== null) paint.opacity = params.opacity
    s.paints = [paint]
    return { id: s.id, name: s.name }
  },

  async create_text_style(params) {
    const font = { family: params.font_family || 'Inter', style: params.font_style || 'Regular' }
    await figma.loadFontAsync(font)
    const s = figma.createTextStyle()
    s.name = params.name
    s.fontName = font
    if (params.font_size) s.fontSize = params.font_size
    return { id: s.id, name: s.name }
  },

  async create_effect_style(params) {
    const s = figma.createEffectStyle()
    s.name = params.name
    s.effects = buildEffects(params.effects)
    return { id: s.id, name: s.name }
  },

  async apply_style(params) {
    const n = await node(params.node_id)
    const style = await figma.getStyleByIdAsync(params.style_id)
    if (!style)
      throw new Error(
        'style not found: ' + params.style_id + '. Get valid ids from get_local_styles.',
      )
    if (style.type === 'PAINT') {
      if (params.target === 'stroke') {
        await n.setStrokeStyleIdAsync(style.id)
      } else {
        await n.setFillStyleIdAsync(style.id)
      }
    } else if (style.type === 'TEXT') {
      if (n.type !== 'TEXT')
        throw cant(n, 'is not a TEXT node', 'Text styles apply to TEXT layers only')
      await figma.loadFontAsync(style.fontName)
      await n.setTextStyleIdAsync(style.id)
    } else if (style.type === 'EFFECT') {
      await n.setEffectStyleIdAsync(style.id)
    } else if (style.type === 'GRID') {
      await n.setGridStyleIdAsync(style.id)
    } else {
      throw new Error('unsupported style type: ' + style.type)
    }
    return summarize(n)
  },

  // ---------- variables (design tokens) ----------

  async get_variable_defs() {
    const [collections, variables] = await Promise.all([
      figma.variables.getLocalVariableCollectionsAsync(),
      figma.variables.getLocalVariablesAsync(),
    ])
    return {
      collections: collections.map((c) => ({
        id: c.id,
        name: c.name,
        defaultModeId: c.defaultModeId,
        modes: c.modes.map((m) => ({ modeId: m.modeId, name: m.name })),
      })),
      variables: variables.map((v) => ({
        id: v.id,
        name: v.name,
        resolvedType: v.resolvedType,
        collectionId: v.variableCollectionId,
        valuesByMode: v.valuesByMode,
      })),
    }
  },

  async create_variable_collection(params) {
    const c = figma.variables.createVariableCollection(params.name)
    if (params.mode_name) c.renameMode(c.defaultModeId, params.mode_name)
    return {
      id: c.id,
      name: c.name,
      defaultModeId: c.defaultModeId,
      modes: c.modes.map((m) => ({ modeId: m.modeId, name: m.name })),
    }
  },

  async add_variable_mode(params) {
    const c = await figma.variables.getVariableCollectionByIdAsync(params.collection_id)
    if (!c)
      throw new Error(
        'variable collection not found: ' +
          params.collection_id +
          '. Get valid ids from get_variable_defs, or create one with create_variable_collection.',
      )
    const modeId = c.addMode(params.name)
    return { collectionId: c.id, modeId, name: params.name }
  },

  async create_variable(params) {
    const c = await figma.variables.getVariableCollectionByIdAsync(params.collection_id)
    if (!c)
      throw new Error(
        'variable collection not found: ' +
          params.collection_id +
          '. Get valid ids from get_variable_defs, or create one with create_variable_collection.',
      )
    const v = figma.variables.createVariable(params.name, c, params.type)
    if (params.value !== undefined && params.value !== null) {
      v.setValueForMode(c.defaultModeId, variableValue(v, params.value))
    }
    return { id: v.id, name: v.name, resolvedType: v.resolvedType, collectionId: c.id }
  },

  async set_variable_value(params) {
    const v = await figma.variables.getVariableByIdAsync(params.variable_id)
    if (!v)
      throw new Error(
        'variable not found: ' + params.variable_id + '. Get valid ids from get_variable_defs.',
      )
    const c = await figma.variables.getVariableCollectionByIdAsync(v.variableCollectionId)
    const modeId = params.mode_id || c.defaultModeId
    v.setValueForMode(modeId, variableValue(v, params.value))
    return { id: v.id, name: v.name, modeId, valuesByMode: v.valuesByMode }
  },

  async set_bound_variable(params) {
    const n = await node(params.node_id)
    const v = await figma.variables.getVariableByIdAsync(params.variable_id)
    if (!v)
      throw new Error(
        'variable not found: ' + params.variable_id + '. Get valid ids from get_variable_defs.',
      )
    const field = params.field
    if (field === 'fills' || field === 'strokes') {
      if (!(field in n)) throw cant(n, 'has no ' + field, 'Bind to a shape, frame or text layer')
      const paints = n[field].length ? n[field] : [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }]
      n[field] = [figma.variables.setBoundVariableForPaint(paints[0], 'color', v)].concat(
        paints.slice(1),
      )
    } else {
      n.setBoundVariable(field, v)
    }
    return summarize(n)
  },

  async get_screenshot(params) {
    let target
    if (params.node_id) {
      target = await node(params.node_id)
    } else if (figma.currentPage.selection.length === 1) {
      target = figma.currentPage.selection[0]
    } else {
      target = figma.currentPage
    }
    if (!('exportAsync' in target)) throw new Error('node ' + target.id + ' cannot be exported')
    let scale = params.scale || 1
    scale = Math.max(0.5, Math.min(scale, 4))
    // Cap the output size: huge pages at high scale produce multi-MB base64
    // payloads that are slow to ship and waste the AI's context.
    const maxDim = Math.max(
      'width' in target ? target.width : 0,
      'height' in target ? target.height : 0,
    )
    if (maxDim * scale > 2000) scale = 2000 / maxDim
    const bytes = await target.exportAsync({
      format: 'PNG',
      constraint: { type: 'SCALE', value: scale },
    })
    return {
      data: figma.base64Encode(bytes),
      scale, // may be lower than requested because of the size cap
      width: ('width' in target ? target.width : 0) * scale,
      height: ('height' in target ? target.height : 0) * scale,
    }
  },

  // ---------- undo ----------

  // Reverts the most recent AI change. dispatch commits an undo point before
  // each mutating command, so one command (a whole batch included) is one step.
  async undo() {
    figma.triggerUndo()
    figma.ui.postMessage({ canUndo: false })
    return { undone: true }
  },

  // ---------- pages ----------

  async list_pages() {
    return figma.root.children.map((p) => ({
      id: p.id,
      name: p.name,
      current: p.id === figma.currentPage.id,
    }))
  },

  async create_page(params) {
    const p = figma.createPage()
    p.name = params.name
    if (params.switch_to) await figma.setCurrentPageAsync(p)
    return { id: p.id, name: p.name, current: figma.currentPage.id === p.id }
  },

  async rename_page(params) {
    const p = await page(params.page_id)
    p.name = params.name
    return { id: p.id, name: p.name, current: figma.currentPage.id === p.id }
  },

  async set_current_page(params) {
    const p = await page(params.page_id)
    await figma.setCurrentPageAsync(p)
    return { id: p.id, name: p.name, current: true }
  },

  // ---------- prototype ----------

  async set_reactions(params) {
    const n = await node(params.node_id)
    if (!('setReactionsAsync' in n)) {
      throw cant(
        n,
        'cannot have prototype interactions',
        'Use a frame, component, instance or shape layer',
      )
    }
    const reactions = (params.reactions || []).map(buildReaction)
    await n.setReactionsAsync(reactions)
    return { ...summarize(n), reactions: reactions.length }
  },

  // ---------- vectors ----------

  async create_boolean(params) {
    const fn = BOOLEAN_OPS[params.operation]
    if (!fn)
      throw new Error(
        'unknown operation "' + params.operation + '"; use UNION, SUBTRACT, INTERSECT or EXCLUDE',
      )
    if (params.node_ids.length < 2) throw new Error('a boolean operation needs at least 2 node_ids')
    const nodes = await Promise.all(params.node_ids.map(node))
    const result = figma[fn](nodes, nodes[0].parent)
    if (params.name) result.name = params.name
    return summarize(result)
  },

  async flatten_nodes(params) {
    const nodes = await Promise.all(params.node_ids.map(node))
    const flat = figma.flatten(nodes, nodes[0].parent)
    if (params.name) flat.name = params.name
    return summarize(flat)
  },

  async create_vector_from_svg(params) {
    let frame
    try {
      frame = figma.createNodeFromSvg(params.svg)
    } catch (e) {
      throw new Error(
        'could not read the SVG (' +
          String((e && e.message) || e) +
          '). Pass the complete <svg>…</svg> markup.',
      )
    }
    frame.x = params.x || 0
    frame.y = params.y || 0
    if (params.width > 0 && params.height > 0) frame.resize(params.width, params.height)
    if (params.name) frame.name = params.name
    ;(await parentOf(params)).appendChild(frame)
    return summarize(frame)
  },

  // ---------- component variants and properties ----------

  async create_component_set(params) {
    const comps = await Promise.all(params.component_ids.map(node))
    for (const c of comps) {
      if (c.type !== 'COMPONENT') {
        throw cant(
          c,
          'is not a COMPONENT',
          'Convert each frame with create_component first and name it Property=Value, e.g. Size=Large',
        )
      }
    }
    const set = figma.combineAsVariants(comps, comps[0].parent)
    if (params.name) set.name = params.name
    return { ...summarize(set), variants: set.children.map(summarize) }
  },

  async add_component_property(params) {
    const c = await node(params.component_id)
    if (c.type !== 'COMPONENT' && c.type !== 'COMPONENT_SET') {
      throw cant(
        c,
        'is not a COMPONENT or COMPONENT_SET',
        'Create one with create_component or create_component_set',
      )
    }
    let def = params.default_value
    if (def === undefined || def === null) {
      if (params.type === 'BOOLEAN') def = true
      else if (params.type === 'TEXT') def = ''
      else
        throw new Error(
          'default_value is required for ' +
            params.type +
            ' properties (a component id for INSTANCE_SWAP)',
        )
    }
    const key = c.addComponentProperty(params.name, params.type, def)
    return { key, name: params.name, type: params.type, component: summarize(c) }
  },

  async bind_component_property(params) {
    const n = await node(params.node_id)
    const field = { visible: 'visible', characters: 'characters', main_component: 'mainComponent' }[
      params.field
    ]
    if (!field)
      throw new Error(
        'unknown field "' + params.field + '"; use visible, characters or main_component',
      )
    if (!('componentPropertyReferences' in n)) {
      throw cant(
        n,
        'cannot be bound to a component property',
        'Bind a layer that lives inside a component or component set',
      )
    }
    n.componentPropertyReferences = {
      ...n.componentPropertyReferences,
      [field]: params.property_key,
    }
    return summarize(n)
  },

  async set_instance_properties(params) {
    const inst = await node(params.instance_id)
    if (inst.type !== 'INSTANCE')
      throw cant(inst, 'is not an INSTANCE', 'Create one with create_instance first')
    inst.setProperties(params.properties)
    return { ...summarize(inst), properties: simpleProps(inst.componentProperties) }
  },

  // ---------- tokens ----------

  // Creates or updates collections, modes and variables from the export_tokens
  // JSON shape. Re-running with changed values updates in place. "{name}" values
  // become aliases to another variable (same collection first, then any).
  async import_tokens(params) {
    const cols = await figma.variables.getLocalVariableCollectionsAsync()
    const vars = await figma.variables.getLocalVariablesAsync()
    const stats = { collections: 0, variables: 0, updated: 0, values: 0 }
    const aliases = []
    const find = (colId, name) =>
      vars.find((v) => v.name === name && v.variableCollectionId === colId)
    checkTokens(params, cols, vars) // throws before anything is written
    for (const spec of params.collections) {
      let col = cols.find((c) => c.name === spec.name)
      const modes = spec.modes && spec.modes.length ? spec.modes : ['Mode 1']
      if (!col) {
        col = figma.variables.createVariableCollection(spec.name)
        col.renameMode(col.defaultModeId, modes[0])
        cols.push(col)
        stats.collections++
      }
      for (const m of modes) {
        if (!col.modes.some((x) => x.name === m)) col.addMode(m)
      }
      const modeId = (name) => col.modes.find((x) => x.name === name).modeId
      for (const vs of spec.variables || []) {
        const first = Object.keys(vs.values || {}).map((k) => vs.values[k])[0]
        const type = vs.type || inferTokenType(first)
        let v = find(col.id, vs.name)
        if (v && v.resolvedType !== type) {
          throw new Error(
            'variable "' +
              vs.name +
              '" exists as ' +
              v.resolvedType +
              ', but the file says ' +
              type +
              '. Rename or delete one of them.',
          )
        }
        if (v) {
          stats.updated++
        } else {
          v = figma.variables.createVariable(vs.name, col, type)
          vars.push(v)
          stats.variables++
        }
        for (const modeName of Object.keys(vs.values || {})) {
          if (!col.modes.some((x) => x.name === modeName)) {
            throw new Error(
              'variable "' +
                vs.name +
                '" has a value for unknown mode "' +
                modeName +
                '"; list it under modes',
            )
          }
          const value = vs.values[modeName]
          if (typeof value === 'string' && /^\{.+\}$/.test(value)) {
            aliases.push({ v, modeId: modeId(modeName), target: value.slice(1, -1), colId: col.id })
          } else {
            v.setValueForMode(modeId(modeName), tokenValue(type, value, vs.name))
          }
          stats.values++
        }
      }
    }
    for (const a of aliases) {
      const target = find(a.colId, a.target) || vars.find((v) => v.name === a.target)
      if (!target)
        throw new Error(
          'alias {' + a.target + '} points to a variable that is not in the file or the tokens',
        )
      a.v.setValueForMode(a.modeId, figma.variables.createVariableAlias(target))
    }
    return stats
  },

  // ---------- selection events ----------

  // Returns as soon as something is selected (or, with only_new, on the next
  // selection change), so the user can pick a frame and the AI carries on.
  async wait_for_selection(params) {
    const ms = Math.min(Math.max(params.timeout_seconds || 60, 1), 300) * 1000
    if (!params.only_new && figma.currentPage.selection.length)
      return { timed_out: false, selection: selectionList() }
    return new Promise((resolve) => {
      let timer
      const finish = (timedOut) => {
        clearTimeout(timer)
        figma.off('selectionchange', onChange)
        resolve({ timed_out: timedOut, selection: selectionList() })
      }
      const onChange = () => {
        if (figma.currentPage.selection.length) finish(false)
      }
      figma.on('selectionchange', onChange)
      timer = setTimeout(() => finish(true), ms)
    })
  },

  // ---------- FigJam ----------

  async create_sticky(params) {
    requireFigJam('create_sticky')
    const st = figma.createSticky()
    await figma.loadFontAsync(st.text.fontName)
    st.text.characters = params.text || ''
    st.x = params.x || 0
    st.y = params.y || 0
    if (params.color) st.fills = [{ type: 'SOLID', color: hexToRGB(params.color) }]
    if (params.name) st.name = params.name
    ;(await parentOf(params)).appendChild(st)
    return summarize(st)
  },

  async create_shape_with_text(params) {
    requireFigJam('create_shape_with_text')
    const sh = figma.createShapeWithText()
    sh.shapeType = params.shape_type || 'ROUNDED_RECTANGLE'
    await figma.loadFontAsync(sh.text.fontName)
    sh.text.characters = params.text || ''
    sh.x = params.x || 0
    sh.y = params.y || 0
    if (params.width > 0 && params.height > 0) sh.resize(params.width, params.height)
    if (params.fill_color) sh.fills = [{ type: 'SOLID', color: hexToRGB(params.fill_color) }]
    if (params.name) sh.name = params.name
    ;(await parentOf(params)).appendChild(sh)
    return summarize(sh)
  },

  async create_connector(params) {
    requireFigJam('create_connector')
    await node(params.from_id)
    await node(params.to_id)
    const c = figma.createConnector()
    c.connectorStart = { endpointNodeId: params.from_id, magnet: params.start_magnet || 'AUTO' }
    c.connectorEnd = { endpointNodeId: params.to_id, magnet: params.end_magnet || 'AUTO' }
    if (params.line_type) c.connectorLineType = params.line_type
    c.connectorEndStrokeCap = 'ARROW_LINES'
    if (params.label) {
      await figma.loadFontAsync(c.text.fontName)
      c.text.characters = params.label
    }
    return summarize(c)
  },

  // Sections exist in Figma design files as well as FigJam.
  async create_section(params) {
    const sec = figma.createSection()
    if (params.name) sec.name = params.name
    sec.x = params.x || 0
    sec.y = params.y || 0
    if (params.width > 0 && params.height > 0)
      sec.resizeWithoutConstraints(params.width, params.height)
    if (params.fill_color) sec.fills = [{ type: 'SOLID', color: hexToRGB(params.fill_color) }]
    return summarize(sec)
  },

  // ---------- notes ----------

  // Leaves a note on a node: stored as plugin data (so the AI can find it again)
  // and, unless annotate is false, as a visible annotation prefixed with a robot
  // so we only ever replace our own.
  async set_node_note(params) {
    const n = await node(params.node_id)
    const note = params.note || ''
    n.setPluginData(NOTE_KEY, note)
    const out = { ...summarize(n), note }
    if (params.annotate === false) return out
    if (!('annotations' in n)) {
      out.annotation_skipped = 'this node type does not support annotations'
      return out
    }
    try {
      const keep = (n.annotations || []).filter((a) => annotationText(a).indexOf(NOTE_PREFIX) !== 0)
      n.annotations = note ? keep.concat([{ labelMarkdown: NOTE_PREFIX + note }]) : keep
      out.annotated = !!note
    } catch (e) {
      out.annotation_skipped = String((e && e.message) || e)
    }
    return out
  },

  async get_node_notes(params) {
    if (params.node_id) {
      const n = await node(params.node_id)
      return {
        ...summarize(n),
        note: n.getPluginData(NOTE_KEY),
        annotations: 'annotations' in n ? (n.annotations || []).map(annotationText) : [],
      }
    }
    const found = await findIn(params.all_pages ? null : figma.currentPage, (n) => n.getPluginData(NOTE_KEY) !== '')
    return {
      total: found.length,
      truncated: found.length > 100,
      nodes: found
        .slice(0, 100)
        .map((n) => withPage({ ...summarize(n), note: n.getPluginData(NOTE_KEY) }, n, params.all_pages)),
    }
  },

  // Runs several handlers in one round trip. Strings like "$1.id" in a step's
  // args are replaced by that step's result (1-based). Stops at the first
  // error and returns what completed, so the caller knows what was applied.
  async batch(params) {
    const results = []
    for (let i = 0; i < params.steps.length; i++) {
      const step = params.steps[i]
      try {
        if (BATCH_BLOCKED.indexOf(step.tool) !== -1) {
          throw new Error(step.tool + ' cannot run inside batch; call it on its own')
        }
        const h = handlers[step.tool]
        if (!h) throw new Error('unknown tool: ' + step.tool)
        const result = await h(resolveRefs(step.args || {}, results))
        results.push(result === undefined ? null : result)
      } catch (e) {
        return {
          completed: results.length,
          results,
          failed: { step: i + 1, tool: step.tool, error: String((e && e.message) || e) },
        }
      }
    }
    return { completed: results.length, results }
  },
}

const BATCH_BLOCKED = [
  'batch',
  'get_screenshot',
  'download_assets',
  'import_image',
  'undo',
  'wait_for_selection',
]

// Commands that never change the file: they get no undo point and do not
// enable the Undo button.
const READ_ONLY_CMDS = [
  'get_metadata',
  'get_selection',
  'get_design_context',
  'get_screenshot',
  'find_nodes',
  'list_available_fonts',
  'get_local_components',
  'get_local_styles',
  'get_variable_defs',
  'list_pages',
  'wait_for_selection',
  'get_node_notes',
  'download_assets',
  'undo',
  'set_selection',
]

const BOOLEAN_OPS = {
  UNION: 'union',
  SUBTRACT: 'subtract',
  INTERSECT: 'intersect',
  EXCLUDE: 'exclude',
}
const NOTE_KEY = 'ai-note'
const NOTE_PREFIX = '🤖 '

async function page(id) {
  const p = await node(id)
  if (p.type !== 'PAGE') throw cant(p, 'is not a PAGE', 'Get page ids from list_pages')
  return p
}

// findAll over one scope, or over every page when scope is null.
async function findIn(scope, pred) {
  if (scope) return scope.findAll(pred)
  await figma.loadAllPagesAsync()
  return figma.root.children.flatMap((p) => p.findAll(pred))
}

// Adds the page name to a result found across pages, so the AI can switch to it.
function withPage(s, n, allPages) {
  if (!allPages) return s
  let p = n.parent
  while (p && p.type !== 'PAGE') p = p.parent
  if (p) {
    s.page = p.name
    s.pageId = p.id
  }
  return s
}

function requireFigJam(tool) {
  if (figma.editorType !== 'figjam') {
    throw new Error(
      tool +
        ' only works in a FigJam board. Open this plugin from a FigJam file; in a Figma design file use create_frame / create_text instead.',
    )
  }
}

function annotationText(a) {
  return String(a.labelMarkdown || a.label || '')
}

// componentProperties values are {type, value, ...}; the AI only needs key → value.
function simpleProps(props) {
  const out = {}
  for (const k of Object.keys(props || {})) out[k] = props[k].value
  return out
}

function inferTokenType(v) {
  if (typeof v === 'number') return 'FLOAT'
  if (typeof v === 'boolean') return 'BOOLEAN'
  if (typeof v === 'string' && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return 'COLOR'
  if (typeof v === 'string' && /^\{.+\}$/.test(v))
    throw new Error('an alias needs an explicit type on its variable')
  return 'STRING'
}

// Runs every check import_tokens can fail on, without touching the file, so a
// bad tokens file is rejected whole instead of half-imported.
function checkTokens(params, cols, vars) {
  const names = new Set(vars.map((v) => v.name))
  for (const spec of params.collections) for (const vs of spec.variables || []) names.add(vs.name)
  for (const spec of params.collections) {
    const col = cols.find((c) => c.name === spec.name)
    const modes = new Set(spec.modes && spec.modes.length ? spec.modes : ['Mode 1'])
    if (col) col.modes.forEach((m) => modes.add(m.name))
    for (const vs of spec.variables || []) {
      const values = vs.values || {}
      const type = vs.type || inferTokenType(values[Object.keys(values)[0]])
      const old = col && vars.find((v) => v.name === vs.name && v.variableCollectionId === col.id)
      if (old && old.resolvedType !== type)
        throw new Error('variable "' + vs.name + '" exists as ' + old.resolvedType + ', but the file says ' + type + '. Rename or delete one of them.')
      for (const modeName of Object.keys(values)) {
        if (!modes.has(modeName))
          throw new Error('variable "' + vs.name + '" has a value for unknown mode "' + modeName + '"; list it under modes')
        const value = values[modeName]
        if (typeof value === 'string' && /^\{.+\}$/.test(value)) {
          if (!names.has(value.slice(1, -1)))
            throw new Error('alias ' + value + ' points to a variable that is not in the file or the tokens')
        } else tokenValue(type, value, vs.name)
      }
    }
  }
}

function tokenValue(type, value, name) {
  if (type === 'COLOR') {
    const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value)
    if (!m)
      throw new Error(
        'variable "' + name + '": "' + value + '" is not a hex color (#RRGGBB or #RRGGBBAA)',
      )
    const c = hexToRGB('#' + m[1])
    return { r: c.r, g: c.g, b: c.b, a: m[2] ? parseInt(m[2], 16) / 255 : 1 }
  }
  if (type === 'FLOAT') {
    if (typeof value !== 'number')
      throw new Error('variable "' + name + '": "' + value + '" is not a number')
    return value
  }
  if (type === 'BOOLEAN') return !!value
  return String(value)
}

// Builds a Figma Reaction from the tool's flat spec.
function buildReaction(r) {
  const trigger = { type: r.trigger || 'ON_CLICK' }
  if (
    [
      'ON_CLICK',
      'ON_HOVER',
      'ON_PRESS',
      'ON_DRAG',
      'MOUSE_ENTER',
      'MOUSE_LEAVE',
      'AFTER_TIMEOUT',
    ].indexOf(trigger.type) === -1
  ) {
    throw new Error(
      'unknown trigger "' +
        trigger.type +
        '"; use ON_CLICK, ON_HOVER, ON_PRESS, ON_DRAG, MOUSE_ENTER, MOUSE_LEAVE or AFTER_TIMEOUT',
    )
  }
  if (trigger.type === 'AFTER_TIMEOUT')
    trigger.timeout = r.timeout_seconds === undefined ? 1 : r.timeout_seconds
  if (trigger.type === 'MOUSE_ENTER' || trigger.type === 'MOUSE_LEAVE') trigger.delay = 0
  const kind = r.action || 'NAVIGATE'
  let action
  if (kind === 'BACK' || kind === 'CLOSE') {
    action = { type: kind }
  } else if (kind === 'URL') {
    if (!r.url) throw new Error('action URL needs url')
    action = { type: 'URL', url: r.url }
  } else if (kind === 'NAVIGATE' || kind === 'OVERLAY' || kind === 'SWAP') {
    if (!r.destination_id)
      throw new Error('action ' + kind + ' needs destination_id (the target frame)')
    action = {
      type: 'NODE',
      destinationId: r.destination_id,
      navigation: kind,
      transition: null,
      resetVideoPosition: false,
    }
    if (r.transition) {
      const t = r.transition
      action.transition = {
        type: t.type,
        easing: { type: t.easing || 'EASE_OUT' },
        duration: t.duration === undefined || t.duration === null ? 0.3 : t.duration,
      }
      if (['MOVE_IN', 'MOVE_OUT', 'PUSH', 'SLIDE_IN', 'SLIDE_OUT'].indexOf(t.type) !== -1) {
        action.transition.direction = t.direction || 'LEFT'
        action.transition.matchLayers = false
      }
    }
  } else {
    throw new Error(
      'unknown action "' + kind + '"; use NAVIGATE, OVERLAY, SWAP, BACK, CLOSE or URL',
    )
  }
  return { trigger, actions: [action] }
}

// Replace "$N.path" strings (anywhere inside v) with a field of step N's result.
function resolveRefs(v, results) {
  if (typeof v === 'string') {
    if (v.indexOf('$$') === 0) return v.slice(1) // "$$1.99" is the literal text "$1.99"
    const m = /^\$(\d+)((?:\.[^.]+)*)$/.exec(v)
    if (!m) return v
    let cur = results[Number(m[1]) - 1]
    if (cur === undefined)
      throw new Error('"' + v + '" refers to step ' + m[1] + ', which has not run yet')
    for (const key of m[2].split('.').slice(1))
      cur = cur === null || cur === undefined ? undefined : cur[key]
    if (cur === undefined)
      throw new Error('"' + v + '" matched nothing in step ' + m[1] + "'s result")
    return cur
  }
  if (Array.isArray(v)) return v.map((x) => resolveRefs(x, results))
  if (v && typeof v === 'object') {
    const out = {}
    for (const k of Object.keys(v)) out[k] = resolveRefs(v[k], results)
    return out
  }
  return v
}

// ---------- code-ready node description (get_design_context format: css) ----------

const r2 = (x) => Math.round(x * 100) / 100
const hex2 = (x) =>
  Math.round(x * 255)
    .toString(16)
    .padStart(2, '0')
const WEIGHTS = {
  thin: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  normal: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
}

function cssColor(c, a) {
  const alpha = a === undefined || a === null ? 1 : a
  if (alpha >= 1) return '#' + hex2(c.r) + hex2(c.g) + hex2(c.b)
  return (
    'rgba(' +
    Math.round(c.r * 255) +
    ', ' +
    Math.round(c.g * 255) +
    ', ' +
    Math.round(c.b * 255) +
    ', ' +
    r2(alpha) +
    ')'
  )
}

function cssPaint(p) {
  if (p.type === 'SOLID') return cssColor(p.color, p.opacity)
  if (p.type.indexOf('GRADIENT') === 0) {
    return {
      type: p.type,
      stops: p.gradientStops.map((s) => ({
        position: r2(s.position),
        color: cssColor(s.color, s.color.a),
      })),
    }
  }
  if (p.type === 'IMAGE') return { type: 'IMAGE', scaleMode: p.scaleMode }
  return { type: p.type }
}

// Sets fontFamily / fontWeight / fontStyle on css from a Figma FontName.
function fontCss(fn, css) {
  css.fontFamily = fn.family
  const style = fn.style.toLowerCase()
  css.fontWeight = WEIGHTS[style.replace(/[^a-z]/g, '').replace('italic', '')] || 400
  if (style.indexOf('italic') !== -1) css.fontStyle = 'italic'
  return css
}

function cssPaints(paints) {
  if (paints === figma.mixed) return 'mixed'
  const list = paints.filter((p) => p.visible !== false).map(cssPaint)
  return list.length > 1 ? list : list[0]
}

function cssShadow(e) {
  return (
    (e.type === 'INNER_SHADOW' ? 'inset ' : '') +
    [
      r2(e.offset.x) + 'px',
      r2(e.offset.y) + 'px',
      r2(e.radius) + 'px',
      r2(e.spread || 0) + 'px',
      cssColor(e.color, e.color.a),
    ].join(' ')
  )
}

// "t r b l" shorthand, collapsed when all sides match.
function box(t, r, b, l) {
  return t === r && r === b && b === l
    ? r2(t) + 'px'
    : [t, r, b, l].map((x) => r2(x) + 'px').join(' ')
}

const JUSTIFY = {
  MIN: 'flex-start',
  CENTER: 'center',
  MAX: 'flex-end',
  SPACE_BETWEEN: 'space-between',
  BASELINE: 'baseline',
}

async function tokensOf(n) {
  const variables = {}
  const styles = {}
  const aliasName = async (a) => {
    const v = await figma.variables.getVariableByIdAsync(a.id)
    return v ? v.name : a.id
  }
  try {
    const bv = n.boundVariables || {}
    for (const k of Object.keys(bv)) {
      const a = bv[k]
      if (Array.isArray(a))
        variables[k] = await Promise.all(a.filter((x) => x && x.id).map(aliasName))
      else if (a && a.id) variables[k] = await aliasName(a)
    }
    for (const field of ['fills', 'strokes']) {
      if (!Array.isArray(n[field])) continue
      for (const p of n[field]) {
        if (p.boundVariables && p.boundVariables.color)
          variables[field] = await aliasName(p.boundVariables.color)
      }
    }
    for (const [label, prop] of [
      ['fill', 'fillStyleId'],
      ['stroke', 'strokeStyleId'],
      ['text', 'textStyleId'],
      ['effect', 'effectStyleId'],
    ]) {
      const id = n[prop]
      if (typeof id === 'string' && id) {
        const st = await figma.getStyleByIdAsync(id)
        if (st) styles[label] = st.name
      }
    }
  } catch (e) {
    // a token lookup failing must not break the whole description
  }
  const out = {}
  if (Object.keys(variables).length) out.variables = variables
  if (Object.keys(styles).length) out.styles = styles
  return Object.keys(out).length ? out : undefined
}

async function describe(n, depth) {
  const d = { id: n.id, name: n.name, type: n.type }
  const css = {}
  const p = n.parent
  const parentAuto = !!p && 'layoutMode' in p && p.layoutMode !== 'NONE'
  const absolute = 'layoutPositioning' in n && n.layoutPositioning === 'ABSOLUTE'

  // size: fixed px, or fill/hug when the node is sized by an auto-layout
  let sh, sv
  try {
    sh = n.layoutSizingHorizontal
    sv = n.layoutSizingVertical
  } catch (e) {}
  const size = (mode, px) => (mode === 'FILL' ? 'fill' : mode === 'HUG' ? 'hug' : r2(px))
  if ('width' in n) {
    css.width = size(sh, n.width)
    css.height = size(sv, n.height)
  }
  if (p && p.type !== 'PAGE' && (!parentAuto || absolute) && 'x' in n) {
    css.position = 'absolute'
    css.left = r2(n.x)
    css.top = r2(n.y)
  }
  if ('layoutMode' in n && n.layoutMode !== 'NONE') {
    css.display = 'flex'
    css.flexDirection = n.layoutMode === 'HORIZONTAL' ? 'row' : 'column'
    css.gap = r2(n.itemSpacing)
    if (n.layoutWrap === 'WRAP') {
      css.flexWrap = 'wrap'
      if (typeof n.counterAxisSpacing === 'number') css.rowGap = r2(n.counterAxisSpacing)
    }
    css.padding = box(n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft)
    css.justifyContent = JUSTIFY[n.primaryAxisAlignItems]
    css.alignItems = JUSTIFY[n.counterAxisAlignItems]
  }
  for (const k of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'])
    if (typeof n[k] === 'number') css[k] = r2(n[k])
  if ('opacity' in n && n.opacity < 1) css.opacity = r2(n.opacity)
  if ('rotation' in n && n.rotation) css.transform = 'rotate(' + r2(-n.rotation) + 'deg)'
  if ('blendMode' in n && n.blendMode !== 'PASS_THROUGH' && n.blendMode !== 'NORMAL') {
    css.mixBlendMode = n.blendMode.toLowerCase().replace(/_/g, '-')
  }
  if (n.type === 'FRAME' && n.clipsContent) css.overflow = 'hidden'
  if ('cornerRadius' in n) {
    if (n.cornerRadius === figma.mixed)
      css.borderRadius = box(
        n.topLeftRadius,
        n.topRightRadius,
        n.bottomRightRadius,
        n.bottomLeftRadius,
      )
    else if (n.cornerRadius) css.borderRadius = r2(n.cornerRadius) + 'px'
  }
  if ('fills' in n && n.fills) {
    const fill = cssPaints(n.fills)
    if (fill !== undefined) css[n.type === 'TEXT' ? 'color' : 'background'] = fill
  }
  if ('strokes' in n && n.strokes.length) {
    const stroke = cssPaints(n.strokes)
    const w = n.strokeWeight
    if (w === figma.mixed) {
      css.borderWidth = box(
        n.strokeTopWeight,
        n.strokeRightWeight,
        n.strokeBottomWeight,
        n.strokeLeftWeight,
      )
      css.borderColor = stroke
    } else {
      css.border =
        typeof stroke === 'string' ? r2(w) + 'px solid ' + stroke : { width: r2(w), color: stroke }
    }
    if (n.strokeAlign && n.strokeAlign !== 'INSIDE') css.borderAlign = n.strokeAlign // CSS borders are always inside; CENTER/OUTSIDE change the visual size
  }
  if ('effects' in n && n.effects.length) {
    const fx = n.effects.filter((e) => e.visible !== false)
    const shadows = fx
      .filter((e) => e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW')
      .map(cssShadow)
    if (shadows.length) css[n.type === 'TEXT' ? 'textShadow' : 'boxShadow'] = shadows.join(', ')
    const blur = fx.find((e) => e.type === 'LAYER_BLUR')
    if (blur) css.filter = 'blur(' + r2(blur.radius) + 'px)'
    const bg = fx.find((e) => e.type === 'BACKGROUND_BLUR')
    if (bg) css.backdropFilter = 'blur(' + r2(bg.radius) + 'px)'
  }
  if (n.type === 'TEXT') {
    d.characters = n.characters
    const fn = n.fontName
    if (fn === figma.mixed) css.fontFamily = 'mixed'
    else fontCss(fn, css)
    css.fontSize = val(n.fontSize)
    // One layer with several styles (e.g. a bold word in a heading): list each run.
    if (fn === figma.mixed || n.fontSize === figma.mixed || n.fills === figma.mixed) {
      d.segments = n
        .getStyledTextSegments(['fontName', 'fontSize', 'fills', 'textDecoration'])
        .map((seg) => {
          const sc = fontCss(seg.fontName, { fontSize: seg.fontSize, color: cssPaints(seg.fills) })
          const deco = { UNDERLINE: 'underline', STRIKETHROUGH: 'line-through' }[seg.textDecoration]
          if (deco) sc.textDecoration = deco
          return { text: seg.characters, css: sc }
        })
    }
    const lh = n.lineHeight
    if (lh !== figma.mixed)
      css.lineHeight =
        lh.unit === 'AUTO'
          ? 'normal'
          : lh.unit === 'PIXELS'
            ? r2(lh.value) + 'px'
            : r2(lh.value) + '%'
    const ls = n.letterSpacing
    if (ls !== figma.mixed && ls.value)
      css.letterSpacing = ls.unit === 'PIXELS' ? r2(ls.value) + 'px' : r2(ls.value / 100) + 'em'
    const align = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' }[
      n.textAlignHorizontal
    ]
    if (align && align !== 'left') css.textAlign = align
    const deco = { UNDERLINE: 'underline', STRIKETHROUGH: 'line-through' }[val(n.textDecoration)]
    if (deco) css.textDecoration = deco
    const tcase = { UPPER: 'uppercase', LOWER: 'lowercase', TITLE: 'capitalize' }[val(n.textCase)]
    if (tcase) css.textTransform = tcase
  }
  d.css = css
  if (n.visible === false) d.hidden = true
  if (n.type === 'INSTANCE') {
    try {
      const main = await n.getMainComponentAsync()
      if (main) d.component = main.name
    } catch (e) {}
  }
  if (n.type === 'INSTANCE') d.properties = simpleProps(n.componentProperties)
  if ('reactions' in n && n.reactions.length) {
    d.interactions = []
    for (const r of n.reactions) {
      for (const a of r.actions || (r.action ? [r.action] : [])) {
        const it = {
          trigger: r.trigger ? r.trigger.type : '?',
          action: a.type === 'NODE' ? a.navigation : a.type,
        }
        if (a.destinationId) {
          const dest = await figma.getNodeByIdAsync(a.destinationId)
          it.destination = { id: a.destinationId, name: dest ? dest.name : '(missing)' }
        }
        if (a.url) it.url = a.url
        if (a.transition) it.transition = a.transition.type
        d.interactions.push(it)
      }
    }
  }
  const tokens = await tokensOf(n)
  if (tokens) d.tokens = tokens
  if ('children' in n) {
    d.childCount = n.children.length
    if (depth > 0) {
      d.children = []
      for (const c of n.children) d.children.push(await describe(c, depth - 1))
    }
  }
  return d
}

// ---------- live selection panel ----------
// Mirror the current selection into the plugin window so the user can grab a
// frame's name and shareable link without going through the AI. Refreshes on
// every selection change and resizes the window to fit the list.
// selectionGen guards against stale posts: SVG export is async, so a newer
// selection change may land while an older one is still exporting.
let selectionGen = 0
// shortcut: area cap (~1400x1400) stops big groups/sets from being exported on every click; raise it if real icons hit it.
const SVG_MAX_AREA = 2000000
// The UI can reopen the file-URL box after a key is saved (to correct it);
// the window height is computed here, so it tells us when that box is open.
let keyPromptOpen = false

async function postSelection() {
  const gen = ++selectionGen
  const sel = figma.currentPage.selection
  const items = []
  for (const n of sel) {
    const item = { name: n.name, type: n.type, link: nodeLink(n.id) }
    // Frames are copied as links; every other element (vectors, instances, …)
    // is copied as SVG, so pre-export it now to keep the UI copy synchronous
    // (clipboard writes must happen inside the click gesture). Skip huge
    // selections to avoid stalling on a big export the user won't copy.
    if (n.type !== 'FRAME' && sel.length <= 50 && typeof n.exportAsync === 'function') {
      if (n.type === 'SECTION' || n.width * n.height > SVG_MAX_AREA) {
        item.svgError = 'too large to copy as SVG; use download_assets'
        items.push(item)
        continue
      }
      try {
        item.svg = await n.exportAsync({ format: 'SVG_STRING' })
      } catch (e) {
        item.svgError = String((e && e.message) || e)
      }
      if (gen !== selectionGen) return // superseded by a newer selection
    }
    items.push(item)
  }
  const needsKey = keyPromptOpen || (!fileKey && items.some((it) => it.type === 'FRAME'))
  figma.ui.postMessage({ selection: items, hasKey: !!fileKey })
  // Room for: base card + filter bar (30) + optional Copy-all header (22) +
  // the paste-URL prompt when a frame needs a key (64) + up to 6 visible rows
  // (the list scrolls beyond that).
  const rows = Math.min(items.length, 6)
  const h = items.length ? 162 + (items.length > 1 ? 22 : 0) + (needsKey ? 64 : 0) + rows * 30 : 132
  figma.ui.resize(420, h + 70)
}
figma.on('selectionchange', postSelection)
figma.on('currentpagechange', postSelection)
postSelection()

// ---------- dispatch ----------

figma.ui.onmessage = async (msg) => {
  if (!msg) return
  // Control message from the UI: the user pasted the file URL to enable links.
  if (typeof msg.setFileKey === 'string') {
    setFileKey(msg.setFileKey)
    keyPromptOpen = false
    postSelection()
    return
  }
  if (msg.undo === true) {
    try {
      figma.triggerUndo()
    } catch (e) {}
    figma.ui.postMessage({ canUndo: false })
    return
  }
  if (typeof msg.keyPromptOpen === 'boolean') {
    keyPromptOpen = msg.keyPromptOpen
    postSelection()
    return
  }
  if (!msg.id || !msg.command) return
  const h = handlers[msg.command]
  // Undo point before anything that edits the file, so triggerUndo reverts
  // exactly this command (a batch counts as one).
  const mutates = !!h && READ_ONLY_CMDS.indexOf(msg.command) === -1
  if (mutates) {
    try {
      figma.commitUndo()
    } catch (e) {}
  }
  try {
    if (!h) throw new Error('unknown command: ' + msg.command)
    const result = await h(msg.params || {})
    if (mutates) figma.ui.postMessage({ canUndo: true })
    figma.ui.postMessage({ id: msg.id, result: result === undefined ? null : result })
  } catch (e) {
    if (mutates) figma.ui.postMessage({ canUndo: true }) // a failed batch may have applied earlier steps
    figma.ui.postMessage({ id: msg.id, error: String((e && e.message) || e) })
  }
}
