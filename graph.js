/**
 * Cantonese sound-map renderer.
 *
 * Builds a canvas graph where each pronunciation initial is a hub and each tone
 * becomes a smaller hub around it. Character nodes are placed in spirals so the
 * graph can show thousands of readings without hand-positioning every item.
 */
// The whole dataset (characters, initials, blocks, meta) is injected onto window
// by a separate data script that loads before this one. We read it once here.
const graphData = window.CANTONESE_GRAPH_DATA;

// Cache every DOM element we touch so we're not re-querying the document on every
// draw or filter. Grabbed once at load time since these elements never change.
const graphDom = {
  canvas: document.querySelector("#pronunciationGraph"),
  search: document.querySelector("#graphSearch"),
  clearSearch: document.querySelector("#graphClearSearch"),
  initialFilter: document.querySelector("#initialFilter"),
  toneFilter: document.querySelector("#toneFilter"),
  zoomOut: document.querySelector("#zoomOut"),
  zoomReset: document.querySelector("#zoomReset"),
  zoomIn: document.querySelector("#zoomIn"),
  nodeTotal: document.querySelector("#nodeTotal"),
  visibleTotal: document.querySelector("#visibleTotal"),
  pronunciationTotal: document.querySelector("#pronunciationTotal"),
  simplifiedExcluded: document.querySelector("#simplifiedExcluded"),
  selectedNode: document.querySelector("#selectedNode"),
  matchList: document.querySelector("#matchList"),
  loading: document.querySelector("#graphLoading"),
  rendering: document.querySelector("#graphRendering")
};

const ctx = graphDom.canvas.getContext("2d");
// The 19 Jyutping initials plus "∅" for syllables with no initial consonant
// (e.g. "aa"). The order here is deliberate — it's the order the hubs get laid
// out around the ring, so keeping related sounds adjacent makes the map readable.
const initialOrder = ["∅", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "ng", "h", "gw", "kw", "z", "c", "s", "j", "w"];
// One colour per Cantonese tone (1-6), with "?" as a fallback for unknown tones.
// These are reused everywhere a tone needs a colour: tone hubs, nodes, labels.
const toneColors = {
  "1": "#e50914",
  "2": "#e4b95f",
  "3": "#31c7d8",
  "4": "#20c997",
  "5": "#d78bff",
  "6": "#ff8a3d",
  "?": "#9a9a9a"
};

// Font stack for the Chinese glyphs drawn on the canvas. This dataset spans Unicode's
// CJK Extension blocks up to Ext I (code points past U+20000, in the supplementary
// planes), and most everyday fonts only cover the Basic block + Ext A. The browser does
// per-glyph fallback down this list, so we name fonts that DO cover the rarer extensions
// (MingLiU-ExtB / SimSun-ExtB ship on Windows; the Noto/Source Han families cover Ext
// A–B) to give those characters a chance to render instead of showing as a tofu box.
// Full coverage still depends on what's installed locally — e.g. a stock macOS has no
// Ext B font, so a handful of rare code points may still fall back to a box there.
const CJK_FONT_STACK = '"PingFang HK", "PingFang TC", "Noto Sans CJK TC", "Noto Serif CJK TC", "Source Han Sans TC", "Source Han Serif TC", "Microsoft JhengHei", "MingLiU-ExtB", "MingLiU_HKSCS-ExtB", "SimSun-ExtB", "Heiti TC", serif';

// Single source of truth for everything mutable about the graph. Kept as one
// object so the render loop and event handlers all read/write the same state.
const graphState = {
  nodes: [],            // every character node, in world coordinates
  initialHubs: [],      // the 20 big hubs (one per initial), arranged in a ring
  toneHubs: [],         // 6 smaller hubs orbiting each initial hub
  activeNodes: [],      // nodes passing the current filter/search (what we draw)
  activeNodeSet: null,  // Set mirror of activeNodes for O(1) membership; null = "all nodes active"
  nodeGrid: new Map(),  // spatial hash bucketing nodes into cells for fast hit-testing
  bounds: null,         // cached world-space bounding box of all nodes
  canvasRect: null,     // cached getBoundingClientRect of the canvas
  selected: null,       // node the user clicked (sticky)
  hovered: null,        // node under the cursor right now (transient)
  pan: { x: 0, y: 0 },  // screen-space offset applied after scaling (the camera)
  scale: 0.2,           // world->screen zoom factor; starts zoomed out
  dpr: Math.max(1, window.devicePixelRatio || 1), // device pixel ratio for crisp text
  isPanning: false,     // true while the user drags the canvas
  moved: 0,             // accumulated drag distance, used to tell a drag from a click
  lastPointer: null,    // last pointer position, for computing drag deltas
  lastHoverAt: 0,       // timestamp of last hover test, used to throttle hover work
  interacting: false,   // true during an active pan/zoom; relaxes detail for smoothness
  renderingHint: false  // whether the "Rendering map" pill is currently shown
};

const MAX_GRAPH_SEARCH_LENGTH = 64;   // cap search input length to keep filtering cheap
const GRAPH_CELL_SIZE = 210;          // world units per spatial-hash cell (see nodeGrid)
const MAX_GRAPH_DPR = 1.65;           // ceiling on DPR so huge retina canvases stay fast
const HOVER_SAMPLE_MS = 42;           // min ms between hover hit-tests (~24fps) to avoid thrash

/** Format a number with thousands separators (e.g. 12345 -> "12,345"). */
function formatNumber(value) {
  return value.toLocaleString("en-US");
}

/**
 * Wrap a function so it only fires after `delay` ms of quiet. Used so typing in
 * the search box or resizing the window doesn't trigger a filter/redraw on every
 * keystroke or pixel. Returns the debounced wrapper.
 */
function debounce(callback, delay = 120) {
  let timerId;
  return (...args) => {
    window.clearTimeout(timerId);
    timerId = window.setTimeout(() => callback(...args), delay);
  };
}

/**
 * Turn a Unicode code-point hex string into the actual character it represents.
 * The dataset stores characters as hex (e.g. "4E00") to stay compact; this is how
 * we get back the real glyph "一". Returns a single-character string.
 */
function characterFromHex(hex) {
  return String.fromCodePoint(Number.parseInt(hex, 16));
}

/**
 * Escape the five HTML-special characters so user/data text can't break out of
 * the markup we build with innerHTML. Always run this before injecting any value.
 */
function escapeHTML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/** The node's English meaning, or a friendly placeholder when Unihan has none. */
function definitionText(node) {
  return node.definition || "No English meaning listed in Unihan.";
}

/**
 * A definition trimmed to `maxLength` characters with an ellipsis, for tight spots
 * like canvas labels and match pills where the full meaning won't fit.
 */
