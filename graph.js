/**
 * Cantonese sound-map renderer.
 *
 * Builds a canvas graph where each pronunciation initial is a hub and each tone
 * becomes a smaller hub around it. Character nodes are placed in spirals so the
 * graph can show thousands of readings without hand-positioning every item.
 */
const graphData = window.CANTONESE_GRAPH_DATA;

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
  matchList: document.querySelector("#matchList")
};

const ctx = graphDom.canvas.getContext("2d");
const initialOrder = ["∅", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "ng", "h", "gw", "kw", "z", "c", "s", "j", "w"];
const toneColors = {
  "1": "#e50914",
  "2": "#e4b95f",
  "3": "#31c7d8",
  "4": "#20c997",
  "5": "#d78bff",
  "6": "#ff8a3d",
  "?": "#9a9a9a"
};

const graphState = {
  nodes: [],
  initialHubs: [],
  toneHubs: [],
  activeNodes: [],
  activeNodeSet: null,
  nodeGrid: new Map(),
  bounds: null,
  canvasRect: null,
  selected: null,
  hovered: null,
  pan: { x: 0, y: 0 },
  scale: 0.2,
  dpr: Math.max(1, window.devicePixelRatio || 1),
  isPanning: false,
  moved: 0,
  lastPointer: null,
  lastHoverAt: 0
};

const MAX_GRAPH_SEARCH_LENGTH = 64;
const GRAPH_CELL_SIZE = 210;
const MAX_GRAPH_DPR = 1.65;
const HOVER_SAMPLE_MS = 42;

function formatNumber(value) {
  return value.toLocaleString("en-US");
}

function debounce(callback, delay = 120) {
  let timerId;
  return (...args) => {
    window.clearTimeout(timerId);
    timerId = window.setTimeout(() => callback(...args), delay);
  };
}

function characterFromHex(hex) {
  return String.fromCodePoint(Number.parseInt(hex, 16));
}

function escapeHTML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function definitionText(node) {
  return node.definition || "No English meaning listed in Unihan.";
}

