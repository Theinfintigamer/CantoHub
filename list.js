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

// The everyday Hong Kong Cantonese characters I want surfaced first — particles,
// pronouns, and common verbs that a learner actually meets day one. These get the
// top ranking tier no matter what the Unicode block or grade data says.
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

/** Format a number with thousands separators (e.g. 12345 -> "12,345"). */
function formatNumber(value) {
  return value.toLocaleString("en-US");
}

/**
 * Wrap a callback so it only fires after `delay` ms of quiet. I use this on the
 * search box so we don't re-filter thousands of rows on every keystroke.
 * @param {Function} callback - the function to debounce
 * @param {number} delay - quiet period in ms before firing
 * @returns {Function} the debounced wrapper
 */
function debounce(callback, delay = 120) {
  let timerId;
  return (...args) => {
    window.clearTimeout(timerId);
    timerId = window.setTimeout(() => callback(...args), delay);
  };
}

/** Pull the digits out of a formatted string like "12,345" back into 12345. */
function numberFromText(value) {
  return Number(String(value).replace(/[^\d]/g, "")) || 0;
}

/**
 * Count up a stat number from its current value to `target` with an ease-out tween.
 * Skips straight to the final value for reduced-motion users, and remembers the last
 * value per element (via WeakMaps) so re-renders don't restart the animation needlessly.
 * @param {HTMLElement} element - the stat element to update
 * @param {number} target - the value to count toward
 * @param {number} duration - tween length in ms
 */
