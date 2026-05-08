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

const state = {
  nodes: [],
  initialHubs: [],
  toneHubs: [],
  activeNodes: [],
  selected: null,
  hovered: null,
  pan: { x: 0, y: 0 },
  scale: 0.2,
  dpr: Math.max(1, window.devicePixelRatio || 1),
  dirty: true,
  isPanning: false,
  pointerStart: null,
  moved: 0,
  lastPointer: null
};

function formatNumber(value) {
  return value.toLocaleString("en-US");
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

function nodeSearchText(node) {
  return `${node.char} ${node.readings} ${node.primary} ${node.initial} tone ${node.tone} U+${node.hex} ${node.blockName} ${node.definition}`.toLowerCase();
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
    state.initialHubs.push(hub);

    for (let tone = 1; tone <= 6; tone += 1) {
      const toneAngle = angle + ((tone - 3.5) * Math.PI) / 9;
      const key = `${initial}:${tone}`;
      const toneHub = {
        type: "tone",
        initial,
        tone: String(tone),
        x: hub.x + Math.cos(toneAngle) * toneRadius,
        y: hub.y + Math.sin(toneAngle) * toneRadius,
        count: 0
      };
      state.toneHubs.push(toneHub);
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

  state.nodes = nodes;
  state.activeNodes = nodes;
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
  state.dpr = Math.max(1, window.devicePixelRatio || 1);
  graphDom.canvas.width = Math.floor(rect.width * state.dpr);
  graphDom.canvas.height = Math.floor(rect.height * state.dpr);
  graphDom.canvas.style.width = `${rect.width}px`;
  graphDom.canvas.style.height = `${rect.height}px`;
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  if (!state.hasFit) {
    fitGraph();
    state.hasFit = true;
  }
  queueDraw();
}

function fitGraph() {
  const rect = graphDom.canvas.getBoundingClientRect();
  const bounds = graphBounds();
  const scaleX = (rect.width - 70) / (bounds.maxX - bounds.minX);
  const scaleY = (rect.height - 70) / (bounds.maxY - bounds.minY);
  state.scale = Math.min(scaleX, scaleY, 0.23);
  state.pan.x = rect.width / 2 - ((bounds.minX + bounds.maxX) / 2) * state.scale;
  state.pan.y = rect.height / 2 - ((bounds.minY + bounds.maxY) / 2) * state.scale;
}

function graphBounds() {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of state.nodes) {
    minX = Math.min(minX, node.x);
    maxX = Math.max(maxX, node.x);
    minY = Math.min(minY, node.y);
    maxY = Math.max(maxY, node.y);
  }
  return { minX, maxX, minY, maxY };
}

function worldToScreen(x, y) {
  return {
    x: x * state.scale + state.pan.x,
    y: y * state.scale + state.pan.y
  };
}

function screenToWorld(x, y) {
  return {
    x: (x - state.pan.x) / state.scale,
    y: (y - state.pan.y) / state.scale
  };
}

function isOnscreen(point, margin = 40) {
  const rect = graphDom.canvas.getBoundingClientRect();
  return point.x > -margin && point.y > -margin && point.x < rect.width + margin && point.y < rect.height + margin;
}

function activeFilters() {
  return {
    query: graphDom.search.value.trim().toLowerCase(),
    initial: graphDom.initialFilter.value,
    tone: graphDom.toneFilter.value
  };
}

function filterNodes() {
  const { query, initial, tone } = activeFilters();
  const hexQuery = query.match(/^(?:u\+)?([0-9a-f]{4,6})$/i)?.[1]?.toUpperCase();

  state.activeNodes = state.nodes.filter((node) => {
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

  graphDom.visibleTotal.textContent = formatNumber(state.activeNodes.length);
  renderMatches();
  queueDraw();
}

function clearSearch() {
  graphDom.search.value = "";
  filterNodes();
  graphDom.search.focus();
}

function queueDraw() {
  if (state.frame) {
    return;
  }
  state.frame = requestAnimationFrame(() => {
    state.frame = null;
    draw();
  });
}

function draw() {
  const rect = graphDom.canvas.getBoundingClientRect();
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  ctx.fillStyle = "#080808";
  ctx.fillRect(0, 0, rect.width, rect.height);

  drawHubs();
  drawNodes();
  drawSelected();
}

function drawHubs() {
  ctx.lineWidth = 1;

  for (const toneHub of state.toneHubs) {
    const initialHub = state.initialHubs.find((hub) => hub.initial === toneHub.initial);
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

  for (const hub of state.initialHubs) {
    const point = worldToScreen(hub.x, hub.y);
    if (!isOnscreen(point, 110)) {
      continue;
    }
    ctx.fillStyle = "rgba(229, 9, 20, 0.88)";
    ctx.beginPath();
    ctx.arc(point.x, point.y, Math.max(11, 24 * state.scale), 0, Math.PI * 2);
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

  for (const hub of state.toneHubs) {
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
    ctx.arc(point.x, point.y, Math.max(8, 19 * state.scale), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (state.scale > 0.23) {
      ctx.fillStyle = "#f7f2e8";
      ctx.font = "800 11px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(hub.tone, point.x, point.y);
    }
  }
}

function drawNodes() {
  const drawText = state.scale > 0.46;
  const drawReading = state.scale > 1.04;
  const radius = Math.max(1.25, Math.min(4.5, 8 * state.scale));

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const node of state.activeNodes) {
    const point = worldToScreen(node.x, node.y);
    if (!isOnscreen(point, 28)) {
      continue;
    }

    const isSelected = state.selected === node;
    const isHovered = state.hovered === node;
    ctx.fillStyle = isSelected || isHovered ? "#fff" : toneColors[node.tone] || "#aaa";

    if (drawText) {
      ctx.font = `${isSelected || isHovered ? 800 : 650} ${Math.max(12, 27 * state.scale)}px "PingFang HK", "Noto Sans CJK TC", serif`;
      ctx.fillText(node.char, point.x, point.y);
    } else {
      ctx.beginPath();
      ctx.arc(point.x, point.y, isSelected || isHovered ? radius * 2.2 : radius, 0, Math.PI * 2);
      ctx.fill();
    }

  if (drawReading && (isSelected || isHovered || state.activeNodes.length < 420)) {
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
  const node = state.selected || state.hovered;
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
  ctx.arc(point.x, point.y, Math.max(14, 22 * state.scale), 0, Math.PI * 2);
  ctx.stroke();
}

function nearestNode(screenX, screenY) {
  const world = screenToWorld(screenX, screenY);
  const threshold = Math.max(24 / state.scale, 22);
  let best = null;
  let bestDistance = threshold * threshold;

  for (const node of state.activeNodes) {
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
  state.selected = node;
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
  const matches = state.activeNodes.slice(0, 28);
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

function centerNode(node, targetScale = state.scale) {
  const rect = graphDom.canvas.getBoundingClientRect();
  state.scale = Math.max(0.12, Math.min(2.8, targetScale));
  state.pan.x = rect.width / 2 - node.x * state.scale;
  state.pan.y = rect.height / 2 - node.y * state.scale;
  queueDraw();
}

function zoomAt(factor, screenX, screenY) {
  const before = screenToWorld(screenX, screenY);
  const nextScale = Math.max(0.08, Math.min(3.2, state.scale * factor));
  state.scale = nextScale;
  state.pan.x = screenX - before.x * state.scale;
  state.pan.y = screenY - before.y * state.scale;
  queueDraw();
}

function bindEvents() {
  graphDom.search.addEventListener("input", filterNodes);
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
    state.isPanning = true;
    state.pointerStart = { x: event.clientX, y: event.clientY };
    state.lastPointer = { x: event.clientX, y: event.clientY };
    state.moved = 0;
  });

  graphDom.canvas.addEventListener("pointermove", (event) => {
    const rect = graphDom.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    if (state.isPanning) {
      const dx = event.clientX - state.lastPointer.x;
      const dy = event.clientY - state.lastPointer.y;
      state.pan.x += dx;
      state.pan.y += dy;
      state.moved += Math.abs(dx) + Math.abs(dy);
      state.lastPointer = { x: event.clientX, y: event.clientY };
      queueDraw();
      return;
    }

    state.hovered = nearestNode(x, y);
    graphDom.canvas.style.cursor = state.hovered ? "pointer" : "grab";
    queueDraw();
  });

  graphDom.canvas.addEventListener("pointerup", (event) => {
    const rect = graphDom.canvas.getBoundingClientRect();
    state.isPanning = false;
    graphDom.canvas.releasePointerCapture(event.pointerId);
    if (state.moved < 8) {
      selectNode(nearestNode(event.clientX - rect.left, event.clientY - rect.top));
    }
  });

  graphDom.canvas.addEventListener("pointerleave", () => {
    if (!state.isPanning) {
      state.hovered = null;
      queueDraw();
    }
  });

  window.addEventListener("resize", resizeCanvas);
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