function shortDefinition(node, maxLength = 82) {
  const text = definitionText(node);
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1).trim()}…`;
}

function sanitiseGraphSearch(rawValue) {
  return String(rawValue ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .slice(0, MAX_GRAPH_SEARCH_LENGTH)
    .trim()
    .toLowerCase();
}

function nodeSearchText(node) {
  return `${node.char} ${node.readings} ${node.primary} ${node.initial} tone ${node.tone} U+${node.hex} ${node.blockName} ${node.definition}`.toLowerCase();
}

function gridCoordinate(value) {
  return Math.floor(value / GRAPH_CELL_SIZE);
}

function gridKeyFromCoordinates(x, y) {
  return `${gridCoordinate(x)}:${gridCoordinate(y)}`;
}

function rebuildNodeGrid(nodes) {
  graphState.nodeGrid.clear();
  for (const node of nodes) {
    const key = gridKeyFromCoordinates(node.x, node.y);
    const bucket = graphState.nodeGrid.get(key) || [];
    bucket.push(node);
    graphState.nodeGrid.set(key, bucket);
  }
}

function candidateNodesInWorldRect(minX, minY, maxX, maxY) {
  if (graphState.activeNodes.length < 1400) {
    return graphState.activeNodes;
  }

  const candidates = [];
  const activeSet = graphState.activeNodeSet;
  for (let gridX = gridCoordinate(minX); gridX <= gridCoordinate(maxX); gridX += 1) {
    for (let gridY = gridCoordinate(minY); gridY <= gridCoordinate(maxY); gridY += 1) {
      const bucket = graphState.nodeGrid.get(`${gridX}:${gridY}`);
      if (!bucket) {
        continue;
      }
      for (const node of bucket) {
        if (!activeSet || activeSet.has(node)) {
          candidates.push(node);
        }
      }
    }
  }
  return candidates;
}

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

function parseGraphData() {
  const grouped = new Map();
  const initials = initialOrder.filter((initial) => graphData.initials[initial]);
  const graphRadius = 1900;
  const toneRadius = 420;

  initials.forEach((initial, index) => {
    const angle = (Math.PI * 2 * index) / initials.length - Math.PI / 2;
    const hub = {
      type: "initial",
      initial,
      count: graphData.initials[initial],
      x: Math.cos(angle) * graphRadius,
      y: Math.sin(angle) * graphRadius
    };
    graphState.initialHubs.push(hub);

    for (let tone = 1; tone <= 6; tone += 1) {
      const toneAngle = angle + ((tone - 3.5) * Math.PI) / 9;
      const key = `${initial}:${tone}`;
      const toneHub = {
        type: "tone",
        initial,
        tone: String(tone),
        initialHub: hub,
        x: hub.x + Math.cos(toneAngle) * toneRadius,
        y: hub.y + Math.sin(toneAngle) * toneRadius,
        count: 0
      };
      graphState.toneHubs.push(toneHub);
      grouped.set(key, { hub: toneHub, entries: [] });
    }
  });

  for (const entry of graphData.chars) {
    const [hex, readings, initial, tone, block, hasSimplifiedVariant, definition = ""] = entry;
    const group = grouped.get(`${initial}:${tone}`) || grouped.get(`∅:${tone}`);
    group.entries.push({ hex, readings, initial, tone, block, hasSimplifiedVariant, definition });
  }

  const nodes = [];
  for (const group of grouped.values()) {
    group.hub.count = group.entries.length;
    const density = group.entries.length > 520 ? 6.2 : 7.3;

    group.entries.forEach((entry, index) => {
      // Golden-angle spacing gives each tone cluster an even, natural spread.
      const spiralAngle = index * 2.399963229728653 + Number(entry.tone) * 0.23;
      const radius = 14 + Math.sqrt(index) * density;
      const hex = entry.hex.toUpperCase();
      const readings = entry.readings;
      const primary = readings.split(/\s+/)[0];
      const node = {
        ...entry,
        hex,
        readings,
        primary,
        char: characterFromHex(hex),
        blockName: graphData.blocks[entry.block] || entry.block,
        x: group.hub.x + Math.cos(spiralAngle) * radius,
        y: group.hub.y + Math.sin(spiralAngle) * radius
      };
      node.searchText = nodeSearchText(node);
      nodes.push(node);
    });
  }

  graphState.nodes = nodes;
  graphState.activeNodes = nodes;
  graphState.activeNodeSet = null;
  graphState.bounds = calculateGraphBounds(nodes);
  rebuildNodeGrid(nodes);
}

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

function resizeCanvas() {
  const rect = graphDom.canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    return;
  }
  graphState.canvasRect = rect;
  graphState.dpr = graphDevicePixelRatio(rect);
  graphDom.canvas.width = Math.floor(rect.width * graphState.dpr);
  graphDom.canvas.height = Math.floor(rect.height * graphState.dpr);
  graphDom.canvas.style.width = `${rect.width}px`;
  graphDom.canvas.style.height = `${rect.height}px`;
  ctx.setTransform(graphState.dpr, 0, 0, graphState.dpr, 0, 0);
  if (!graphState.hasFit) {
    fitGraph();
    graphState.hasFit = true;
  }
  queueDraw();
}

function fitGraph() {
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  const bounds = graphBounds();
  const scaleX = (rect.width - 70) / (bounds.maxX - bounds.minX);
  const scaleY = (rect.height - 70) / (bounds.maxY - bounds.minY);
  graphState.scale = Math.min(scaleX, scaleY, 0.23);
  graphState.pan.x = rect.width / 2 - ((bounds.minX + bounds.maxX) / 2) * graphState.scale;
  graphState.pan.y = rect.height / 2 - ((bounds.minY + bounds.maxY) / 2) * graphState.scale;
}

function graphBounds() {
  return graphState.bounds || calculateGraphBounds(graphState.nodes);
}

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

function graphDevicePixelRatio(rect) {
  const rawDpr = Math.max(1, window.devicePixelRatio || 1);
  const canvasArea = rect.width * rect.height;
  const areaCap = canvasArea > 900000 ? 1.45 : MAX_GRAPH_DPR;
  return Math.min(rawDpr, areaCap);
}

function worldToScreen(x, y) {
  return {
    x: x * graphState.scale + graphState.pan.x,
    y: y * graphState.scale + graphState.pan.y
  };
}

function screenToWorld(x, y) {
  return {
    x: (x - graphState.pan.x) / graphState.scale,
    y: (y - graphState.pan.y) / graphState.scale
  };
}

function isOnscreen(point, margin = 40) {
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  return point.x > -margin && point.y > -margin && point.x < rect.width + margin && point.y < rect.height + margin;
}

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

function activeFilters() {
  return {
    query: sanitiseGraphSearch(graphDom.search.value),
    initial: graphDom.initialFilter.value,
    tone: graphDom.toneFilter.value
  };
}

function filterNodes() {
  const { query, initial, tone } = activeFilters();
  const hexQuery = query.match(/^(?:u\+)?([0-9a-f]{4,6})$/i)?.[1]?.toUpperCase();

  graphState.activeNodes = graphState.nodes.filter((node) => {
    if (initial !== "all" && node.initial !== initial) {
      return false;
    }
    if (tone !== "all" && node.tone !== tone) {
      return false;
    }
    if (!query) {
      return true;
    }
    if (hexQuery && node.hex.includes(hexQuery)) {
      return true;
    }
    return node.searchText.includes(query);
  });
  graphState.activeNodeSet = graphState.activeNodes.length === graphState.nodes.length
    ? null
    : new Set(graphState.activeNodes);

  graphDom.visibleTotal.textContent = formatNumber(graphState.activeNodes.length);
  renderMatches();
  queueDraw();
}

function clearSearch() {
  graphDom.search.value = "";
  filterNodes();
  graphDom.search.focus();
}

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

function draw() {
  const rect = graphDom.canvas.getBoundingClientRect();
  graphState.canvasRect = rect;
  ctx.setTransform(graphState.dpr, 0, 0, graphState.dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  ctx.fillStyle = "#080808";
  ctx.fillRect(0, 0, rect.width, rect.height);

  drawHubs();
  drawNodes();
  drawSelected();
}

function drawHubs() {
  ctx.lineWidth = 1;

  for (const toneHub of graphState.toneHubs) {
    const initialHub = toneHub.initialHub;
    if (!initialHub || toneHub.count === 0) {
      continue;
    }
    const from = worldToScreen(initialHub.x, initialHub.y);
    const to = worldToScreen(toneHub.x, toneHub.y);
    if (!isOnscreen(from, 140) && !isOnscreen(to, 140)) {
      continue;
    }
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }

  for (const hub of graphState.initialHubs) {
    const point = worldToScreen(hub.x, hub.y);
    if (!isOnscreen(point, 110)) {
      continue;
    }
    ctx.fillStyle = "rgba(229, 9, 20, 0.88)";
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(11, 24 * graphState.scale), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = "800 16px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(hub.initial, point.x, point.y);
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.font = "700 11px Inter, system-ui, sans-serif";
    ctx.fillText(formatNumber(hub.count), point.x, point.y + 24);
  }

  for (const hub of graphState.toneHubs) {
    if (hub.count === 0) {
      continue;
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
    if (graphState.scale > 0.23) {
      ctx.fillStyle = "#f7f2e8";
      ctx.font = "800 11px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(hub.tone, point.x, point.y);
    }
  }
}

function drawNodes() {
  const drawText = graphState.scale > 0.46;
  const drawReading = graphState.scale > 1.04;
  const radius = Math.max(1.25, Math.min(4.5, 8 * graphState.scale));

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const node of visibleActiveNodes(34)) {
    const point = worldToScreen(node.x, node.y);
    if (!isOnscreen(point, 28)) {
      continue;
    }

    const isSelected = graphState.selected === node;
    const isHovered = graphState.hovered === node;
    ctx.fillStyle = isSelected || isHovered ? "#fff" : toneColors[node.tone] || "#aaa";

    if (drawText) {
      ctx.font = `${isSelected || isHovered ? 800 : 650} ${Math.max(12, 27 * graphState.scale)}px "PingFang HK", "Noto Sans CJK TC", serif`;
      ctx.fillText(node.char, point.x, point.y);
    } else {
      ctx.beginPath();
      ctx.arc(point.x, point.y, isSelected || isHovered ? radius * 2.2 : radius, 0, Math.PI * 2);
      ctx.fill();
    }

    if (drawReading && (isSelected || isHovered || graphState.activeNodes.length < 420)) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.76)";
      ctx.font = "700 10px Inter, system-ui, sans-serif";
      ctx.fillText(node.primary, point.x, point.y + 17);
      if (isSelected || isHovered) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.66)";
        ctx.font = "650 9px Inter, system-ui, sans-serif";
        ctx.fillText(shortDefinition(node, 32), point.x, point.y + 31);
      }
    }
  }
}

function drawSelected() {
  const node = graphState.selected || graphState.hovered;
  if (!node) {
    return;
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

function nearestNode(screenX, screenY) {
  const world = screenToWorld(screenX, screenY);
  const threshold = Math.max(24 / graphState.scale, 22);
  let best = null;
  let bestDistance = threshold * threshold;
  const candidates = candidateNodesInWorldRect(
    world.x - threshold,
    world.y - threshold,
    world.x + threshold,
    world.y + threshold
  );

  for (const node of candidates) {
    const dx = node.x - world.x;
    const dy = node.y - world.y;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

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

  document.querySelector("#copySelectedGraphNode").addEventListener("click", async () => {
    await copyText(node.char);
    document.querySelector("#copySelectedGraphNode").textContent = "Copied";
  });
  queueDraw();
}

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

function centerNode(node, targetScale = graphState.scale) {
  const rect = graphState.canvasRect || graphDom.canvas.getBoundingClientRect();
  graphState.scale = Math.max(0.12, Math.min(2.8, targetScale));
  graphState.pan.x = rect.width / 2 - node.x * graphState.scale;
  graphState.pan.y = rect.height / 2 - node.y * graphState.scale;
  queueDraw();
}

function zoomAt(factor, screenX, screenY) {
  const before = screenToWorld(screenX, screenY);
  const nextScale = Math.max(0.08, Math.min(3.2, graphState.scale * factor));
  graphState.scale = nextScale;
  graphState.pan.x = screenX - before.x * graphState.scale;
  graphState.pan.y = screenY - before.y * graphState.scale;
  queueDraw();
}

function bindEvents() {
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

  graphDom.canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    const rect = graphDom.canvas.getBoundingClientRect();
    const factor = event.deltaY > 0 ? 0.88 : 1.14;
    zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false });

  graphDom.canvas.addEventListener("pointerdown", (event) => {
    graphDom.canvas.setPointerCapture(event.pointerId);
    graphState.isPanning = true;
    graphState.lastPointer = { x: event.clientX, y: event.clientY };
    graphState.moved = 0;
  });

  graphDom.canvas.addEventListener("pointermove", (event) => {
    const rect = graphDom.canvas.getBoundingClientRect();
    graphState.canvasRect = rect;
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    if (graphState.isPanning) {
      const dx = event.clientX - graphState.lastPointer.x;
      const dy = event.clientY - graphState.lastPointer.y;
      graphState.pan.x += dx;
      graphState.pan.y += dy;
      graphState.moved += Math.abs(dx) + Math.abs(dy);
      graphState.lastPointer = { x: event.clientX, y: event.clientY };
      queueDraw();
      return;
    }

    const now = performance.now();
    if (now - graphState.lastHoverAt < HOVER_SAMPLE_MS) {
      return;
    }
    graphState.lastHoverAt = now;

    const nextHovered = nearestNode(x, y);
    if (nextHovered !== graphState.hovered) {
      graphState.hovered = nextHovered;
      graphDom.canvas.style.cursor = graphState.hovered ? "pointer" : "grab";
      queueDraw();
    }
  });

  graphDom.canvas.addEventListener("pointerup", (event) => {
    const rect = graphDom.canvas.getBoundingClientRect();
    graphState.isPanning = false;
    graphDom.canvas.releasePointerCapture(event.pointerId);
    if (graphState.moved < 8) {
      selectNode(nearestNode(event.clientX - rect.left, event.clientY - rect.top));
    }
  });

  graphDom.canvas.addEventListener("pointerleave", () => {
    if (!graphState.isPanning) {
      graphState.hovered = null;
      queueDraw();
    }
  });

  window.addEventListener("resize", debounce(resizeCanvas, 90));
}

function renderStats() {
  graphDom.nodeTotal.textContent = formatNumber(graphData.meta.traditionalNodeCount);
  graphDom.visibleTotal.textContent = formatNumber(graphData.meta.traditionalNodeCount);
  graphDom.pronunciationTotal.textContent = formatNumber(graphData.meta.pronunciationCount);
  graphDom.simplifiedExcluded.textContent = formatNumber(graphData.meta.excludedSimplified);
}

function init() {
  if (!graphData?.chars?.length) {
    graphDom.selectedNode.textContent = "Graph data did not load.";
    return;
  }

  parseGraphData();
  populateControls();
  renderStats();
  renderMatches();
  bindEvents();
  resizeCanvas();
}

init();