function animateCount(element, target, duration = 1000) {
  if (!element) {
    return;
  }

  const value = Number(target) || 0;
  // Already showing this number? Nothing to animate.
  if (listState.statValues.get(element) === value) {
    return;
  }

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Cancel any in-flight tween on this element so two animations don't fight.
  const previousFrame = listState.statFrames.get(element);
  if (previousFrame) {
    window.cancelAnimationFrame(previousFrame);
  }

  if (prefersReducedMotion) {
    element.textContent = formatNumber(value);
    listState.statValues.set(element, value);
    return;
  }

  // First time we touch this element, start from 0; otherwise carry on from whatever
  // is currently on screen so retargeting mid-tween looks smooth.
  const from = listState.statValues.has(element) ? numberFromText(element.textContent) : 0;
  const start = performance.now();
  const easeOut = (progress) => 1 - Math.pow(1 - progress, 3); // cubic ease-out: fast then settle

  // Per-frame step: figure out how far along we are and paint the interpolated value.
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

/** Turn a hex codepoint string (e.g. "6587") into the actual character ("文"). */
function characterFromHex(hex) {
  return String.fromCodePoint(Number.parseInt(hex, 16));
}

/** Escape the five HTML-sensitive characters so user/data text can't break markup. */
function escapeHTML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/** The meaning to show for a row, with a friendly fallback when Unihan has none. */
function definitionText(row) {
  return row.definition || "No English definition listed in Unihan.";
}

/**
 * Clean up the raw search box value before we match against it: strip control
 * characters, cap the length, trim, and lowercase so matching is case-insensitive.
 * @param {string} rawValue - whatever the user typed
 * @returns {string} a safe, normalised query
 */
function sanitiseListSearch(rawValue) {
  return String(rawValue ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .slice(0, MAX_LIST_SEARCH_LENGTH)
    .trim()
    .toLowerCase();
}

/**
 * Tie-breaker weight for a Unicode block: the more "extension"/obscure the block,
 * the higher the number, so common CJK sorts ahead of rare extension forms.
 * Unknown blocks fall back to 20 (treated as fairly rare).
 * @param {string} block - the block key from the dataset
 * @returns {number} relative rarity weight (lower = more common)
 */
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

/**
 * Decide where a character sits in the study order. Lower tier numbers appear earlier
 * in the table. The order is deliberately learning-value first, then Unicode rarity,
 * rather than raw codepoint order. The returned `stage` is what the stage filter matches on.
 * @param {object} row - a parsed character row
 * @returns {{tier:number, label:string, stage:string}} ranking info for the row
 */
function priorityFor(row) {
  // Hand-picked everyday HK Cantonese characters always win — top of the table.
  if (hkCoreCharacters.has(row.char)) {
    return { tier: 0, label: "HK Core", stage: "hk-core" };
  }

  // School-grade characters next, ordered by grade number (Grade 1 before Grade 2, etc).
  if (row.grade) {
    const gradeNumber = Number(row.grade);
    return { tier: gradeNumber, label: `Grade ${row.grade}`, stage: `grade-${row.grade}` };
  }

  // Unihan's core sets: the "H" flag marks the Hong Kong core set specifically.
  if (row.core?.includes("H")) {
    return { tier: 7, label: "HK Core Set", stage: "unihan-core" };
  }

  if (row.core) {
    return { tier: 8, label: "Unicode Core", stage: "unihan-core" };
  }

  // Plain CJK block: prefer ones that at least have an English definition.
  if (row.block === "cjk" && row.definition) {
    return { tier: 9, label: "Base Defined", stage: "base" };
  }

  if (row.block === "cjk") {
    return { tier: 10, label: "Base Rare", stage: "base" };
  }

  // Everything else lives in the extension blocks. Offset by blockWeight so rarer
  // blocks sink lower, and defined characters (tier 11+) beat undefined ones (30+).
  if (row.definition) {
    return { tier: 11 + blockWeight(row.block), label: "Rare Defined", stage: "rare" };
  }

  return { tier: 30 + blockWeight(row.block), label: "Rare Extension", stage: "rare" };
}

/**
 * Build the full sorted row list once at startup. Each entry in the compact dataset is
 * a positional array, so we destructure it into a readable object, attach ranking info,
 * sort by priority, then stamp a final 1-based rank on every row. Runs once; render()
 * just slices from this afterwards.
 */
function parseRows() {
  listState.rows = listData.chars.map((entry) => {
    // The dataset is stored as compact positional arrays to keep the file small;
    // unpack the columns here into names we can actually read.
    const [hex, readings, initial, tone, block, hasSimplifiedVariant, definition = "", grade = "", core = "", strokes = ""] = entry;
    const row = {
      hex,
      char: characterFromHex(hex),
      readings,
      primary: readings.split(/\s+/)[0], // first Jyutping reading when there are several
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

  // Sort by a chain of tie-breakers, each only consulted when the previous one ties:
  //   1. priority tier (the main learning-value ordering from priorityFor)
  //   2. school grade (ungraded treated as 99 so it sorts last)
  //   3. having a definition beats not having one
  //   4. fewer strokes first (simpler characters earlier)
  //   5. finally codepoint order, just so the result is stable/deterministic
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

  // Rank is just the final position in this sorted order — display only.
  listState.rows.forEach((row, index) => {
    row.rank = index + 1;
  });
  listState.filtered = listState.rows; // nothing filtered yet, so everything is visible
}

/**
 * Rebuild listState.filtered from the current search box and stage dropdown, reset to
 * page 1, then re-render. If the query looks like a hex codepoint (with or without a
 * "U+" prefix) we also match it against the row's hex directly, so you can search "6587".
 */
function applyFilters() {
  const query = sanitiseListSearch(listDom.search.value);
  const stage = listDom.stageFilter.value;
  // Detect a pure-hex query so "u+6587" / "6587" can match by codepoint, not just text.
  const hexQuery = query.match(/^(?:u\+)?([0-9a-f]{4,6})$/i)?.[1]?.toUpperCase();

  listState.filtered = listState.rows.filter((row) => {
    // "defined" is a special stage meaning "anything with an English meaning".
    if (stage === "defined" && !row.definition) {
      return false;
    }
    // Any other specific stage must match the row's stage exactly ("all" skips this).
    if (stage !== "all" && stage !== "defined" && row.priority.stage !== stage) {
      return false;
    }
    if (!query) {
      return true; // stage passed and nothing typed — keep the row
    }
    if (hexQuery && row.hex.includes(hexQuery)) {
      return true; // codepoint match
    }
    return row.searchText.includes(query); // fall back to the pre-built search string
  });

  listState.page = 1; // a new filter always sends us back to the first page
  render();
}

/** Animate the four headline stat counters. Total/definitions/grades come from the
 *  dataset meta; "visible" reflects the current filtered count. */
function renderStats() {
  animateCount(listDom.total, listData.meta.traditionalNodeCount, 1300);
  animateCount(listDom.visible, listState.filtered.length, 1150);
  animateCount(listDom.definitions, listData.meta.definitionCount, 1200);
  animateCount(listDom.grades, listData.meta.gradeCount, 950);
}

/**
 * Paint the current page of the table from listState.filtered. Recomputes the page
 * count (so it survives a smaller filtered set), clamps the current page into range,
 * slices out just this page's rows, and updates the summary + prev/next button states.
 */
function render() {
  renderStats();
  const totalPages = Math.max(1, Math.ceil(listState.filtered.length / listState.pageSize));
  // Clamp in case the filtered list shrank and the old page no longer exists.
  listState.page = Math.min(listState.page, totalPages);
  const start = (listState.page - 1) * listState.pageSize;
  const end = Math.min(start + listState.pageSize, listState.filtered.length);
  const rows = listState.filtered.slice(start, end);

  // replaceChildren swaps the whole tbody in one go — cheaper than clearing + appending.
  listDom.body.replaceChildren(...rows.map(renderRow));
  listDom.pageSummary.textContent = listState.filtered.length
    ? `Rows ${formatNumber(start + 1)}-${formatNumber(end)} of ${formatNumber(listState.filtered.length)}`
    : "No matching rows";
  listDom.pageMeta.textContent = `Page ${formatNumber(listState.page)} of ${formatNumber(totalPages)}`;
  listDom.prev.disabled = listState.page <= 1;
  listDom.next.disabled = listState.page >= totalPages;
}

/**
 * Build one table row element for a character. Note the meaning cell gets the
 * "is-masked" class when hide-meanings practice mode is on — the meaning is still in
 * the DOM (so copy/export still works), CSS just blurs it until you hover/reveal.
 * @param {object} row - a parsed character row
 * @returns {HTMLTableRowElement}
 */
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

/**
 * Step the page by `delta` (+1 / -1), re-render, then scroll the table back into view
 * so you're not left halfway down the previous page after paging.
 * @param {number} delta - how many pages to move
 */
function changePage(delta) {
  listState.page += delta;
  render();
  document.querySelector(".table-section").scrollIntoView({ behavior: "smooth", block: "start" });
}

/**
 * Copy every row in the current filter (not just the visible page) to the clipboard as
 * tab-separated values, then briefly flash "Copied TSV" on the button.
 */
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

/**
 * Copy text to the clipboard. Prefers the async Clipboard API, but falls back to the
 * old hidden-textarea + execCommand trick for browsers/contexts where it's blocked
 * (e.g. non-HTTPS or older browsers we test on).
 * @param {string} text - text to place on the clipboard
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

/** Wire up every control (search, clear, stage, page size, hide-meanings, paging, copy)
 *  to its handler. Called once from init(). */
function bindEvents() {
  // Debounced so we filter after the user pauses typing, not on every keypress.
  listDom.search.addEventListener("input", debounce(applyFilters));
  listDom.clearSearch.addEventListener("click", () => {
    listDom.search.value = "";
    applyFilters();
    listDom.search.focus();
  });
  listDom.stageFilter.addEventListener("change", applyFilters);
  listDom.pageSize.addEventListener("change", () => {
    // Changing rows-per-page resets to page 1 so we don't land on an out-of-range page.
    listState.pageSize = Number(listDom.pageSize.value);
    listState.page = 1;
    render();
  });
  listDom.hideMeanings.addEventListener("change", () => {
    // Toggle practice mode: just flip the flag and re-render so cells re-mask.
    listState.hideMeanings = listDom.hideMeanings.checked;
    render();
  });
  listDom.prev.addEventListener("click", () => changePage(-1));
  listDom.next.addEventListener("click", () => changePage(1));
  listDom.copyList.addEventListener("click", copyVisibleRows);
}

/** Entry point: build the rows, hook up the controls, and do the first render. */
function init() {
  parseRows();
  bindEvents();
  render();
}

init();