function shortDefinition(node, maxLength = 82) {
  const text = definitionText(node);
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1).trim()}…`;
}

/**
 * Clean up raw search-box text before we match on it: strip control characters,
 * cap the length, trim whitespace, and lowercase it. Returns the safe query string.
 */
function sanitiseGraphSearch(rawValue) {
  return String(rawValue ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .slice(0, MAX_GRAPH_SEARCH_LENGTH)
    .trim()
    .toLowerCase();
}

/**
 * Build one lowercase haystack string per node bundling everything worth searching
 * (the glyph, all readings, initial, tone, code point, block, meaning). Computed
 * once at parse time and stored on the node so filtering is just a substring check.
 */
function nodeSearchText(node) {
  return `${node.char} ${node.readings} ${node.primary} ${node.initial} tone ${node.tone} U+${node.hex} ${node.blockName} ${node.definition}`.toLowerCase();
}

// --- Spatial hash ------------------------------------------------------------
// With thousands of nodes, scanning all of them on every hover/click would be too
// slow. Instead we bucket nodes into a coarse grid of GRAPH_CELL_SIZE-wide cells
// (in world units) so a hit-test only looks at the handful of cells nearby.

/** Snap a world coordinate down to its grid cell index. */
function gridCoordinate(value) {
  return Math.floor(value / GRAPH_CELL_SIZE);
}

/** Build the "cellX:cellY" map key for the cell containing world point (x, y). */
function gridKeyFromCoordinates(x, y) {
  return `${gridCoordinate(x)}:${gridCoordinate(y)}`;
}

/**
 * Rebuild the spatial hash from scratch for the given nodes. Called once after
 * parsing; each cell key maps to an array of the nodes that fall inside it.
 */
function rebuildNodeGrid(nodes) {
  graphState.nodeGrid.clear();
  for (const node of nodes) {
    const key = gridKeyFromCoordinates(node.x, node.y);
    const bucket = graphState.nodeGrid.get(key) || [];
    bucket.push(node);
    graphState.nodeGrid.set(key, bucket);
  }
}

/**
 * Return the nodes that *might* fall inside the given world-space rectangle, used
 * by both hit-testing and culling. Below ~1400 active nodes the grid isn't worth
 * it, so we just hand back the whole active list. Above that we walk only the grid
 * cells the rect overlaps and collect nodes that are currently active.
 * Note: this over-returns (whole cells), so callers still do a precise check.
 */
function candidateNodesInWorldRect(minX, minY, maxX, maxY) {
  if (graphState.activeNodes.length < 1400) {
    return graphState.activeNodes;
  }

  const candidates = [];
  const activeSet = graphState.activeNodeSet;
  // Sweep every grid cell touched by the query rectangle.
  for (let gridX = gridCoordinate(minX); gridX <= gridCoordinate(maxX); gridX += 1) {
    for (let gridY = gridCoordinate(minY); gridY <= gridCoordinate(maxY); gridY += 1) {
      const bucket = graphState.nodeGrid.get(`${gridX}:${gridY}`);
      if (!bucket) {
        continue; // no nodes in this cell
      }
      for (const node of bucket) {
        // activeSet === null means "no filter applied", so every node counts.
        if (!activeSet || activeSet.has(node)) {
          candidates.push(node);
        }
      }
    }
  }
  return candidates;
}

/**
 * The active nodes currently inside the viewport (plus a small world-space margin
 * so nodes near the edge don't pop). This is the cull step that keeps the draw
 * loop drawing only what's on screen. Returns a filtered node array.
 */
function visibleActiveNodes(margin = 36) {
  const bounds = screenWorldBounds(margin);
  const candidates = candidateNodesInWorldRect(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY);
  return candidates.filter((node) => (
    node.x >= bounds.minX &&
    node.x <= bounds.maxX &&
    node.y >= bounds.minY &&
    node.y <= bounds.maxY
  ));
}

/**
 * Turn the flat dataset into positioned nodes and hubs. This is where the whole
 * "sound map" layout is decided:
 *   1. Each initial becomes a big hub placed evenly around a large ring.
 *   2. Each initial gets 6 tone hubs fanned out just past it.
 *   3. Every character is dropped into its (initial, tone) group and spiralled
 *      outward from that tone hub.
 * No parameters / no return — it populates graphState (nodes, hubs, bounds, grid).
 */
function parseGraphData() {
  const grouped = new Map();
  // Skip any initial the dataset has zero characters for, so we don't draw empty hubs.
  const initials = initialOrder.filter((initial) => graphData.initials[initial]);
  const graphRadius = 1900; // distance (world units) of each initial hub from centre
  const toneRadius = 420;   // distance of each tone hub from its parent initial hub

  initials.forEach((initial, index) => {
    // Spread initials evenly around a full circle. The "- PI/2" rotates the ring
    // so the first initial sits at the top (12 o'clock) instead of the right.
    const angle = (Math.PI * 2 * index) / initials.length - Math.PI / 2;
    // Place the hub on the ring: polar (angle, graphRadius) -> Cartesian (x, y),
    // centred on the world origin (0, 0).
    const hub = {
      type: "initial",
      initial,
      count: graphData.initials[initial],
      x: Math.cos(angle) * graphRadius,
      y: Math.sin(angle) * graphRadius
    };
    graphState.initialHubs.push(hub);

    // Fan the 6 tone hubs out around the initial hub. We offset each tone's angle
    // from the initial's own angle so the fan points outward from the centre.
    // (tone - 3.5) centres the spread on tones 3/4 and gives a symmetric range of
    // -2.5..+2.5; dividing by 9 keeps the total fan to a modest arc (~±0.87 rad).
    for (let tone = 1; tone <= 6; tone += 1) {
      const toneAngle = angle + ((tone - 3.5) * Math.PI) / 9;
      const key = `${initial}:${tone}`;
      const toneHub = {
        type: "tone",
        initial,
        tone: String(tone),
        initialHub: hub, // back-reference so we can draw the connecting spoke later
        // Offset from the parent hub by toneRadius in the toneAngle direction.
        x: hub.x + Math.cos(toneAngle) * toneRadius,
        y: hub.y + Math.sin(toneAngle) * toneRadius,
        count: 0 // filled in once we've bucketed the characters
      };
      graphState.toneHubs.push(toneHub);
      // Stash the hub plus an empty list we'll fill with this group's characters.
      grouped.set(key, { hub: toneHub, entries: [] });
    }
  });

  // Bucket every character into its (initial, tone) group. Each dataset row is a
  // compact array; we destructure it into named fields here. If a character's
  // initial somehow has no group, fall back to the "∅" (no-initial) group.
  for (const entry of graphData.chars) {
    const [hex, readings, initial, tone, block, hasSimplifiedVariant, definition = ""] = entry;
    const group = grouped.get(`${initial}:${tone}`) || grouped.get(`∅:${tone}`);
    group.entries.push({ hex, readings, initial, tone, block, hasSimplifiedVariant, definition });
  }

  const nodes = [];
  for (const group of grouped.values()) {
    group.hub.count = group.entries.length; // remember the size for the hub label
    // Pack big clusters a little tighter so they don't sprawl over their neighbours.
    const density = group.entries.length > 520 ? 6.2 : 7.3;

    group.entries.forEach((entry, index) => {
      // Golden-angle spacing gives each tone cluster an even, natural spread.
      // 2.39996... rad is the golden angle (≈137.5°); stepping by it each time is
      // the classic sunflower-seed / phyllotaxis trick that avoids the spokes and
      // gaps you'd get from a fixed angle. The "+ tone * 0.23" nudges each tone's
      // spiral to a slightly different starting rotation so neighbouring clusters
      // don't line up identically.
      const spiralAngle = index * 2.399963229728653 + Number(entry.tone) * 0.23;
      // radius grows with sqrt(index) so the disc fills at constant area density
      // (twice the points => sqrt(2)× the radius), keeping the cluster evenly packed
      // rather than crowded in the middle. The 14 is a small inner gap from the hub.
      const radius = 14 + Math.sqrt(index) * density;
      const hex = entry.hex.toUpperCase();
      const readings = entry.readings;
      const primary = readings.split(/\s+/)[0]; // first/main reading when a char has several
      const node = {
        ...entry,
        hex,
        readings,
        primary,
        char: characterFromHex(hex),
        blockName: graphData.blocks[entry.block] || entry.block, // human-readable Unicode block
        // Polar -> Cartesian: place the node at (angle, radius) around its tone hub.
        x: group.hub.x + Math.cos(spiralAngle) * radius,
        y: group.hub.y + Math.sin(spiralAngle) * radius
      };
      node.searchText = nodeSearchText(node); // precompute once for fast searching
      nodes.push(node);
    });
  }

  // Commit the finished layout into shared state and prep the lookup structures.
  graphState.nodes = nodes;
  graphState.activeNodes = nodes;
  graphState.activeNodeSet = null;
  graphState.bounds = calculateGraphBounds(nodes);
  rebuildNodeGrid(nodes);
}

/**
 * Fill the "initial" filter dropdown with an "All initials" option plus one entry
 * per initial that actually has characters, each showing its character count.
 */
function populateControls() {
  const options = [
    ["all", "All initials"],
    ...initialOrder.filter((initial) => graphData.initials[initial]).map((initial) => [initial, `${initial} (${formatNumber(graphData.initials[initial])})`])
  ];

  graphDom.initialFilter.replaceChildren(
    ...options.map(([value, label]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      return option;
    })
  );
}

/**
 * Match the canvas's backing-store resolution to its CSS size times the device
 * pixel ratio, so text and circles stay crisp on retina displays without us having
 * to multiply every coordinate by the DPR. On the very first sizing we also fit the
 * whole graph into view. Called on load and (debounced) on window resize.
 */
function resizeCanvas() {
  const rect = graphDom.canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    return; // canvas is hidden / not laid out yet; nothing to size
  }
  graphState.canvasRect = rect;
  graphState.dpr = graphDevicePixelRatio(rect);
  // Backing store is sized in physical pixels...
  graphDom.canvas.width = Math.floor(rect.width * graphState.dpr);
  graphDom.canvas.height = Math.floor(rect.height * graphState.dpr);
  // ...while CSS keeps it at the logical (layout) size.
  graphDom.canvas.style.width = `${rect.width}px`;
  graphDom.canvas.style.height = `${rect.height}px`;
  // Pre-scale the context by DPR so the rest of the code can draw in CSS pixels.
  ctx.setTransform(graphState.dpr, 0, 0, graphState.dpr, 0, 0);
  if (!graphState.hasFit) {
    fitGraph();
    graphState.hasFit = true;
  }
  queueDraw();
}

/**
 * Reset the camera so the entire graph fits on screen and is centred. Picks the
 * scale that makes the graph's bounding box fit both axes (with a 70px padding,
 * 35 each side) and centres the pan on the middle of that box. Also the "reset
 * zoom" handler. The 0.23 cap stops a small/empty graph from zooming in absurdly.
 */
function fitGraph() {
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  const bounds = graphBounds();
  // Scale needed to fit the box on each axis; take the smaller so nothing clips.
  const scaleX = (rect.width - 70) / (bounds.maxX - bounds.minX);
  const scaleY = (rect.height - 70) / (bounds.maxY - bounds.minY);
  graphState.scale = Math.min(scaleX, scaleY, 0.23);
  // Pan so the box centre lands at the canvas centre: screen = world*scale + pan,
  // solved for pan with screen = canvasCentre and world = boxCentre.
  graphState.pan.x = rect.width / 2 - ((bounds.minX + bounds.maxX) / 2) * graphState.scale;
  graphState.pan.y = rect.height / 2 - ((bounds.minY + bounds.maxY) / 2) * graphState.scale;
  clampPan();
}

/** The cached world-space bounding box, recomputing it only if not yet cached. */
function graphBounds() {
  return graphState.bounds || calculateGraphBounds(graphState.nodes);
}

/**
 * Compute the tightest world-space rectangle containing every node (its min/max
 * x and y). Falls back to a tiny box when there are no nodes so callers don't
 * divide by zero. Returns { minX, maxX, minY, maxY }.
 */
function calculateGraphBounds(nodes) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    maxX = Math.max(maxX, node.x);
    minY = Math.min(minY, node.y);
    maxY = Math.max(maxY, node.y);
  }
  if (!nodes.length) {
    return { minX: -1, maxX: 1, minY: -1, maxY: 1 };
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Choose a device pixel ratio to render at. We honour the real DPR but clamp it,
 * and clamp harder for large canvases (over ~900k px²), because filling millions
 * of physical pixels every frame gets expensive — a small loss of sharpness is a
 * fair trade for a smooth framerate. Returns the DPR to use.
 */
function graphDevicePixelRatio(rect) {
  const rawDpr = Math.max(1, window.devicePixelRatio || 1);
  const canvasArea = rect.width * rect.height;
  const areaCap = canvasArea > 900000 ? 1.45 : MAX_GRAPH_DPR;
  return Math.min(rawDpr, areaCap);
}

// --- Coordinate transforms ---------------------------------------------------
// Nodes live in fixed "world" coordinates from the layout. The camera is just a
// scale (zoom) plus a pan (offset): screen = world * scale + pan. These two
// helpers convert each way and are the inverse of each other.

/**
 * Keep the camera from drifting off into empty space. The graph's bounding box may
 * never be dragged (or zoomed) entirely out of the viewport: at most PAN_MARGIN px
 * of empty space is allowed past any edge.
 *   - When the graph is larger than the viewport on an axis, the pan is clamped so
 *     the box always covers the screen (you can't pan past its edges into the void).
 *   - When the graph is smaller than the viewport, it's locked to the centre so it
 *     can't be flung off-screen at all.
 * Mutates graphState.pan in place. Call after any pan or zoom.
 */
const PAN_MARGIN = 140;

function clampPanAxis(pan, viewport, minWorld, maxWorld, scale) {
  // Allowed pan range derived from screen = world*scale + pan:
  //   lo keeps the far edge from pulling inside the viewport,
  //   hi keeps the near edge from pulling inside the viewport.
  const lo = viewport - PAN_MARGIN - maxWorld * scale;
  const hi = PAN_MARGIN - minWorld * scale;
  if (lo <= hi) {
    return Math.min(hi, Math.max(lo, pan)); // graph spans the viewport: clamp within
  }
  return (lo + hi) / 2; // graph smaller than viewport: pin to centre
}

function clampPan() {
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  const bounds = graphBounds();
  graphState.pan.x = clampPanAxis(graphState.pan.x, rect.width, bounds.minX, bounds.maxX, graphState.scale);
  graphState.pan.y = clampPanAxis(graphState.pan.y, rect.height, bounds.minY, bounds.maxY, graphState.scale);
}

/** World coordinates -> on-screen (CSS-pixel) coordinates. */
function worldToScreen(x, y) {
  return {
    x: x * graphState.scale + graphState.pan.x,
    y: y * graphState.scale + graphState.pan.y
  };
}

/** Screen (CSS-pixel) coordinates -> world coordinates (inverse of worldToScreen). */
function screenToWorld(x, y) {
  return {
    x: (x - graphState.pan.x) / graphState.scale,
    y: (y - graphState.pan.y) / graphState.scale
  };
}

/** True if a *screen-space* point is within `margin` px of the visible canvas. */
function isOnscreen(point, margin = 40) {
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  return point.x > -margin && point.y > -margin && point.x < rect.width + margin && point.y < rect.height + margin;
}

/**
 * The world-space rectangle currently visible on screen (the viewport, projected
 * back into world coordinates), optionally grown by `margin` screen px. Used to
 * cull off-screen nodes. We min/max the two corners because a flipped/odd transform
 * could otherwise put them in the wrong order. Returns { minX, maxX, minY, maxY }.
 */
function screenWorldBounds(margin = 0) {
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  const topLeft = screenToWorld(-margin, -margin);
  const bottomRight = screenToWorld(rect.width + margin, rect.height + margin);
  return {
    minX: Math.min(topLeft.x, bottomRight.x),
    maxX: Math.max(topLeft.x, bottomRight.x),
    minY: Math.min(topLeft.y, bottomRight.y),
    maxY: Math.max(topLeft.y, bottomRight.y)
  };
}

/** Snapshot the three live controls (search text, initial, tone) into one object. */
function activeFilters() {
  return {
    query: sanitiseGraphSearch(graphDom.search.value),
    initial: graphDom.initialFilter.value,
    tone: graphDom.toneFilter.value
  };
}

/**
 * Recompute which nodes are "active" from the current filters and search, then
 * refresh the count, match list, and canvas. A node survives only if it matches
 * the chosen initial AND tone AND the search query (when there is one).
 */
function filterNodes() {
  const { query, initial, tone } = activeFilters();
  // If the query looks like a code point ("4e00" or "u+4e00"), pull out the hex so
  // we can match it against node.hex directly as well as the general text search.
  const hexQuery = query.match(/^(?:u\+)?([0-9a-f]{4,6})$/i)?.[1]?.toUpperCase();

  graphState.activeNodes = graphState.nodes.filter((node) => {
    if (initial !== "all" && node.initial !== initial) {
      return false; // wrong initial
    }
    if (tone !== "all" && node.tone !== tone) {
      return false; // wrong tone
    }
    if (!query) {
      return true; // passed the dropdowns and there's nothing to search
    }
    if (hexQuery && node.hex.includes(hexQuery)) {
      return true; // matched as a Unicode code point
    }
    return node.searchText.includes(query); // fall back to the precomputed haystack
  });
  // Keep a Set for fast "is this node active?" lookups during hit-testing. When
  // nothing is filtered out we leave it null as a shortcut meaning "all active".
  graphState.activeNodeSet = graphState.activeNodes.length === graphState.nodes.length
    ? null
    : new Set(graphState.activeNodes);

  buildDotLayer(); // re-rasterise the cached dot bitmap for the new active set
  graphDom.visibleTotal.textContent = formatNumber(graphState.activeNodes.length);
  renderMatches();
  queueDraw();
}

/** Empty the search box, re-filter, and put the cursor back for the next query. */
function clearSearch() {
  graphDom.search.value = "";
  filterNodes();
  graphDom.search.focus();
}

/**
 * Schedule a redraw on the next animation frame, coalescing many requests into
 * one. The graphState.frame guard means calling this ten times before the next
 * frame still only draws once. This is the single entry point for "redraw".
 */
function queueDraw() {
  // All draw requests are batched into one animation frame, which keeps panning,
  // hover updates, and filter changes smooth on dense graph views.
  if (graphState.frame) {
    return;
  }
  graphState.frame = requestAnimationFrame(() => {
    graphState.frame = null;
    draw();
  });
}

/**
 * Paint one full frame: clear to the near-black background, then draw the hubs,
 * then the character nodes, then the selection/hover ring on top. Order matters
 * so nodes sit above hub spokes and the highlight sits above everything.
 */
function draw() {
  // Reuse the cached rect rather than calling getBoundingClientRect() every frame —
  // that call forces a synchronous layout, which adds up during continuous zoom/pan.
  // The rect is refreshed on resize and on pointer interactions, so it stays current.
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  graphState.canvasRect = rect;
  // Re-assert the DPR transform every frame (other code may have changed it).
  ctx.setTransform(graphState.dpr, 0, 0, graphState.dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  ctx.fillStyle = "#080808";
  ctx.fillRect(0, 0, rect.width, rect.height);

  drawHubs();
  drawNodes();
  drawSelected();
}

/**
 * Draw the structural layer: faint spokes from each initial hub to its tone hubs,
 * the red initial hubs with their label and count, and the coloured tone-hub rings.
 * Everything is culled with isOnscreen() and empty tone hubs are skipped.
 */
function drawHubs() {
  ctx.lineWidth = 1;

  // Spokes: a thin line from each initial hub out to each of its tone hubs.
  for (const toneHub of graphState.toneHubs) {
    const initialHub = toneHub.initialHub;
    if (!initialHub || toneHub.count === 0) {
      continue; // don't draw spokes to empty tone groups
    }
    const from = worldToScreen(initialHub.x, initialHub.y);
    const to = worldToScreen(toneHub.x, toneHub.y);
    // Skip the line entirely if neither endpoint is anywhere near the viewport.
    if (!isOnscreen(from, 140) && !isOnscreen(to, 140)) {
      continue;
    }
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }

  // Initial hubs: filled red circles with the initial's letter and its total count.
  for (const hub of graphState.initialHubs) {
    const point = worldToScreen(hub.x, hub.y);
    if (!isOnscreen(point, 110)) {
      continue;
    }
    ctx.fillStyle = "rgba(229, 9, 20, 0.88)";
    ctx.beginPath();
    // Radius scales with zoom (24 * scale) but never shrinks below 11px so hubs
    // stay clickable/visible even when fully zoomed out.
    ctx.arc(point.x, point.y, Math.max(11, 24 * graphState.scale), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = "800 16px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(hub.initial, point.x, point.y);
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.font = "700 11px Inter, system-ui, sans-serif";
    ctx.fillText(formatNumber(hub.count), point.x, point.y + 24); // count sits just below
  }

  // Tone hubs: small rings outlined in the tone's colour, labelled with the tone
  // number once we're zoomed in enough for the text to be legible.
  for (const hub of graphState.toneHubs) {
    if (hub.count === 0) {
      continue; // nothing in this tone group, so don't draw its hub
    }
    const point = worldToScreen(hub.x, hub.y);
    if (!isOnscreen(point, 80)) {
      continue;
    }
    ctx.strokeStyle = toneColors[hub.tone];
    ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(8, 19 * graphState.scale), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Only label tone hubs past a zoom threshold to avoid clutter when zoomed out.
    if (graphState.scale > 0.23) {
      ctx.fillStyle = "#f7f2e8";
      ctx.font = "800 11px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(hub.tone, point.x, point.y);
    }
  }
}

// --- Dot layer (offscreen cache) ---------------------------------------------
// A pre-rendered bitmap of every active node as a coloured dot, spanning the full
// graph bounds. Rebuilt only when the active set changes (filter/search), then blitted
// each frame in dot mode so zoomed-out pan/zoom costs one drawImage instead of 25k arcs.
const dotLayer = {
  canvas: null,    // the offscreen <canvas>
  ctx: null,       // its 2D context
  layerScale: 1,   // world-units -> layer-pixels factor used when it was rendered
  originX: 0,      // world x that maps to the layer's left edge
  originY: 0       // world y that maps to the layer's top edge
};

// Cap the offscreen bitmap's longest side so memory stays bounded (~a few MB) even
// though the graph world is thousands of units across.
const MAX_DOT_LAYER_SIDE = 2600;

/**
 * (Re)render the offscreen dot bitmap from the current active nodes. Sized to the full
 * graph bounds (constant) so the blit maths in drawNodes never changes; only the dots
 * that are currently active get painted. Cheap enough to call on every filter change
 * because it runs once, not per frame.
 */
function buildDotLayer() {
  const bounds = graphBounds();
  const pad = 40; // world-unit padding so edge dots aren't clipped at the bitmap border
  const worldWidth = Math.max(1, bounds.maxX - bounds.minX) + pad * 2;
  const worldHeight = Math.max(1, bounds.maxY - bounds.minY) + pad * 2;
  // Render a touch sharper than the dot/text threshold (0.46) so dots stay crisp right
  // up to the zoom where we hand off to live glyphs, but never exceed the side cap.
  const layerScale = Math.min(0.62, MAX_DOT_LAYER_SIDE / Math.max(worldWidth, worldHeight));

  if (!dotLayer.canvas) {
    dotLayer.canvas = document.createElement("canvas");
    dotLayer.ctx = dotLayer.canvas.getContext("2d");
  }
  dotLayer.originX = bounds.minX - pad;
  dotLayer.originY = bounds.minY - pad;
  dotLayer.layerScale = layerScale;
  dotLayer.canvas.width = Math.ceil(worldWidth * layerScale);
  dotLayer.canvas.height = Math.ceil(worldHeight * layerScale);

  const lctx = dotLayer.ctx;
  lctx.setTransform(1, 0, 0, 1, 0, 0);
  lctx.clearRect(0, 0, dotLayer.canvas.width, dotLayer.canvas.height);

  const radius = Math.max(1.5, Math.min(4.5, 8 * layerScale));
  // Bucket by colour so the whole layer is just a handful of fill() calls.
  const nodesByColor = new Map();
  for (const node of graphState.activeNodes) {
    const color = toneColors[node.tone] || "#aaa";
    let bucket = nodesByColor.get(color);
    if (!bucket) {
      bucket = [];
      nodesByColor.set(color, bucket);
    }
    bucket.push(node);
  }
  for (const [color, bucket] of nodesByColor) {
    lctx.fillStyle = color;
    lctx.beginPath();
    for (const node of bucket) {
      const px = (node.x - dotLayer.originX) * layerScale;
      const py = (node.y - dotLayer.originY) * layerScale;
      lctx.moveTo(px + radius, py);
      lctx.arc(px, py, radius, 0, Math.PI * 2);
    }
    lctx.fill();
  }
}

/**
 * Draw the character nodes. The level of detail depends on zoom: zoomed out, each
 * node is a tiny coloured dot; zoomed in, it becomes the actual glyph, and zoomed
 * in further it gains its reading (and, when hovered/selected, a snippet of meaning).
 * Only on-screen active nodes are drawn, via visibleActiveNodes().
 */
// Adaptive level-of-detail budgets: the max number of on-screen glyphs we'll rasterise
// as real characters before falling back to the cheap dot bitmap. CJK fillText is far too
// expensive to do thousands of times on EVERY frame, so the budget changes with what the
// user is doing:
//   - while actively panning/zooming we keep it low so the motion stays at 60fps;
//   - once the view settles we raise it a lot, because that detailed frame is drawn once
//     (not per frame), so we can afford to fill in far more of the characters in view.
// Either way only the nodes inside the viewport are ever considered (see visibleActiveNodes),
// so as the user zooms in, fewer characters fall on screen and they resolve into glyphs.
const GLYPH_BUDGET_MOVING = 500;   // during an active pan/zoom gesture
const GLYPH_BUDGET_SETTLED = 1600; // once the view has come to rest

// How long after the last pan/zoom input we consider the view "settled" and do the
// higher-detail glyph pass.
const INTERACTION_SETTLE_MS = 140;

/**
 * Mark the view as actively changing and (re)arm the settle timer. While interacting we
 * render at the cheaper moving budget; INTERACTION_SETTLE_MS after the last input the
 * timer flips us back to the settled budget and redraws, filling in the visible glyphs.
 */
const settleInteraction = debounce(() => {
  graphState.interacting = false;
  queueDraw();
}, INTERACTION_SETTLE_MS);

function markInteracting() {
  graphState.interacting = true;
  settleInteraction();
}

/**
 * Blit the pre-rendered dot bitmap with the current camera transform — a single
 * drawImage, constant cost regardless of node count. Used both when fully zoomed out
 * and as the fallback when a cluster has too many glyphs to draw smoothly.
 */
function blitDotLayer() {
  if (!dotLayer.canvas) {
    return;
  }
  const topLeft = worldToScreen(dotLayer.originX, dotLayer.originY);
  const screenWidth = (dotLayer.canvas.width / dotLayer.layerScale) * graphState.scale;
  const screenHeight = (dotLayer.canvas.height / dotLayer.layerScale) * graphState.scale;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "low";
  ctx.drawImage(dotLayer.canvas, topLeft.x, topLeft.y, screenWidth, screenHeight);
}

/** Draw the white highlight dot for the selected/hovered node (dot/fallback mode). */
function drawHighlightDot() {
  const highlight = graphState.selected || graphState.hovered;
  if (!highlight) {
    return;
  }
  const point = worldToScreen(highlight.x, highlight.y);
  if (!isOnscreen(point, 28)) {
    return;
  }
  const radius = Math.max(1.25, Math.min(4.5, 8 * graphState.scale)) * 2.2;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draw crisp, live dots for the given (already viewport-culled) nodes, batched into one
 * path per tone colour. Used when we're zoomed in past the cached bitmap's native
 * resolution but there are still too many characters on screen to draw as glyphs — the
 * bitmap would look like blurry blocks at that magnification, whereas a few thousand
 * vector dots stay sharp and are cheap because they're batched and viewport-limited.
 */
function drawDotsLive(nodes) {
  const radius = Math.max(1.25, Math.min(4.5, 8 * graphState.scale));
  const pointsByColor = new Map();
  let highlightPoint = null;
  for (const node of nodes) {
    const point = worldToScreen(node.x, node.y);
    if (!isOnscreen(point, 28)) {
      continue;
    }
    if (graphState.selected === node || graphState.hovered === node) {
      highlightPoint = point;
      continue;
    }
    const color = toneColors[node.tone] || "#aaa";
    let bucket = pointsByColor.get(color);
    if (!bucket) {
      bucket = [];
      pointsByColor.set(color, bucket);
    }
    bucket.push(point);
  }
  for (const [color, points] of pointsByColor) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const point of points) {
      ctx.moveTo(point.x + radius, point.y);
      ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  if (highlightPoint) {
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(highlightPoint.x, highlightPoint.y, radius * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Show or hide the small "Rendering map" pill (bottom-right of the canvas). It's shown
 * whenever the current frame is drawing dots instead of characters while zoomed in, so
 * the user understands the blur is the characters loading in — not a glitch. We only
 * touch the DOM when the state actually flips, to keep the draw loop allocation-free.
 */
function setRenderingHint(active) {
  if (graphState.renderingHint === active) {
    return;
  }
  graphState.renderingHint = active;
  if (graphDom.rendering) {
    graphDom.rendering.classList.toggle("is-visible", active);
  }
}

function drawNodes() {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Tier 1 — at or below the cached bitmap's own resolution (i.e. zoomed out): blit the
  // bitmap. It's drawn at <=1:1 here so it stays crisp, and it's a single constant-cost
  // drawImage over all ~25k nodes. We deliberately DON'T compute the visible-node list at
  // this zoom — it would be nearly every node and allocating that array per frame is a cost.
  if (graphState.scale <= dotLayer.layerScale) {
    setRenderingHint(false); // zoomed-out overview is the normal dot map, not "loading"
    blitDotLayer();
    drawHighlightDot();
    return;
  }

  // Past the bitmap's native resolution, blitting it would just show blurry upscaled
  // blocks — so from here we render live from the viewport. visibleActiveNodes() tracks
  // exactly where the camera is and returns only the characters inside the current view,
  // so panning/zooming continuously changes which characters are candidates.
  const visible = visibleActiveNodes(34);

  // Tier 2 — too many characters on screen to rasterise as glyphs right now: draw crisp
  // live dots for just the visible nodes (sharp at any zoom, cheap because batched + culled).
  // The budget is adaptive: low while actively panning/zooming so motion stays at 60fps,
  // then much higher once the view settles, because that detailed frame is drawn only once.
  // As the user keeps zooming in, fewer nodes fall in view until they all become glyphs.
  const glyphBudget = graphState.interacting ? GLYPH_BUDGET_MOVING : GLYPH_BUDGET_SETTLED;
  if (visible.length > glyphBudget) {
    setRenderingHint(true); // dots now; characters will resolve in once it settles / zooms
    drawDotsLive(visible);
    return;
  }

  // Tier 3 — few enough on screen: draw the actual characters for everything in view.
  setRenderingHint(false); // glyphs are being drawn — the map is fully rendered

  const drawReading = graphState.scale > 1.04; // past this zoom, show the Jyutping too
  const glyphPx = Math.max(12, 27 * graphState.scale);
  // Build the two font strings once per frame instead of re-parsing ctx.font per node
  // (font string assignment forces a parse — a real cost across hundreds of glyphs).
  const normalFont = `650 ${glyphPx}px ${CJK_FONT_STACK}`;
  const boldFont = `800 ${glyphPx}px ${CJK_FONT_STACK}`;
  const labelAll = graphState.activeNodes.length < 420;

  ctx.font = normalFont;
  let currentFont = normalFont;

  for (const node of visible) {
    const point = worldToScreen(node.x, node.y);
    if (!isOnscreen(point, 28)) {
      continue; // belt-and-braces cull in case the world-margin let an edge node through
    }

    const isHighlighted = graphState.selected === node || graphState.hovered === node;
    // Highlighted nodes go white; otherwise they take their tone's colour.
    ctx.fillStyle = isHighlighted ? "#fff" : toneColors[node.tone] || "#aaa";

    // Only touch ctx.font when the weight actually changes (i.e. the rare highlight).
    const wantFont = isHighlighted ? boldFont : normalFont;
    if (wantFont !== currentFont) {
      ctx.font = wantFont;
      currentFont = wantFont;
    }
    ctx.fillText(node.char, point.x, point.y);

    // Show readings only when zoomed in AND either this node is highlighted or the
    // active set is small enough (<420) that labelling everything won't be a mess.
    if (drawReading && (isHighlighted || labelAll)) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.76)";
      ctx.font = "700 10px Inter, system-ui, sans-serif";
      ctx.fillText(node.primary, point.x, point.y + 17); // reading sits below the glyph
      if (isHighlighted) {
        // Highlighted node also gets a short meaning under the reading.
        ctx.fillStyle = "rgba(255, 255, 255, 0.66)";
        ctx.font = "650 9px Inter, system-ui, sans-serif";
        ctx.fillText(shortDefinition(node, 32), point.x, point.y + 31);
      }
      ctx.font = currentFont; // restore the glyph font for the next node
    }
  }
}

/**
 * Draw the white highlight ring around whatever is currently selected (or just
 * hovered, if nothing is selected). Drawn last so it sits above all nodes.
 */
function drawSelected() {
  const node = graphState.selected || graphState.hovered;
  if (!node) {
    return; // nothing to highlight
  }
  const point = worldToScreen(node.x, node.y);
  if (!isOnscreen(point, 80)) {
    return;
  }
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(point.x, point.y, Math.max(14, 22 * graphState.scale), 0, Math.PI * 2);
  ctx.stroke();
}

/**
 * Hit-test: given a point in screen pixels, find the closest node within a small
 * pick radius, or null if nothing is close enough. We work in world space so the
 * pick radius feels the same at any zoom: 24/scale grows the world threshold as we
 * zoom out (with a 22-unit floor). Distances are compared squared to skip sqrt.
 */
function nearestNode(screenX, screenY) {
  const world = screenToWorld(screenX, screenY);
  const threshold = Math.max(24 / graphState.scale, 22);
  let best = null;
  let bestDistance = threshold * threshold; // squared, to match dx*dx + dy*dy below
  // Only consider nodes in the grid cells around the cursor, not all of them.
  const candidates = candidateNodesInWorldRect(
    world.x - threshold,
    world.y - threshold,
    world.x + threshold,
    world.y + threshold
  );

  for (const node of candidates) {
    const dx = node.x - world.x;
    const dy = node.y - world.y;
    const distance = dx * dx + dy * dy; // squared distance, no sqrt needed
    if (distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Make `node` the selected node and rebuild the side-panel detail card for it
 * (character, meaning, Jyutping, code point, initial, tone, block, copy button).
 * Passing null clears the selection back to the empty-state prompt. Triggers a redraw.
 */
function selectNode(node) {
  graphState.selected = node;
  if (!node) {
    graphDom.selectedNode.innerHTML = '<span class="empty-state">Select any graph node.</span>';
    queueDraw();
    return;
  }

  graphDom.selectedNode.innerHTML = `
    <div class="selected-character">${escapeHTML(node.char)}</div>
    <p class="selected-meaning">${escapeHTML(definitionText(node))}</p>
    <dl class="selected-details">
      <div><dt>Jyutping</dt><dd>${escapeHTML(node.readings)}</dd></div>
      <div><dt>Unicode</dt><dd>U+${escapeHTML(node.hex)}</dd></div>
      <div><dt>Initial</dt><dd>${escapeHTML(node.initial)}</dd></div>
      <div><dt>Tone</dt><dd>${escapeHTML(node.tone)}</dd></div>
      <div><dt>Block</dt><dd>${escapeHTML(node.blockName)}</dd></div>
    </dl>
    <button id="copySelectedGraphNode" class="primary-action graph-copy" type="button">Copy Character</button>
  `;

  // The copy button is freshly created above, so wire its click handler each time.
  document.querySelector("#copySelectedGraphNode").addEventListener("click", async () => {
    await copyText(node.char);
    document.querySelector("#copySelectedGraphNode").textContent = "Copied";
  });
  queueDraw();
}

/**
 * Copy text to the clipboard. Uses the async Clipboard API when available and
 * falls back to the old hidden-textarea + execCommand("copy") trick for browsers
 * (or insecure contexts) where the modern API is blocked.
 */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
  }
}

/**
 * Rebuild the side-panel list of match "pills" from the active nodes (capped at
 * 28 so the list stays short and fast). Clicking a pill selects that node and
 * pans/zooms the camera to it.
 */
function renderMatches() {
  const matches = graphState.activeNodes.slice(0, 28);
  if (!matches.length) {
    graphDom.matchList.innerHTML = '<span class="empty-state">No matches.</span>';
    return;
  }

  graphDom.matchList.replaceChildren(
    ...matches.map((node) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "match-pill";
      button.innerHTML = `
        <span>${escapeHTML(node.char)}</span>
        <strong>${escapeHTML(node.primary)}</strong>
        <small>${escapeHTML(shortDefinition(node, 64))}</small>
      `;
      button.addEventListener("click", () => {
        selectNode(node);
        centerNode(node, 1.1);
      });
      return button;
    })
  );
}

/**
 * Move the camera so `node` sits at the centre of the canvas, optionally changing
 * the zoom to `targetScale` (clamped to 0.12-2.8). Same pan-centring maths as
 * fitGraph, but aimed at a single node. Used when a match pill is clicked.
 */
function centerNode(node, targetScale = graphState.scale) {
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  graphState.scale = Math.max(0.12, Math.min(2.8, targetScale));
  graphState.pan.x = rect.width / 2 - node.x * graphState.scale;
  graphState.pan.y = rect.height / 2 - node.y * graphState.scale;
  clampPan();
  queueDraw();
}

/**
 * Zoom by `factor` while keeping the world point under (screenX, screenY) fixed —
 * i.e. zoom toward the cursor/anchor rather than the origin. We record the world
 * point under the anchor before scaling, then solve for the pan that puts that
 * same world point back under the anchor after scaling. Scale is clamped 0.08-3.2.
 */
function zoomAt(factor, screenX, screenY) {
  const before = screenToWorld(screenX, screenY); // world point under the anchor, pre-zoom
  const nextScale = Math.max(0.08, Math.min(3.2, graphState.scale * factor));
  graphState.scale = nextScale;
  // Re-pin: screen = world*scale + pan  =>  pan = screen - world*scale.
  graphState.pan.x = screenX - before.x * graphState.scale;
  graphState.pan.y = screenY - before.y * graphState.scale;
  clampPan();
  markInteracting(); // relax detail during the gesture; refill glyphs once it settles
  queueDraw();
}

/**
 * Wire up every user interaction once at startup: search/filter controls, the
 * three zoom buttons, mouse-wheel zoom, and the pointer drag/hover/click handling
 * on the canvas, plus a debounced window-resize. No params / no return.
 */
function bindEvents() {
  // Debounced so we don't re-filter on every single keystroke.
  graphDom.search.addEventListener("input", debounce(filterNodes));
  graphDom.clearSearch.addEventListener("click", clearSearch);
  graphDom.initialFilter.addEventListener("change", filterNodes);
  graphDom.toneFilter.addEventListener("change", filterNodes);
  graphDom.zoomReset.addEventListener("click", () => {
    fitGraph();
    queueDraw();
  });
  graphDom.zoomOut.addEventListener("click", () => {
    const rect = graphDom.canvas.getBoundingClientRect();
    zoomAt(0.78, rect.width / 2, rect.height / 2);
  });
  graphDom.zoomIn.addEventListener("click", () => {
    const rect = graphDom.canvas.getBoundingClientRect();
    zoomAt(1.28, rect.width / 2, rect.height / 2);
  });

  // Mouse-wheel zoom, anchored at the cursor. Scroll down zooms out, up zooms in.
  // passive:false because we preventDefault to stop the page itself scrolling.
  graphDom.canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    const rect = graphDom.canvas.getBoundingClientRect();
    const factor = event.deltaY > 0 ? 0.88 : 1.14;
    zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false });

  // Pointer down starts a potential pan. We capture the pointer so we keep getting
  // move/up events even if the cursor leaves the canvas mid-drag, and reset the
  // "moved" accumulator so pointerup can later tell a click from a drag.
  graphDom.canvas.addEventListener("pointerdown", (event) => {
    graphDom.canvas.setPointerCapture(event.pointerId);
    graphState.isPanning = true;
    graphState.lastPointer = { x: event.clientX, y: event.clientY };
    graphState.moved = 0;
  });

  // Pointer move does double duty: drive the pan while dragging, otherwise update
  // the hovered node.
  graphDom.canvas.addEventListener("pointermove", (event) => {
    const rect = graphDom.canvas.getBoundingClientRect();
    graphState.canvasRect = rect;
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    if (graphState.isPanning) {
      // Pan by the raw pixel delta since the last move; pan is in screen space so
      // no scaling needed. Accumulate the travel so a tiny wobble still counts as a click.
      const dx = event.clientX - graphState.lastPointer.x;
      const dy = event.clientY - graphState.lastPointer.y;
      graphState.pan.x += dx;
      graphState.pan.y += dy;
      graphState.moved += Math.abs(dx) + Math.abs(dy);
      graphState.lastPointer = { x: event.clientX, y: event.clientY };
      clampPan(); // keep the graph from being dragged off into empty space
      markInteracting(); // dots while dragging; glyphs refill when the drag stops
      queueDraw();
      return;
    }

    // Not dragging: throttle hover hit-testing to at most once per HOVER_SAMPLE_MS
    // so fast mouse moves don't run nearestNode() dozens of times a frame.
    const now = performance.now();
    if (now - graphState.lastHoverAt < HOVER_SAMPLE_MS) {
      return;
    }
    graphState.lastHoverAt = now;

    const nextHovered = nearestNode(x, y);
    if (nextHovered !== graphState.hovered) {
      // Only redraw / change the cursor when the hovered node actually changed.
      graphState.hovered = nextHovered;
      graphDom.canvas.style.cursor = graphState.hovered ? "pointer" : "grab";
      queueDraw();
    }
  });

  // Pointer up ends the pan. If the pointer barely moved (< 8px total travel) we
  // treat it as a click and select whatever node is under it; more movement than
  // that means it was a drag, so we leave the selection alone.
  graphDom.canvas.addEventListener("pointerup", (event) => {
    const rect = graphDom.canvas.getBoundingClientRect();
    graphState.isPanning = false;
    graphDom.canvas.releasePointerCapture(event.pointerId);
    if (graphState.moved < 8) {
      selectNode(nearestNode(event.clientX - rect.left, event.clientY - rect.top));
    }
  });

  // When the cursor leaves the canvas (and we're not mid-drag), drop the hover.
  graphDom.canvas.addEventListener("pointerleave", () => {
    if (!graphState.isPanning) {
      graphState.hovered = null;
      queueDraw();
    }
  });

  // Re-fit the backing store after the window settles (debounced to avoid thrash).
  window.addEventListener("resize", debounce(resizeCanvas, 90));
}

/**
 * Fill the headline stat boxes from the dataset's precomputed meta: total
 * traditional characters, total pronunciations, and how many simplified-only
 * characters were excluded. visibleTotal starts equal to the full count and is
 * later overwritten by filterNodes() as the user filters.
 */
function renderStats() {
  graphDom.nodeTotal.textContent = formatNumber(graphData.meta.traditionalNodeCount);
  graphDom.visibleTotal.textContent = formatNumber(graphData.meta.traditionalNodeCount);
  graphDom.pronunciationTotal.textContent = formatNumber(graphData.meta.pronunciationCount);
  graphDom.simplifiedExcluded.textContent = formatNumber(graphData.meta.excludedSimplified);
}

/** Fade out and remove the loading overlay once the first frame is on screen. */
function hideGraphLoading() {
  if (graphDom.loading) {
    graphDom.loading.classList.add("is-hidden");
  }
}

/** Replace the loading overlay's content with an error message (and stop the spinner). */
function showGraphError(message) {
  if (graphDom.loading) {
    graphDom.loading.innerHTML = `<p class="graph-loading-text">${escapeHTML(message)}</p>`;
  }
}

/**
 * The synchronous heavy lifting: build the layout, pre-render the dot bitmap, fill the
 * controls/stats, wire up events, and size the canvas (which does the first fit + draw).
 * Split out from init() so we can run it AFTER the loading overlay has painted.
 */
function buildGraph() {
  parseGraphData();   // positions every node + hub into graphState
  buildDotLayer();    // pre-render the zoomed-out dot bitmap once up front
  populateControls(); // fill the initial-filter dropdown
  renderStats();      // headline totals
  renderMatches();    // initial match list (all nodes)
  bindEvents();       // attach interaction handlers
  resizeCanvas();     // size the canvas, fit the graph, first draw
  hideGraphLoading(); // first frame is up — drop the overlay
}

/**
 * App entry point. Bails early (with an error in the overlay) if the dataset failed to
 * load. Otherwise it lets the loading overlay paint for a couple of frames first, then
 * runs the heavy synchronous build — parsing 24k+ nodes and rasterising the dot layer
 * briefly blocks the main thread, so deferring it keeps the spinner from freezing on a
 * blank canvas.
 */
function init() {
  if (!graphData?.chars?.length) {
    showGraphError("Graph data did not load.");
    return;
  }

  // Run the build exactly once, whichever trigger fires first.
  let started = false;
  const start = () => {
    if (started) {
      return;
    }
    started = true;
    buildGraph();
  };

  // Preferred path (tab visible): two nested rAFs guarantee at least one painted frame
  // — the spinner — before the blocking build starts, so the page never looks frozen.
  requestAnimationFrame(() => requestAnimationFrame(start));
  // Fallback path: rAF is PAUSED in background/hidden tabs, so on its own the build
  // would never run and the map would be stuck on the loading overlay. Timers still
  // fire when hidden, so this guarantees the build happens regardless of visibility.
  window.setTimeout(start, 250);
}

// Kick everything off.
init();
