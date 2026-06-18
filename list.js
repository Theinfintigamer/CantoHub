/**
 * Study table controller.
 *
 * Converts the compact generated Cantonese dataset into ranked table rows, then
 * applies search, stage filters, pagination, hidden-meaning practice mode, and
 * TSV export. The ranking deliberately starts with practical Hong Kong Cantonese
 * and school-grade characters before moving into rarer Unicode extension forms.
 */
const listData = window.CANTONESE_GRAPH_DATA;

const listDom = {
  search: document.querySelector("#listSearch"),
  clearSearch: document.querySelector("#listClearSearch"),
  stageFilter: document.querySelector("#stageFilter"),
  pageSize: document.querySelector("#pageSize"),
  hideMeanings: document.querySelector("#hideMeanings"),
  copyList: document.querySelector("#copyList"),
  total: document.querySelector("#listTotal"),
  visible: document.querySelector("#listVisible"),
  definitions: document.querySelector("#listDefinitions"),
  grades: document.querySelector("#listGrades"),
  body: document.querySelector("#studyTableBody"),
  pageSummary: document.querySelector("#pageSummary"),
  prev: document.querySelector("#prevListPage"),
  next: document.querySelector("#nextListPage"),
  pageMeta: document.querySelector("#listPageMeta")
};

const hkCoreCharacters = new Set([
  "嘅", "咗", "緊", "喺", "唔", "冇", "噉", "咁", "嗰", "呢", "啲", "哋", "咩", "呀",
  "啦", "喇", "囉", "喎", "啫", "咋", "啩", "噃", "㗎", "㖭", "㩒", "𨋢", "佢", "我",
  "你", "邊", "度", "陣", "睇", "聽", "講", "食", "飲", "行", "返", "嚟", "攞", "俾",
  "搵", "諗", "瞓", "搭", "買", "賣", "靚", "攰", "叻", "啱", "快", "慢", "細", "大", "好"
]);

// Page-local state. Keeping it in one object makes render() predictable: filters
// change `listState`, then render() rebuilds the visible table from that state.
const listState = {
  rows: [],
  filtered: [],
  page: 1,
  pageSize: 100,
  hideMeanings: false,
  statValues: new WeakMap(),
  statFrames: new WeakMap()
};

const MAX_LIST_SEARCH_LENGTH = 64;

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

function numberFromText(value) {
  return Number(String(value).replace(/[^\d]/g, "")) || 0;
}

function animateCount(element, target, duration = 1000) {
  if (!element) {
    return;
  }

  const value = Number(target) || 0;
  if (listState.statValues.get(element) === value) {
    return;
  }

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const previousFrame = listState.statFrames.get(element);
  if (previousFrame) {
    window.cancelAnimationFrame(previousFrame);
  }

  if (prefersReducedMotion) {
    element.textContent = formatNumber(value);
    listState.statValues.set(element, value);
    return;
  }

  const from = listState.statValues.has(element) ? numberFromText(element.textContent) : 0;
  const start = performance.now();
  const easeOut = (progress) => 1 - Math.pow(1 - progress, 3);

  function tick(now) {
    const progress = Math.min((now - start) / duration, 1);
    const current = Math.round(from + (value - from) * easeOut(progress));
    element.textContent = formatNumber(current);

    if (progress < 1) {
      listState.statFrames.set(element, window.requestAnimationFrame(tick));
    } else {
      element.textContent = formatNumber(value);
      listState.statValues.set(element, value);
      listState.statFrames.delete(element);
    }
  }

  listState.statFrames.set(element, window.requestAnimationFrame(tick));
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

function definitionText(row) {
  return row.definition || "No English definition listed in Unihan.";
}

function sanitiseListSearch(rawValue) {
  return String(rawValue ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .slice(0, MAX_LIST_SEARCH_LENGTH)
    .trim()
    .toLowerCase();
}

function blockWeight(block) {
  const weights = {
    cjk: 0,
    compat: 1,
    "ext-a": 2,
    "compat-supp": 3,
    "ext-b": 4,
    "ext-c": 5,
    "ext-d": 6,
    "ext-e": 7,
    "ext-f": 8,
    "ext-i": 9,
    "ext-g": 10,
    "ext-h": 11,
    "ext-j": 12
  };
  return weights[block] ?? 20;
}

// Lower tier numbers appear earlier in the study table. The order is designed
// for learning value first, then Unicode rarity, rather than raw codepoint order.
function priorityFor(row) {
  if (hkCoreCharacters.has(row.char)) {
    return { tier: 0, label: "HK Core", stage: "hk-core" };
  }

  if (row.grade) {
    const gradeNumber = Number(row.grade);
    return { tier: gradeNumber, label: `Grade ${row.grade}`, stage: `grade-${row.grade}` };
  }

  if (row.core?.includes("H")) {
    return { tier: 7, label: "HK Core Set", stage: "unihan-core" };
  }

  if (row.core) {
    return { tier: 8, label: "Unicode Core", stage: "unihan-core" };
  }

  if (row.block === "cjk" && row.definition) {
    return { tier: 9, label: "Base Defined", stage: "base" };
  }

  if (row.block === "cjk") {
    return { tier: 10, label: "Base Rare", stage: "base" };
  }

  if (row.definition) {
    return { tier: 11 + blockWeight(row.block), label: "Rare Defined", stage: "rare" };
  }

  return { tier: 30 + blockWeight(row.block), label: "Rare Extension", stage: "rare" };
}

function parseRows() {
  listState.rows = listData.chars.map((entry) => {
    const [hex, readings, initial, tone, block, hasSimplifiedVariant, definition = "", grade = "", core = "", strokes = ""] = entry;
    const row = {
      hex,
      char: characterFromHex(hex),
      readings,
      primary: readings.split(/\s+/)[0],
      initial,
      tone,
      block,
      blockName: listData.blocks[block] || block,
      hasSimplifiedVariant: Boolean(hasSimplifiedVariant),
      definition,
      grade,
      core,
      strokes: Number(strokes) || ""
    };
    row.priority = priorityFor(row);
    // Pre-computing one lowercase search string keeps filtering fast while users type.
    row.searchText = [
      row.char,
      row.hex,
      `U+${row.hex}`,
      row.readings,
      row.primary,
      row.initial,
      `tone ${row.tone}`,
      row.definition,
      row.priority.label,
      row.blockName,
      row.grade ? `grade ${row.grade}` : ""
    ].join(" ").toLowerCase();
    return row;
  });

  listState.rows.sort((a, b) => {
    if (a.priority.tier !== b.priority.tier) {
      return a.priority.tier - b.priority.tier;
    }
    if (a.grade !== b.grade) {
      return Number(a.grade || 99) - Number(b.grade || 99);
    }
    if (Boolean(b.definition) !== Boolean(a.definition)) {
      return Number(Boolean(b.definition)) - Number(Boolean(a.definition));
    }
    if ((a.strokes || 99) !== (b.strokes || 99)) {
      return (a.strokes || 99) - (b.strokes || 99);
    }
    return Number.parseInt(a.hex, 16) - Number.parseInt(b.hex, 16);
  });

  listState.rows.forEach((row, index) => {
    row.rank = index + 1;
  });
  listState.filtered = listState.rows;
}

function applyFilters() {
  const query = sanitiseListSearch(listDom.search.value);
  const stage = listDom.stageFilter.value;
  const hexQuery = query.match(/^(?:u\+)?([0-9a-f]{4,6})$/i)?.[1]?.toUpperCase();

  listState.filtered = listState.rows.filter((row) => {
    if (stage === "defined" && !row.definition) {
      return false;
    }
    if (stage !== "all" && stage !== "defined" && row.priority.stage !== stage) {
      return false;
    }
    if (!query) {
      return true;
    }
    if (hexQuery && row.hex.includes(hexQuery)) {
      return true;
    }
    return row.searchText.includes(query);
  });

  listState.page = 1;
  render();
}

function renderStats() {
  animateCount(listDom.total, listData.meta.traditionalNodeCount, 1300);
  animateCount(listDom.visible, listState.filtered.length, 1150);
  animateCount(listDom.definitions, listData.meta.definitionCount, 1200);
  animateCount(listDom.grades, listData.meta.gradeCount, 950);
}

function render() {
  renderStats();
  const totalPages = Math.max(1, Math.ceil(listState.filtered.length / listState.pageSize));
  listState.page = Math.min(listState.page, totalPages);
  const start = (listState.page - 1) * listState.pageSize;
  const end = Math.min(start + listState.pageSize, listState.filtered.length);
  const rows = listState.filtered.slice(start, end);

  listDom.body.replaceChildren(...rows.map(renderRow));
  listDom.pageSummary.textContent = listState.filtered.length
    ? `Rows ${formatNumber(start + 1)}-${formatNumber(end)} of ${formatNumber(listState.filtered.length)}`
    : "No matching rows";
  listDom.pageMeta.textContent = `Page ${formatNumber(listState.page)} of ${formatNumber(totalPages)}`;
  listDom.prev.disabled = listState.page <= 1;
  listDom.next.disabled = listState.page >= totalPages;
}

function renderRow(row) {
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td class="rank-cell">${formatNumber(row.rank)}</td>
    <td class="study-character">${escapeHTML(row.char)}</td>
    <td><strong>${escapeHTML(row.readings)}</strong></td>
    <td class="meaning-cell${listState.hideMeanings ? " is-masked" : ""}">${escapeHTML(definitionText(row))}</td>
    <td><span class="priority-badge">${escapeHTML(row.priority.label)}</span></td>
    <td>${row.strokes ? formatNumber(row.strokes) : "—"}</td>
    <td><code>U+${escapeHTML(row.hex)}</code></td>
  `;
  return tr;
}

function changePage(delta) {
  listState.page += delta;
  render();
  document.querySelector(".table-section").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function copyVisibleRows() {
  // TSV is used because it pastes cleanly into spreadsheets for testing evidence.
  const header = ["Rank", "Character", "Jyutping", "English Meaning", "Stage", "Strokes", "Unicode"];
  const lines = [header.join("\t")];
  for (const row of listState.filtered) {
    lines.push([
      row.rank,
      row.char,
      row.readings,
      definitionText(row),
      row.priority.label,
      row.strokes || "",
      `U+${row.hex}`
    ].join("\t"));
  }

  await copyText(lines.join("\n"));
  listDom.copyList.textContent = "Copied TSV";
  setTimeout(() => {
    listDom.copyList.textContent = "Copy Filtered TSV";
  }, 1400);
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

function bindEvents() {
  listDom.search.addEventListener("input", debounce(applyFilters));
  listDom.clearSearch.addEventListener("click", () => {
    listDom.search.value = "";
    applyFilters();
    listDom.search.focus();
  });
  listDom.stageFilter.addEventListener("change", applyFilters);
  listDom.pageSize.addEventListener("change", () => {
    listState.pageSize = Number(listDom.pageSize.value);
    listState.page = 1;
    render();
  });
  listDom.hideMeanings.addEventListener("change", () => {
    listState.hideMeanings = listDom.hideMeanings.checked;
    render();
  });
  listDom.prev.addEventListener("click", () => changePage(-1));
  listDom.next.addEventListener("click", () => changePage(1));
  listDom.copyList.addEventListener("click", copyVisibleRows);
}

function init() {
  parseRows();
  bindEvents();
  render();
}

init();
