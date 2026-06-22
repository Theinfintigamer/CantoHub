/**
 * CantoHub — Discovery engine (shared across index, blocks, stream, and watchlist pages).
 *
 * Design intent:
 *   - One engine, many pages. `init()` inspects which section containers exist in the DOM
 *     and only renders those, so the same script powers every page without per-page forks.
 *   - Data flows one way: the immutable Unicode/Unihan source data below + the generated
 *     `graphData` are transformed into lightweight "card" objects, held in `appState`, and
 *     rendered into the DOM. UI events mutate `appState`, then call the matching `render*`.
 *
 * Key data structures:
 *   - `unicodeBlocks`  : ordered list of Unicode block descriptors (id, range, metadata).
 *   - `appState`      : the single source of truth for the current view (active filters,
 *                       block, pagination offset, and the persisted watchlist).
 *   - `graphCardCache` / `byKey` maps : de-duplicate work and characters by key in O(1).
 *
 * User input (search box) is debounced, length-clamped, and stripped of control
 * characters before use, and every value written into markup goes through `escapeHTML`.
 */
const unicodeBlocks = [
  {
    id: "cjk",
    name: "CJK Unified Ideographs",
    start: 0x4e00,
    end: 0x9fff,
    kind: "han",
    accent: "#e50914",
    description: "The main Han ideograph block used for everyday Chinese writing, including standard Traditional Chinese."
  },
  {
    id: "ext-a",
    name: "CJK Unified Ideographs Extension A",
    start: 0x3400,
    end: 0x4dbf,
    kind: "han",
    accent: "#e4b95f",
    description: "Less common historic, regional, and dictionary ideographs."
  },
  {
    id: "ext-b",
    name: "CJK Unified Ideographs Extension B",
    start: 0x20000,
    end: 0x2a6df,
    kind: "han",
    accent: "#31c7d8",
    description: "Large supplementary plane block for rare Han ideographs."
  },
  {
    id: "ext-c",
    name: "CJK Unified Ideographs Extension C",
    start: 0x2a700,
    end: 0x2b73f,
    kind: "han",
    accent: "#20c997",
    description: "Additional rare and specialist ideographs in the supplementary plane."
  },
  {
    id: "ext-d",
    name: "CJK Unified Ideographs Extension D",
    start: 0x2b740,
    end: 0x2b81f,
    kind: "han",
    accent: "#d78bff",
    description: "A compact supplementary block of rare Han ideographs."
  },
  {
    id: "ext-e",
    name: "CJK Unified Ideographs Extension E",
    start: 0x2b820,
    end: 0x2ceaf,
    kind: "han",
    accent: "#ff8a3d",
    description: "Rare ideographs added for names, historical texts, and regional forms."
  },
  {
    id: "ext-f",
    name: "CJK Unified Ideographs Extension F",
    start: 0x2ceb0,
    end: 0x2ebef,
    kind: "han",
    accent: "#7bdc66",
    description: "Supplementary Han ideographs for specialist and regional usage."
  },
  {
    id: "ext-i",
    name: "CJK Unified Ideographs Extension I",
    start: 0x2ebf0,
    end: 0x2ee5f,
    kind: "han",
    accent: "#ff5f87",
    description: "A Unicode 15.1 era extension block carried forward in Unicode 17.0."
  },
  {
    id: "ext-g",
    name: "CJK Unified Ideographs Extension G",
    start: 0x30000,
    end: 0x3134f,
    kind: "han",
    accent: "#55a7ff",
    description: "Supplementary ideographs, including forms used in personal names and specialist records."
  },
  {
    id: "ext-h",
    name: "CJK Unified Ideographs Extension H",
    start: 0x31350,
    end: 0x323af,
    kind: "han",
    accent: "#f4d35e",
    description: "A later supplementary block for rare Han ideographs."
  },
  {
    id: "ext-j",
    name: "CJK Unified Ideographs Extension J",
    start: 0x323b0,
    end: 0x3347f,
    kind: "han",
    accent: "#ff6b6b",
    description: "The newest CJK unified ideograph block in Unicode 17.0."
  },
  {
    id: "compat",
    name: "CJK Compatibility Ideographs",
    start: 0xf900,
    end: 0xfaff,
    kind: "han",
    accent: "#b9fbc0",
    description: "Compatibility forms retained for round-trip mapping with older standards."
  },
  {
    id: "compat-supp",
    name: "CJK Compatibility Ideographs Supplement",
    start: 0x2f800,
    end: 0x2fa1f,
    kind: "han",
    accent: "#fee440",
    description: "Supplementary compatibility forms in the Unicode supplementary plane."
  },
  {
    id: "radicals",
    name: "Kangxi Radicals",
    start: 0x2f00,
    end: 0x2fdf,
    kind: "companion",
    accent: "#31c7d8",
    description: "Dictionary radicals used for indexing and learning Han characters."
  },
  {
    id: "cjk-radicals",
    name: "CJK Radicals Supplement",
    start: 0x2e80,
    end: 0x2eff,
    kind: "companion",
    accent: "#20c997",
    description: "Additional radical forms used as character components."
  },
  {
    id: "strokes",
    name: "CJK Strokes",
    start: 0x31c0,
    end: 0x31ef,
    kind: "companion",
    accent: "#e4b95f",
    description: "Stroke symbols for analysis, indexing, and teaching."
  },
  {
    id: "punctuation",
    name: "CJK Symbols and Punctuation",
    start: 0x3000,
    end: 0x303f,
    kind: "companion",
    accent: "#d78bff",
    description: "Punctuation and marks used with Chinese text."
  }
];

const cantoneseCards = [
  {
    char: "嘅",
    jyutping: "ge3",
    meaning: "Possessive and descriptive particle, similar to 的 in written standard Chinese.",
    category: "Particles",
    tags: ["possessive", "descriptor", "ending"],
    accent: "#e50914"
  },
  {
    char: "咗",
    jyutping: "zo2",
    meaning: "Perfective aspect marker for completed actions.",
    category: "Particles",
    tags: ["aspect", "completed"],
    accent: "#e50914"
  },
  {
    char: "緊",
    jyutping: "gan2",
    meaning: "Progressive aspect marker for an action in progress.",
    category: "Particles",
    tags: ["aspect", "progressive"],
    accent: "#e50914"
  },
  {
    char: "喺",
    jyutping: "hai2",
    meaning: "At, in, or located at.",
    category: "Places + Time",
    tags: ["location", "at", "in"],
    accent: "#31c7d8"
  },
  {
    char: "唔",
    jyutping: "m4",
    meaning: "Common negator meaning not.",
    category: "Particles",
    tags: ["not", "negation"],
    accent: "#e50914"
  },
  {
    char: "冇",
    jyutping: "mou5",
    meaning: "Does not have, did not, or there is not.",
    category: "Particles",
    tags: ["not have", "negative"],
    accent: "#e50914"
  },
  {
    char: "噉",
    jyutping: "gam2",
    meaning: "Like this, in this way.",
    category: "Particles",
    tags: ["manner", "this way"],
    accent: "#e50914"
  },
  {
    char: "咁",
    jyutping: "gam3",
    meaning: "So, such, this much.",
    category: "Particles",
    tags: ["degree", "so"],
    accent: "#e50914"
  },
  {
    char: "嗰",
    jyutping: "go2",
    meaning: "That; often paired with classifiers.",
    category: "Places + Time",
    tags: ["that", "demonstrative"],
    accent: "#31c7d8"
  },
  {
    char: "呢",
    jyutping: "ni1",
    meaning: "This; often paired with classifiers.",
    category: "Places + Time",
    tags: ["this", "demonstrative"],
    accent: "#31c7d8"
  },
  {
    char: "啲",
    jyutping: "di1",
    meaning: "Some, a little, or plural-like marker in colloquial writing.",
    category: "Particles",
    tags: ["some", "plural", "quantity"],
    accent: "#e50914"
  },
  {
    char: "哋",
    jyutping: "dei6",
    meaning: "Plural marker used with pronouns and people words.",
    category: "Pronouns",
    tags: ["plural", "people"],
    accent: "#20c997"
  },
  {
    char: "咩",
    jyutping: "me1",
    meaning: "Question particle; also what in colloquial expressions.",
    category: "Particles",
    tags: ["question", "what"],
    accent: "#e50914"
  },
  {
    char: "呀",
    jyutping: "aa3",
    meaning: "Sentence-final particle for softening, calling, or emphasis.",
    category: "Particles",
    tags: ["ending", "softener"],
    accent: "#e50914"
  },
  {
    char: "啦",
    jyutping: "laa1",
    meaning: "Sentence particle for suggestions, urging, or a softened close.",
    category: "Particles",
    tags: ["ending", "suggestion"],
    accent: "#e50914"
  },
  {
    char: "喇",
    jyutping: "laa3",
    meaning: "Sentence-final particle often marking a changed state.",
    category: "Particles",
    tags: ["ending", "change"],
    accent: "#e50914"
  },
  {
    char: "囉",
    jyutping: "lo1",
    meaning: "Sentence particle used to present something as obvious or settled.",
    category: "Particles",
    tags: ["ending", "obvious"],
    accent: "#e50914"
  },
  {
    char: "喎",
    jyutping: "wo3",
    meaning: "Sentence particle for reported information, reminder, or contrast.",
    category: "Particles",
    tags: ["ending", "reported"],
    accent: "#e50914"
  },
  {
    char: "啫",
    jyutping: "ze1",
    meaning: "Only, just, or nothing more than that.",
    category: "Particles",
    tags: ["only", "just"],
    accent: "#e50914"
  },
  {
    char: "咋",
    jyutping: "zaa3",
    meaning: "Only or just, often with a casual tone.",
    category: "Particles",
    tags: ["only", "just"],
    accent: "#e50914"
  },
  {
    char: "啩",
    jyutping: "gwaa3",
    meaning: "Marks uncertainty or a guess.",
    category: "Particles",
    tags: ["maybe", "uncertain"],
    accent: "#e50914"
  },
  {
    char: "噃",
    jyutping: "bo3",
    meaning: "Reminder, correction, or mild emphasis.",
    category: "Particles",
    tags: ["reminder", "emphasis"],
    accent: "#e50914"
  },
  {
    char: "㗎",
    jyutping: "gaa3",
    meaning: "Sentence-final particle often combining assertion and explanation.",
    category: "Hong Kong Writing",
    tags: ["ending", "written cantonese", "hkscs"],
    accent: "#ff8a3d"
  },
  {
    char: "㖭",
    jyutping: "tim1",
    meaning: "Also, additionally, or even more.",
    category: "Hong Kong Writing",
    tags: ["also", "addition", "hkscs"],
    accent: "#ff8a3d"
  },
  {
    char: "㩒",
    jyutping: "gam6",
    meaning: "To press, push, or click a button.",
    category: "Hong Kong Writing",
    tags: ["press", "push", "hkscs"],
    accent: "#ff8a3d"
  },
  {
    char: "𨋢",
    jyutping: "lip1",
    meaning: "Lift or elevator in Hong Kong written Cantonese.",
    category: "Hong Kong Writing",
    tags: ["lift", "elevator", "hkscs"],
    accent: "#ff8a3d"
  },
  {
    char: "佢",
    jyutping: "keoi5",
    meaning: "He, she, they, or it depending on context.",
    category: "Pronouns",
    tags: ["he", "she", "they", "it"],
    accent: "#20c997"
  },
  {
    char: "我",
    jyutping: "ngo5",
    meaning: "I or me.",
    category: "Pronouns",
    tags: ["i", "me"],
    accent: "#20c997"
  },
  {
    char: "你",
    jyutping: "nei5",
    meaning: "You.",
    category: "Pronouns",
    tags: ["you"],
    accent: "#20c997"
  },
  {
    char: "邊",
    jyutping: "bin1",
    meaning: "Which, where, or side.",
    category: "Places + Time",
    tags: ["which", "where"],
    accent: "#31c7d8"
  },
  {
    char: "度",
    jyutping: "dou6",
    meaning: "Place marker in expressions such as here or there.",
    category: "Places + Time",
    tags: ["place", "location"],
    accent: "#31c7d8"
  },
  {
    char: "陣",
    jyutping: "zan6",
    meaning: "A period of time or a while.",
    category: "Places + Time",
    tags: ["time", "while"],
    accent: "#31c7d8"
  },
  {
    char: "睇",
    jyutping: "tai2",
    meaning: "To look, see, read, or watch.",
    category: "Actions",
    tags: ["look", "see", "read", "watch"],
    accent: "#e4b95f"
  },
  {
    char: "聽",
    jyutping: "teng1",
    meaning: "To listen or hear.",
    category: "Actions",
    tags: ["listen", "hear"],
    accent: "#e4b95f"
  },
  {
    char: "講",
    jyutping: "gong2",
    meaning: "To speak, say, or talk about.",
    category: "Actions",
    tags: ["speak", "say", "talk"],
    accent: "#e4b95f"
  },
  {
    char: "食",
    jyutping: "sik6",
    meaning: "To eat.",
    category: "Actions",
    tags: ["eat"],
    accent: "#e4b95f"
  },
  {
    char: "飲",
    jyutping: "jam2",
    meaning: "To drink.",
    category: "Actions",
    tags: ["drink"],
    accent: "#e4b95f"
  },
  {
    char: "行",
    jyutping: "haang4",
    meaning: "To walk or move through a place.",
    category: "Actions",
    tags: ["walk", "go"],
    accent: "#e4b95f"
  },
  {
    char: "返",
    jyutping: "faan1",
    meaning: "To return, go back, or resume.",
    category: "Actions",
    tags: ["return", "back"],
    accent: "#e4b95f"
  },
  {
    char: "嚟",
    jyutping: "lei4",
    meaning: "To come; also used in colloquial constructions.",
    category: "Actions",
    tags: ["come"],
    accent: "#e4b95f"
  },
  {
    char: "攞",
    jyutping: "lo2",
    meaning: "To take or get.",
    category: "Actions",
    tags: ["take", "get"],
    accent: "#e4b95f"
  },
  {
    char: "俾",
    jyutping: "bei2",
    meaning: "To give, let, or by in passive constructions.",
    category: "Actions",
    tags: ["give", "let", "passive"],
    accent: "#e4b95f"
  },
  {
    char: "搵",
    jyutping: "wan2",
    meaning: "To find, look for, or earn.",
    category: "Actions",
    tags: ["find", "look for", "earn"],
    accent: "#e4b95f"
  },
  {
    char: "諗",
    jyutping: "nam2",
    meaning: "To think.",
    category: "Actions",
    tags: ["think"],
    accent: "#e4b95f"
  },
  {
    char: "瞓",
    jyutping: "fan3",
    meaning: "To sleep.",
    category: "Actions",
    tags: ["sleep"],
    accent: "#e4b95f"
  },
  {
    char: "搭",
    jyutping: "daap3",
    meaning: "To take transport, build, or connect.",
    category: "Actions",
    tags: ["ride", "connect", "transport"],
    accent: "#e4b95f"
  },
  {
    char: "買",
    jyutping: "maai5",
    meaning: "To buy.",
    category: "Actions",
    tags: ["buy"],
    accent: "#e4b95f"
  },
  {
    char: "賣",
    jyutping: "maai6",
    meaning: "To sell.",
    category: "Actions",
    tags: ["sell"],
    accent: "#e4b95f"
  },
  {
    char: "靚",
    jyutping: "leng3",
    meaning: "Beautiful, good-looking, or excellent.",
    category: "Descriptions",
    tags: ["beautiful", "good"],
    accent: "#d78bff"
  },
  {
    char: "攰",
    jyutping: "gui6",
    meaning: "Tired.",
    category: "Descriptions",
    tags: ["tired"],
    accent: "#d78bff"
  },
  {
    char: "叻",
    jyutping: "lek1",
    meaning: "Smart, capable, or skilled.",
    category: "Descriptions",
    tags: ["smart", "capable"],
    accent: "#d78bff"
  },
  {
    char: "啱",
    jyutping: "ngaam1",
    meaning: "Correct, suitable, just now, or to fit.",
    category: "Descriptions",
    tags: ["correct", "suitable", "fit"],
    accent: "#d78bff"
  },
  {
    char: "快",
    jyutping: "faai3",
    meaning: "Fast or soon.",
    category: "Descriptions",
    tags: ["fast", "soon"],
    accent: "#d78bff"
  },
  {
    char: "慢",
    jyutping: "maan6",
    meaning: "Slow.",
    category: "Descriptions",
    tags: ["slow"],
    accent: "#d78bff"
  },
  {
    char: "細",
    jyutping: "sai3",
    meaning: "Small or young.",
    category: "Descriptions",
    tags: ["small", "young"],
    accent: "#d78bff"
  },
  {
    char: "大",
    jyutping: "daai6",
    meaning: "Big or older.",
    category: "Descriptions",
    tags: ["big", "older"],
    accent: "#d78bff"
  },
  {
    char: "好",
    jyutping: "hou2",
    meaning: "Good, very, or okay depending on context.",
    category: "Descriptions",
    tags: ["good", "very"],
    accent: "#d78bff"
  }
];

const shelves = [
  { category: "Particles", label: "Sentence Particles + Grammar", note: "Aspect, endings, negation, and conversational texture." },
  { category: "Pronouns", label: "People + Pronouns", note: "Core reference words for spoken Cantonese." },
  { category: "Actions", label: "Everyday Actions", note: "High-frequency verbs that appear constantly in Cantonese writing." },
  { category: "Descriptions", label: "Descriptions", note: "Adjectives and flexible descriptive words." },
  { category: "Places + Time", label: "Places + Time", note: "Location, pointing, and time-related forms." },
  { category: "Hong Kong Writing", label: "Hong Kong Written Forms", note: "Characters strongly associated with local written Cantonese." }
];

// Externally-supplied dataset (loaded on the page before this script). Holds the bulk
// generated Cantonese/Unihan character data. May be undefined on pages that don't load
// it, which is why almost every access below uses optional chaining.
const graphData = window.CANTONESE_GRAPH_DATA;
// Code points that are Simplified-only — we exclude these so CantoHub stays Traditional.
const simplifiedCodePoints = new Set((graphData?.excludedSimplifiedHex || []).map((hexValue) => Number.parseInt(hexValue, 16)));
const blockCodePointCache = new Map();
// Per-tone accent colours (keys are the HK Cantonese tone numbers; "?" = unknown tone).
const graphToneAccents = {
  "1": "#e50914",
  "2": "#e4b95f",
  "3": "#31c7d8",
  "4": "#20c997",
  "5": "#d78bff",
  "6": "#ff8a3d",
  "?": "#9a9a9a"
};

const discoveryInitials = ["z", "j", "s", "c", "g", "h", "l", "m", "d", "w", "ng", "gw", "kw", "b", "p", "t", "n"];
const discoveryRows = [];
let filterChips = [];
const discoveryFilterGroups = [
  { label: "Discover", hint: "Beginner route", groups: ["Starter"] },
  { label: "All", hint: "Everything", groups: ["All"] },
  { label: "Core", hint: "Daily Cantonese", groups: ["Cantonese Core", "Particles", "Pronouns", "Actions", "Descriptions", "Places + Time", "Hong Kong Writing"] },
  { label: "Study Path", hint: "Grades 1-6", groups: ["Grades"] },
  { label: "Sounds", hint: "Tones + initials", groups: ["Tones", "Initials"] },
  { label: "Meanings", hint: "English trails", groups: ["Meanings"] },
  { label: "Unicode", hint: "Rare archive", groups: ["Unicode"] }
];
const rarityFilters = [
  { key: "common", label: "Common" },
  { key: "uncommon", label: "Uncommon" },
  { key: "rare", label: "Rare" },
  { key: "really-rare", label: "Really Rare" },
  { key: "ancient", label: "Ancient Rare" },
  { key: "display-risk", label: "Display Risk" }
];
const graphCardCache = new Map();
const graphSearchIndex = [];
let rarityObserver;
let shelfObserver;

// Mutable UI state for the shared discovery engine. All rendering functions read
// from here instead of reading scattered DOM values directly.
const appState = {
  activeCategory: "All",
  activeRarity: "all",
  rarityVisibleLimit: 420,
  shelfVisibleLimit: 12,
  activeBlockId: "cjk",
  offset: 0,
  pageSize: 160,
  watchlist: loadWatchlist(),
  activeDialogItem: null
};

// Cached DOM references used by the pages that load this shared script. Many of
// these selectors are optional because different pages expose different sections.
const appDom = {
  totalCount: document.querySelector("#totalCount"),
  blockCount: document.querySelector("#blockCount"),
  coreCount: document.querySelector("#coreCount"),
  searchInput: document.querySelector("#searchInput"),
  clearSearch: document.querySelector("#clearSearch"),
  categoryFilters: document.querySelector("#categoryFilters"),
  discoveryJumps: document.querySelectorAll("[data-discovery-jump]"),
  beginnerGuide: document.querySelector("#beginnerGuide"),
  rarityFilters: document.querySelectorAll("[data-rarity-filter]"),
  searchResults: document.querySelector("#searchResults"),
  searchGrid: document.querySelector("#searchGrid"),
  searchMeta: document.querySelector("#searchMeta"),
  spotlightTitle: document.querySelector("#spotlightTitle"),
  spotlightMeta: document.querySelector("#spotlightMeta"),
  featuredRow: document.querySelector("#featuredRow"),
  shelves: document.querySelector("#shelves"),
  blockGrid: document.querySelector("#blockGrid"),
  blockSelect: document.querySelector("#blockSelect"),
  activeBlockName: document.querySelector("#activeBlockName"),
  activeBlockDescription: document.querySelector("#activeBlockDescription"),
  rangeMeta: document.querySelector("#rangeMeta"),
  characterStream: document.querySelector("#characterStream"),
  prevPage: document.querySelector("#prevPage"),
  nextPage: document.querySelector("#nextPage"),
  pageMeta: document.querySelector("#pageMeta"),
  watchlistGrid: document.querySelector("#watchlistGrid"),
  clearWatchlist: document.querySelector("#clearWatchlist"),
  dialog: document.querySelector("#characterDialog"),
  dialogClose: document.querySelector(".dialog-close"),
  dialogCharacter: document.querySelector("#dialogCharacter"),
  dialogCategory: document.querySelector("#dialogCategory"),
  dialogTitle: document.querySelector("#dialogTitle"),
  dialogMeaning: document.querySelector("#dialogMeaning"),
  dialogJyutping: document.querySelector("#dialogJyutping"),
  dialogUnicode: document.querySelector("#dialogUnicode"),
  dialogBlock: document.querySelector("#dialogBlock"),
  dialogRarity: document.querySelector("#dialogRarity"),
  copyCharacter: document.querySelector("#copyCharacter"),
  saveCharacter: document.querySelector("#saveCharacter")
};

// Looks up the discovery-filter descriptor matching the currently selected category.
// Falls back to the first filter ("Discover") so callers always get a valid object.
function activeDiscoveryFilter() {
  return discoveryFilterGroups.find((filter) => filter.label === appState.activeCategory) ?? discoveryFilterGroups[0];
}

// Decides whether a given shelf belongs in the current view. "All" shows everything;
// otherwise the shelf's group has to be listed in the active filter's `groups`.
function shelfMatchesFilter(shelf) {
  if (appState.activeCategory === "All") {
    return true;
  }
  const shelfGroup = shelf.categoryGroup || shelf.category;
  return activeDiscoveryFilter().groups.includes(shelfGroup);
}

// How many (Traditional-only) code points actually live in a block, after filtering.
function countBlock(block) {
  return codePointsForBlock(block).length;
}

// Adds thousands separators so big counts like "97,000" read nicely.
function formatNumber(number) {
  return number.toLocaleString("en-US");
}

// Counts up from 0 to `target` inside `element` over `duration` ms with an ease-out
// curve. Respects prefers-reduced-motion (just snaps to the final value) and no-ops
// if the element doesn't exist on this page.
function animateCount(element, target, duration = 1200) {
  if (!element) {
    return;
  }

  const value = Number(target) || 0;
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (prefersReducedMotion) {
    element.textContent = formatNumber(value);
    return;
  }

  const start = performance.now();
  // Cubic ease-out: fast at first, slows as it nears the target. Feels less robotic.
  const easeOut = (progress) => 1 - Math.pow(1 - progress, 3);

  // One animation frame: work out how far through we are and paint that value.
  function tick(now) {
    const progress = Math.min((now - start) / duration, 1);
    const current = Math.round(value * easeOut(progress));
    element.textContent = formatNumber(current);

    if (progress < 1) {
      window.requestAnimationFrame(tick);
    } else {
      element.textContent = formatNumber(value);
    }
  }

  element.textContent = "0";
  window.requestAnimationFrame(tick);
}

// Maximum characters accepted from the search box. Anything longer cannot match a
// real entry and would only waste work, so we clamp the input defensively.
const MAX_SEARCH_LENGTH = 64;

// Returns a debounced wrapper that delays `callback` until `delay` ms after the last
// call. Used to keep keystroke-driven search from rebuilding result grids on every key.
function debounce(callback, delay = 140) {
  let timerId;
  return (...args) => {
    window.clearTimeout(timerId);
    timerId = window.setTimeout(() => callback(...args), delay);
  };
}

// Trims, length-clamps, and strips control characters from raw search input so the
// rest of the pipeline only ever sees a safe, bounded query string.
function sanitiseSearchQuery(rawValue) {
  return String(rawValue ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .slice(0, MAX_SEARCH_LENGTH)
    .trim();
}

// Escapes the five HTML-special characters so user/data text can be safely dropped
// into innerHTML strings without letting anyone inject markup. Every value we
// interpolate into a template literal below should pass through here first.
function escapeHTML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// Returns the meaning text for a card, truncated to `maxLength` with an ellipsis so
// long definitions don't blow out the card layout. Falls back to a placeholder.
function cardDefinition(item, maxLength = 92) {
  const meaning = item.meaning || "No English definition listed.";
  if (meaning.length <= maxLength) {
    return meaning;
  }
  return `${meaning.slice(0, maxLength - 1).trim()}…`;
}

// Classifies a character into a rarity tier (the coloured badges on each card).
// The logic is a deliberately ordered cascade — we check from rarest to most common
// and return on the first match, so order matters here. Blocks are the main signal:
// the further out in the supplementary planes a character lives, the rarer it is and
// the more likely a device can't even render it. Grade and definition presence are
// used as tie-breakers near the "common" end. Returns the tier descriptor used for
// the badge label, icon, and colour.
function rarityForItem(item) {
  const codePoint = getCodePoint(item.char);
  const block = item.block || getBlockForCodePoint(codePoint)?.id;
  const grade = Number(item.grade);
  const hasDefinition = Boolean(item.meaning && !item.meaning.startsWith("Unicode character outside"));

  // Plane-3 extension blocks (G/H/J) and anything at/above U+30000 are so new/rare
  // that fonts often have no glyph — flag them as a genuine display risk.
  if (block === "ext-g" || block === "ext-h" || block === "ext-j" || codePoint >= 0x30000) {
    return {
      key: "display-risk",
      label: "Display Risk",
      icon: "!",
      color: "#ff7a1a",
      description: "So rare that some phones, browsers, or fonts may show a missing-character box."
    };
  }

  // Later extension blocks plus the compatibility supplement: historical/specialist
  // forms that usually still render, but you'd rarely meet them in the wild.
  if (block === "ext-e" || block === "ext-f" || block === "ext-i" || block === "compat-supp") {
    return {
      key: "ancient",
      label: "Ancient Rare",
      icon: "◆",
      color: "#f3a43b",
      description: "Specialist or historical form from later Unicode extension blocks."
    };
  }

  // Extensions B/C/D — uncommon, mostly names and dictionary entries.
  if (block === "ext-b" || block === "ext-c" || block === "ext-d") {
    return {
      key: "really-rare",
      label: "Really Rare",
      icon: "✦",
      color: "#a875ff",
      description: "Very uncommon character, usually seen in names, dictionaries, or specialist records."
    };
  }

  // Extension A and compatibility forms, or any auto-generated card we have no real
  // definition for — uncommon but still safe to show on modern devices.
  if (block === "ext-a" || block === "compat" || (!hasDefinition && item.generated)) {
    return {
      key: "rare",
      label: "Rare",
      icon: "●",
      color: "#55a7ff",
      description: "Less common character that is still usually displayable on modern devices."
    };
  }

  // Has a study grade but it's a higher (later-learned) one — useful, just not daily.
  if (Number.isFinite(grade) && grade >= 3) {
    return {
      key: "uncommon",
      label: "Uncommon",
      icon: "●",
      color: "#38c77b",
      description: "Useful study character, but not as immediate as the daily core set."
    };
  }

  // Default: nothing flagged it as rare, so treat it as everyday/common.
  return {
    key: "common",
    label: "Common",
    icon: "●",
    color: "#9b9b9b",
    description: "High-value everyday character or common base-block form."
  };
}

// The rarity-filter descriptor currently selected, or undefined when set to "all".
function activeRarityFilter() {
  return rarityFilters.find((filter) => filter.key === appState.activeRarity);
}

// Builds the full pool of characters used when a rarity filter is active: the curated
// Cantonese cards plus every graph card, de-duplicated by character (curated wins).
function rarityCatalog() {
  const byCharacter = new Map();
  cantoneseCards.forEach((item) => byCharacter.set(item.char, item));
  graphEntries().forEach((entry) => {
    const item = graphCard(entry);
    if (!byCharacter.has(item.char)) {
      byCharacter.set(item.char, item);
    }
  });
  return [...byCharacter.values()];
}

// Keeps only the items whose rarity tier matches the active filter (or all of them
// when no rarity is selected).
function filterByActiveRarity(items) {
  if (appState.activeRarity === "all") {
    return items;
  }
  return items.filter((item) => rarityForItem(item).key === appState.activeRarity);
}

// Splits an array into fixed-size chunks — used to break a long rarity list into
// several scrollable shelves rather than one giant row.
function chunkItems(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

// Formats a code point as an upper-case hex string, zero-padded to at least 4 digits
// (e.g. 0x4e00 -> "4E00") so it matches the usual "U+XXXX" notation.
function hex(codePoint) {
  return codePoint.toString(16).toUpperCase().padStart(4, "0");
}

// Turns a code point into its actual character. Wrapped in try/catch because invalid
// code points throw — in that case we just return "" rather than crash a render.
function toCharacter(codePoint) {
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return "";
  }
}

// Code point of the first character in a string. Array.from handles surrogate pairs
// correctly, so this works for supplementary-plane characters too.
function getCodePoint(character) {
  return Array.from(character)[0]?.codePointAt(0);
}

// Human-readable "U+start-U+end" label for a block's range.
function formatRange(block) {
  return `U+${hex(block.start)}-U+${hex(block.end)}`;
}

// Finds which Unicode block (if any) a code point falls inside.
function getBlockForCodePoint(codePoint) {
  return unicodeBlocks.find((block) => codePoint >= block.start && codePoint <= block.end);
}

// True for code points we want to show — i.e. valid ones that aren't on the
// simplified-only exclusion list, since CantoHub focuses on Traditional forms.
function isTraditionalCodePoint(codePoint) {
  return Number.isFinite(codePoint) && !simplifiedCodePoints.has(codePoint);
}

// Returns every Traditional code point in a block, building and caching the list on
// first request. Caching matters because some blocks span tens of thousands of code
// points and we walk them more than once (stats, stream paging, samples).
function codePointsForBlock(block) {
  if (blockCodePointCache.has(block.id)) {
    return blockCodePointCache.get(block.id);
  }

  const codePoints = [];
  for (let codePoint = block.start; codePoint <= block.end; codePoint += 1) {
    if (isTraditionalCodePoint(codePoint)) {
      codePoints.push(codePoint);
    }
  }
  blockCodePointCache.set(block.id, codePoints);
  return codePoints;
}

// Turns one raw graph-data entry (a positional array from CANTONESE_GRAPH_DATA) into
// a full card object the rest of the app understands. The destructuring below mirrors
// the fixed column order the data is generated in. The result is also cached by
// character so we only do this conversion once per character.
function parseGraphCard(entry, category = "Unicode Cantonese") {
  // Positional unpack of the entry array — this column order is the data contract.
  const [hexValue, readings, initial, tone, block, hasSimplifiedVariant, definition = "", grade = "", core = "", strokes = ""] = entry;
  const char = toCharacter(Number.parseInt(hexValue, 16));
  const blockName = graphData?.blocks?.[block] || block || "Unicode";
  const meaning = definition || `${blockName} character with Unicode Cantonese reading data.`;
  const item = {
    char,
    jyutping: readings,
    meaning,
    category,
    // Everything searchable about the card flattened into a tag list (empties dropped)
    // so the search box can match on hex, reading, tone, block, meaning, grade, etc.
    tags: [hexValue, `U+${hexValue}`, readings, initial, `tone ${tone}`, blockName, definition, grade ? `grade ${grade}` : "", core].filter(Boolean),
    accent: graphToneAccents[tone] || "#31c7d8",
    generated: true,
    graph: true,
    hex: hexValue,
    initial,
    tone,
    block,
    blockName,
    grade,
    core,
    strokes,
    hasSimplifiedVariant: Boolean(hasSimplifiedVariant)
  };
  graphCardCache.set(char, item);
  return item;
}

// All raw character entries from the loaded graph data (empty if none loaded).
function graphEntries() {
  return graphData?.chars || [];
}

// Card object for a graph entry, served from cache when we've already parsed it.
// If a `category` override is passed we return a shallow copy with that category so
// the same underlying character can appear under different shelves without clobbering
// the cached original.
function graphCard(entry, category) {
  const [hexValue] = entry;
  const char = toCharacter(Number.parseInt(hexValue, 16));
  const cached = graphCardCache.get(char);
  if (!cached) {
    return parseGraphCard(entry, category);
  }
  return category ? { ...cached, category } : cached;
}

// Assigns a "learning stage" weight to an entry, used purely for sorting so the most
// useful characters float to the top of generated shelves. Lower = earlier/more
// useful. Order of checks defines the priority: curated cards first (0), then by
// school grade, then HK core lists, then defined CJK, then everything else ranked by
// stroke count so rare/complex forms sink to the bottom.
function graphStageWeight(entry) {
  const [hexValue, readings, initial, tone, block, hasSimplifiedVariant, definition = "", grade = "", core = "", strokes = ""] = entry;
  const char = toCharacter(Number.parseInt(hexValue, 16));
  if (cantoneseCards.some((item) => item.char === char)) {
    return 0;
  }
  if (grade) {
    return Number(grade);
  }
  if (core?.includes("H")) {
    return 7;
  }
  if (core) {
    return 8;
  }
  if (block === "cjk" && definition) {
    return 9;
  }
  if (block === "cjk") {
    return 10;
  }
  return 20 + Number.parseInt(strokes || "0", 10);
}

// Sorts entries for display without mutating the original array. Primary key is the
// stage weight above; ties break on stroke count (column 9, simpler first) and then
// on code point so the order is stable and deterministic.
function sortGraphEntries(entries) {
  return [...entries].sort((a, b) => {
    const weight = graphStageWeight(a) - graphStageWeight(b);
    if (weight !== 0) {
      return weight;
    }
    const strokesA = Number(a[9] || 99);
    const strokesB = Number(b[9] || 99);
    if (strokesA !== strokesB) {
      return strokesA - strokesB;
    }
    return Number.parseInt(a[0], 16) - Number.parseInt(b[0], 16);
  });
}

// Convenience: sort a set of entries, take the best `limit`, and turn them into cards
// tagged with the given category. This is the workhorse for building shelf contents.
function takeCards(entries, category, limit = 28) {
  return sortGraphEntries(entries).slice(0, limit).map((entry) => graphCard(entry, category));
}

// Builds the big list of discovery shelves (the curated + auto-generated rows shown on
// the home page). It's lazy and memoised: it bails early if there's no graph data or
// if `discoveryRows` was already populated, so the heavy filtering only runs once.
// The little `by*` helpers below are just readable shorthands for filtering the raw
// entries by their positional columns (grade, tone, initial, meaning regex, block).
function buildDiscoveryRows() {
  if (!graphData?.chars?.length || discoveryRows.length) {
    return discoveryRows;
  }

  const entries = graphEntries();
  // Column-based filters: [2]=initial, [3]=tone, [4]=block, [6]=definition, [7]=grade.
  // Tone/initial filters also require a definition ([6]) so shelves stay meaningful.
  const byGrade = (grade) => entries.filter((entry) => entry[7] === String(grade));
  const byTone = (tone) => entries.filter((entry) => entry[3] === String(tone) && entry[6]);
  const byInitial = (initial) => entries.filter((entry) => entry[2] === initial && entry[6]);
  const byMeaning = (pattern) => entries.filter((entry) => pattern.test(entry[6] || ""));
  const byBlock = (block) => entries.filter((entry) => entry[4] === block);
  // Factory for the meaning-based "Starter" shelves so we don't repeat the boilerplate.
  const starterShelf = (label, pattern, note, limit = 38) => ({
    label,
    note,
    categoryGroup: "Starter",
    items: takeCards(byMeaning(pattern), label, limit)
  });

  discoveryRows.push(
    {
      label: "Start Here",
      note: "Everyday Cantonese cards chosen for English speakers seeing characters for the first time.",
      categoryGroup: "Starter",
      items: cantoneseCards.slice(0, 24)
    },
    {
      label: "First Meanings To Recognize",
      note: "Simple English anchors: people, time, movement, food, numbers, and daily life.",
      categoryGroup: "Starter",
      items: takeCards(
        entries.filter((entry) => /\b(person|people|you|one|two|three|day|year|go|come|eat|drink|big|small|good)\b/i.test(entry[6] || "")),
        "First Meanings",
        42
      )
    },
    {
      label: "Shape Curiosity",
      note: "Common characters that reward close looking: stroke balance, repeated parts, and strong silhouettes.",
      categoryGroup: "Starter",
      items: takeCards(byGrade(1), "Shape Starter", 42)
    },
    {
      label: "Tiny Grammar Words",
      note: "Small Cantonese particles that change ownership, tense, mood, and sentence feel.",
      categoryGroup: "Starter",
      items: cantoneseCards.filter((item) => item.category === "Particles")
    },
    {
      label: "Everyday Action Starters",
      note: "Useful verbs for building basic recognition: look, listen, eat, drink, go, buy, and return.",
      categoryGroup: "Starter",
      items: cantoneseCards.filter((item) => item.category === "Actions")
    },
    starterShelf(
      "Numbers + Time You Can Spot",
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|day|month|year|time|morning|evening|night|now|old|new)\b/i,
      "Fast visual wins: numbers, dates, time words, and common calendar meanings."
    ),
    starterShelf(
      "People, Family, And Self",
      /\b(person|people|man|woman|child|son|daughter|father|mother|elder|you|he|she|self|friend|teacher|student|name)\b/i,
      "Characters that help beginners connect writing to people and relationships."
    ),
    starterShelf(
      "Food, Drink, And Markets",
      /\b(eat|food|meal|rice|tea|drink|wine|cook|meat|fish|market|money|buy|sell|salt|sweet)\b/i,
      "Daily-life meanings that make the character list feel less abstract."
    ),
    starterShelf(
      "Movement Through A City",
      /\b(go|come|walk|run|move|return|enter|leave|road|street|city|village|house|home|door|vehicle|cart|travel)\b/i,
      "A route-like shelf for movement, places, streets, homes, and travel."
    ),
    starterShelf(
      "Nature Shapes",
      /\b(water|fire|earth|wood|tree|mountain|river|rain|wind|sun|moon|flower|grass|bird|fish|stone|field)\b/i,
      "Characters with concrete nature meanings that are easier to picture."
    ),
    starterShelf(
      "Feelings + Descriptions",
      /\b(good|bad|beautiful|bright|dark|happy|sad|anger|fear|love|hate|tired|strong|weak|large|small|long|short)\b/i,
      "Adjectives and feeling words for building memory hooks."
    ),
    starterShelf(
      "Questions, Speech, And Text",
      /\b(question|ask|speak|talk|say|voice|sound|word|letter|character|write|read|book|learn|teach|meaning)\b/i,
      "A language-about-language shelf for speech, writing, learning, and questions."
    ),
    {
      label: "Hong Kong Street Finds",
      note: "Local written Cantonese and Hong Kong-flavoured forms that make the system feel alive.",
      categoryGroup: "Starter",
      items: [
        ...cantoneseCards.filter((item) => item.category === "Hong Kong Writing"),
        ...takeCards(byMeaning(/\b(Hong Kong|Cantonese|elevator|lift|street|market|shop|tea|money)\b/i), "HK Street Find", 28)
      ]
    },
    {
      label: "By Cantonese",
      note: "Local written Cantonese, particles, verbs, pronouns, and everyday HK forms.",
      categoryGroup: "Cantonese Core",
      items: cantoneseCards
    },
    {
      label: "Recently Studied",
      note: "Grade 1 characters with HK Cantonese readings and English meanings.",
      categoryGroup: "Grades",
      items: takeCards(byGrade(1), "Grade 1", 34)
    }
  );

  // Grades 2-6 each get their own shelf (grade 1 already added above as "Recently
  // Studied"), then one shelf per tone, then one per Jyutping initial. Generating
  // these in loops keeps the data-driven shelves consistent and easy to extend.
  for (let grade = 2; grade <= 6; grade += 1) {
    discoveryRows.push({
      label: `Grade ${grade}`,
      note: `Next layer of common study characters from Unicode kGradeLevel ${grade}.`,
      categoryGroup: "Grades",
      items: takeCards(byGrade(grade), `Grade ${grade}`, 30)
    });
  }

  for (let tone = 1; tone <= 6; tone += 1) {
    discoveryRows.push({
      label: `Tone ${tone}`,
      note: `Characters grouped by primary HK Cantonese tone ${tone}.`,
      categoryGroup: "Tones",
      items: takeCards(byTone(tone), `Tone ${tone}`, 30)
    });
  }

  for (const initial of discoveryInitials) {
    discoveryRows.push({
      label: `Initial ${initial}`,
      note: `Pronunciation shelf for Jyutping readings beginning with ${initial}.`,
      categoryGroup: "Initials",
      items: takeCards(byInitial(initial), `Initial ${initial}`, 26)
    });
  }

  // Definition-driven theme shelves: each pair is [shelf label, meaning regex]. The
  // regex is matched against the Unihan English meaning to group characters by topic.
  const meaningShelves = [
    ["People + Family", /\b(person|people|man|woman|child|son|daughter|father|mother|family|elder|you|he|she)\b/i],
    ["Speech + Text", /\b(speak|talk|say|word|letter|character|write|read|book|sound|voice)\b/i],
    ["Food + Daily Life", /\b(eat|food|meal|rice|tea|drink|wine|cook|market|money|buy|sell)\b/i],
    ["Movement + Places", /\b(go|come|walk|run|return|enter|leave|road|place|city|village|house|home)\b/i],
    ["Numbers + Time", /\b(one|two|three|four|five|six|seven|eight|nine|ten|day|month|year|time|morning|night)\b/i],
    ["Body + Feeling", /\b(hand|foot|eye|mouth|heart|body|head|face|feel|anger|happy|sad|tired)\b/i],
    ["Nature + Weather", /\b(water|fire|earth|wood|tree|mountain|river|rain|wind|sun|moon|flower|bird|fish)\b/i],
    ["Objects + Tools", /\b(tool|knife|cloth|door|cart|vessel|bowl|cup|money|jade|metal|stone)\b/i],
    ["Actions", /\b(make|do|use|hold|take|give|cut|open|close|see|look|find|learn)\b/i],
    ["Descriptions", /\b(big|small|good|bad|beautiful|bright|dark|old|new|long|short|strong|weak)\b/i]
  ];

  for (const [label, pattern] of meaningShelves) {
    discoveryRows.push({
      label,
      note: "Definition-based discovery shelf from Unihan English meanings.",
      categoryGroup: "Meanings",
      items: takeCards(byMeaning(pattern), label, 30)
    });
  }

  // Per-Unicode-block shelves for the "Unicode" archive view: [label, block id, note].
  const blockShelves = [
    ["Core CJK Defined", "cjk", "The main Traditional Chinese / Han block with English meanings."],
    ["Extension A", "ext-a", "Less common dictionary and regional forms."],
    ["Extension B", "ext-b", "Rare supplementary-plane ideographs."],
    ["Extension C", "ext-c", "Specialist rare ideograph forms."],
    ["Extension E", "ext-e", "Later rare and regional additions."],
    ["Extension F", "ext-f", "Specialist Unicode Han additions."],
    ["Deep Unicode", "ext-g", "Very rare extension forms for completionists."],
    ["Unicode News", "ext-h", "Newer additions and specialist ideographs."],
    ["Newest Releases", "ext-j", "Newest Unicode 17.0 CJK extension shelf."]
  ];

  for (const [label, block, note] of blockShelves) {
    discoveryRows.push({
      label,
      note,
      categoryGroup: "Unicode",
      items: takeCards(byBlock(block), label, 26)
    });
  }

  // Populate the flat search index once, while we already have every entry in hand,
  // so the search box can scan all graph cards without rebuilding shelves.
  graphSearchIndex.push(...entries.map((entry) => graphCard(entry)));
  return discoveryRows;
}

// Builds a card for an arbitrary code point that isn't in our curated/graph data —
// e.g. a tile the user clicked in the raw Unicode stream. Reuses the cached graph card
// if one happens to exist; otherwise synthesises a minimal placeholder card using
// whatever block it falls in.
function generatedCharacter(codePoint) {
  const existingGraphCard = graphCardCache.get(toCharacter(codePoint));
  if (existingGraphCard) {
    return existingGraphCard;
  }

  const block = getBlockForCodePoint(codePoint);
  return {
    char: toCharacter(codePoint),
    jyutping: "Not in local Cantonese core list",
    meaning: block ? `${block.name} code position.` : "Unicode character outside the configured Han blocks.",
    category: block?.kind === "companion" ? "Unicode Companion" : "Unicode Han",
    tags: [hex(codePoint), block?.name ?? "unicode"],
    accent: block?.accent ?? "#31c7d8",
    generated: true
  };
}

// Resolves a character string to its best available card: curated first, then a cached
// graph card, falling back to a generated placeholder so this never returns undefined.
function getCardByCharacter(character) {
  return cantoneseCards.find((item) => item.char === character) ?? graphCardCache.get(character) ?? generatedCharacter(getCodePoint(character));
}

// Reads the saved-character watchlist out of localStorage. Wrapped in try/catch since
// storage can be unavailable (private mode) or hold corrupt JSON — either way we just
// start from an empty list rather than letting the whole app fail to load.
function loadWatchlist() {
  try {
    return JSON.parse(localStorage.getItem("cantonese-watchlist") || "[]");
  } catch {
    return [];
  }
}

// Persists the current watchlist back to localStorage as JSON.
function saveWatchlist() {
  localStorage.setItem("cantonese-watchlist", JSON.stringify(appState.watchlist));
}

// Whether a character is already on the watchlist.
function isSaved(character) {
  return appState.watchlist.includes(character);
}

// Adds or removes a character from the watchlist, then persists and re-renders.
// `force` lets callers force a specific state (true = ensure saved); when omitted it
// just flips whatever the current state is. Always saves + refreshes the UI after.
function toggleSaved(character, force) {
  const exists = isSaved(character);
  const shouldSave = typeof force === "boolean" ? force : !exists;

  if (shouldSave && !exists) {
    appState.watchlist.push(character);
  }

  if (!shouldSave && exists) {
    appState.watchlist = appState.watchlist.filter((item) => item !== character);
  }

  saveWatchlist();
  renderWatchlist();
  updateDialogSaveButton();
}

// Supplementary-plane characters (U+20000 and up) are the ones fonts most often can't
// render, so for those we show a styled placeholder instead of a broken tofu box.
function needsGlyphPlaceholder(item) {
  const codePoint = getCodePoint(item.char);
  return Number.isFinite(codePoint) && codePoint >= 0x20000;
}

// HTML for the "font said nope" placeholder shown in place of an unrenderable glyph.
// `context` switches between the card layout and the larger dialog layout. The code
// label is escaped before going into the markup string.
function glyphPlaceholderMarkup(item, context = "card") {
  const codePoint = getCodePoint(item.char);
  const codeLabel = Number.isFinite(codePoint) ? `U+${hex(codePoint)}` : "Rare glyph";
  const className = context === "dialog" ? "glyph-placeholder glyph-placeholder-dialog" : "poster-main poster-main-placeholder";

  return `
    <span class="${className}" aria-label="${escapeHTML(codeLabel)} glyph placeholder">
      <span class="glyph-placeholder-mark" aria-hidden="true">?</span>
      <span class="glyph-placeholder-copy">
        <strong>${escapeHTML(codeLabel)}</strong>
        <small>font said nope</small>
      </span>
    </span>
  `;
}

// Builds one clickable poster card for a character. `compact` slightly shortens the
// definition for dense carousels; `index` staggers the entrance animation. Colours come
// from the rarity tier, the glyph falls back to a placeholder when needed, and clicking
// opens the detail dialog. Everything interpolated into innerHTML is escaped.
function makeCard(item, compact = false, index = 0) {
  const button = document.createElement("button");
  const rarity = rarityForItem(item);
  button.type = "button";
  button.className = `poster-card rarity-${rarity.key}`;
  button.style.setProperty("--accent", rarity.color);
  button.style.setProperty("--rarity-color", rarity.color);
  // Stagger the fade-in, but cap at the 8th card so a long row doesn't end up with a
  // visibly slow cascade.
  button.style.setProperty("--card-delay", `${Math.min(index, 8) * 18}ms`);
  button.setAttribute("aria-label", `${item.char} ${item.jyutping}`);

  const saved = isSaved(item.char);
  const definition = cardDefinition(item, compact ? 88 : 124);
  const mainGlyph = needsGlyphPlaceholder(item) ? glyphPlaceholderMarkup(item) : `<span class="poster-main">${escapeHTML(item.char)}</span>`;
  button.innerHTML = `
    <span class="save-badge" aria-hidden="true">${saved ? "✓" : "+"}</span>
    <span class="poster-tags">
      <span class="poster-tag">${escapeHTML(item.hex ? `U+${item.hex}` : item.category)}</span>
      <span class="rarity-badge"><span aria-hidden="true">${rarity.icon}</span>${escapeHTML(rarity.label)}</span>
    </span>
    ${mainGlyph}
    <span class="poster-title">${escapeHTML(item.jyutping)}</span>
    <span class="poster-meta">${escapeHTML(item.category)}</span>
    <span class="poster-note"><span class="poster-note-label">Meaning</span>${escapeHTML(definition)}</span>
  `;

  button.addEventListener("click", () => openDialog(item));
  return button;
}

// Wraps a list of cards in a horizontally-scrolling carousel with prev/next buttons.
// The buttons don't wire their own handlers — they carry data attributes and a shared
// delegated click listener (in bindEvents) does the scrolling, so we avoid one listener
// per arrow. `id` ties the buttons to their scroll row.
function createCarousel(label, items, id) {
  const shell = document.createElement("div");
  shell.className = "carousel-shell";

  const prev = document.createElement("button");
  prev.type = "button";
  prev.className = "carousel-button carousel-prev";
  prev.textContent = "‹";
  prev.setAttribute("aria-label", `Scroll ${label} left`);
  prev.dataset.carouselTarget = id;
  prev.dataset.carouselDirection = "-1";

  const row = document.createElement("div");
  row.className = "poster-row";
  row.id = id;
  row.setAttribute("aria-label", label);
  row.append(...items.map((item, index) => makeCard(item, true, index)));

  const next = document.createElement("button");
  next.type = "button";
  next.className = "carousel-button carousel-next";
  next.textContent = "›";
  next.setAttribute("aria-label", `Scroll ${label} right`);
  next.dataset.carouselTarget = id;
  next.dataset.carouselDirection = "1";

  shell.append(prev, row, next);
  return shell;
}

// Smoothly scrolls a carousel row one "page" left or right (direction -1 / +1). We
// scroll by whichever is bigger: roughly one card+gap, or 78% of the visible width, so
// it advances nicely whether cards are big or small.
function scrollCarousel(row, direction) {
  if (!row) {
    return;
  }
  const card = row.querySelector(".poster-card");
  const cardWidth = card ? card.getBoundingClientRect().width : 340;
  const gap = Number.parseFloat(getComputedStyle(row).columnGap || getComputedStyle(row).gap || "0") || 0;
  const amount = Math.max(cardWidth + gap, row.clientWidth * 0.78);
  row.scrollBy({ left: amount * direction, behavior: "smooth" });
}

// Fills in the three hero counters (total Han positions, number of blocks, core node
// count), each with the count-up animation. Only runs where those elements exist.
function renderStats() {
  const totalHan = unicodeBlocks.filter((block) => block.kind === "han").reduce((sum, block) => sum + countBlock(block), 0);
  animateCount(appDom.totalCount, totalHan, 1500);
  animateCount(appDom.blockCount, unicodeBlocks.length, 900);
  animateCount(appDom.coreCount, graphData?.meta?.traditionalNodeCount || cantoneseCards.length, 1300);
}

// Renders the discovery category chips and keeps their active state in sync with
// appState. The beginner guide only shows in the default "Discover" view with no rarity
// filter applied.
function renderFilters() {
  appDom.beginnerGuide?.classList.toggle("is-hidden", appState.activeCategory !== "Discover" || appState.activeRarity !== "all");

  // Build the chips once, then only update active classes on later calls so the
  // transition can animate and keyboard focus is preserved across clicks.
  if (!filterChips.length) {
    filterChips = discoveryFilterGroups.map((filter) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "filter-chip";
      button.dataset.category = filter.label;
      button.innerHTML = `<strong>${escapeHTML(filter.label)}</strong><small>${escapeHTML(filter.hint)}</small>`;
      button.addEventListener("click", () => {
        selectDiscoveryCategory(filter.label);
      });
      return button;
    });
    appDom.categoryFilters.replaceChildren(...filterChips);
  }

  filterChips.forEach((button) => {
    const isActive = button.dataset.category === appState.activeCategory;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
}

// Switches the active discovery category and re-renders everything that depends on it.
// Picking a category clears any rarity filter and resets the lazy-load limits so the
// new view starts from the top. `shouldScroll` jumps to the spotlight section, used
// when the change came from a "jump" link elsewhere on the page.
function selectDiscoveryCategory(label, shouldScroll = false) {
  appState.activeCategory = label;
  appState.activeRarity = "all";
  appState.rarityVisibleLimit = 420;
  appState.shelfVisibleLimit = 12;
  renderFilters();
  renderRarityFilters();
  renderFeatured();
  renderShelves();

  if (shouldScroll) {
    document.querySelector("#spotlight")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

// Syncs the active/aria-pressed state of the rarity filter buttons with appState.
function renderRarityFilters() {
  appDom.rarityFilters.forEach((button) => {
    const isActive = button.dataset.rarityFilter === appState.activeRarity;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
}

// The card set for the current view, applying rarity and category filters in turn.
// When a rarity is active we widen the pool to the whole catalog; otherwise we stick to
// the curated cards. If category filtering ends up empty we fall back to the unfiltered
// rarity list so the page is never blank.
function filteredCards() {
  const source = appState.activeRarity === "all" ? cantoneseCards : rarityCatalog();
  const rarityFiltered = filterByActiveRarity(source);
  if (appState.activeCategory === "All" || appState.activeRarity !== "all") {
    return rarityFiltered;
  }
  const activeGroups = activeDiscoveryFilter().groups;
  const filtered = rarityFiltered.filter((item) => activeGroups.includes(item.category));
  return filtered.length ? filtered : rarityFiltered;
}

// Renders the spotlight/featured row at the top of the discovery area. When no rarity
// filter is on, it features the first matching discovery shelf (with its title + note);
// otherwise it just shows the first 24 filtered cards.
function renderFeatured() {
  const firstDiscoveryRow = buildDiscoveryRows().find((row) => shelfMatchesFilter(row));
  const cards =
    appState.activeRarity === "all" && firstDiscoveryRow?.items?.length
      ? firstDiscoveryRow.items.slice(0, 24)
      : filteredCards().slice(0, 24);
  appDom.spotlightTitle.textContent = firstDiscoveryRow?.label ?? "Featured";
  appDom.spotlightMeta.textContent = firstDiscoveryRow?.note ?? "Characters selected from the current view.";
  appDom.featuredRow.replaceChildren(...cards.map((item, index) => makeCard(item, false, index)));
}

// Prepares the shelves shown when a rarity filter is active. Pulls every catalog item
// of that tier, caps it at the current lazy-load limit, then splits the visible slice
// into chunks of 72 so each renders as its own "Volume" shelf. Returns the totals plus
// the shelf descriptors so the caller can also show a "load more" prompt.
function buildRarityShelves() {
  const filter = activeRarityFilter();
  const label = filter?.label ?? "Rarity";
  const matches = rarityCatalog().filter((item) => rarityForItem(item).key === appState.activeRarity);
  const visible = matches.slice(0, appState.rarityVisibleLimit);
  const chunks = chunkItems(visible, 72);

  return {
    total: matches.length,
    shown: visible.length,
    shelves: chunks.map((items, index) => ({
      label: index === 0 ? `${label} Characters` : `${label} Characters · Volume ${index + 1}`,
      note:
        index === chunks.length - 1
          ? `${formatNumber(visible.length)} of ${formatNumber(matches.length)} loaded. Keep scrolling to stream more.`
          : `Rarity-filtered shelf ${index + 1}.`,
      categoryGroup: "Rarity",
      items
    }))
  };
}

// Adds the "load more" affordance under the rarity shelves when there's more to show.
// It works two ways: an explicit button, plus an IntersectionObserver that auto-loads
// the next batch when the loader scrolls near the viewport (infinite scroll). Bails out
// when nothing's left, or when no rarity filter is active.
function appendRarityLoader(shown, total) {
  if (appState.activeRarity === "all" || shown >= total) {
    return;
  }

  const loader = document.createElement("section");
  loader.className = "shelf rarity-loader";
  loader.innerHTML = `
    <button type="button" class="secondary-action" id="loadMoreRarity">
      Load more ${formatNumber(Math.min(420, total - shown))} characters
    </button>
  `;
  appDom.shelves.append(loader);

  // Raise the visible limit by a batch and re-render. renderShelves rebuilds the loader
  // afterwards, so each click/scroll naturally sets up the next one.
  const loadMore = () => {
    appState.rarityVisibleLimit += 420;
    renderFeatured();
    renderShelves();
  };

  const button = loader.querySelector("#loadMoreRarity");
  button.addEventListener("click", loadMore);

  // Tear down any previous observer before making a new one so we never leak observers
  // or fire two at once. If the browser lacks IntersectionObserver, the button still
  // works as a manual fallback.
  rarityObserver?.disconnect();
  if (!("IntersectionObserver" in window)) {
    return;
  }

  // rootMargin pre-loads ~520px before the loader is actually visible, so the next batch
  // is usually ready by the time the user reaches the bottom. Disconnect on first hit so
  // it only fires once per loader.
  rarityObserver = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      rarityObserver?.disconnect();
      loadMore();
    }
  }, { rootMargin: "520px" });
  rarityObserver.observe(loader);
}

// Same idea as appendRarityLoader, but for the main discovery shelves: a "load more
// shelves" button plus an IntersectionObserver that reveals 8 more shelves at a time as
// the user scrolls down. No-op once every shelf is on screen.
function appendShelfLoader(shown, total) {
  if (shown >= total) {
    return;
  }

  const loader = document.createElement("section");
  loader.className = "shelf shelf-loader";
  loader.innerHTML = `
    <button type="button" class="secondary-action" id="loadMoreShelves">
      Load more shelves (${formatNumber(total - shown)} left)
    </button>
  `;
  appDom.shelves.append(loader);

  const loadMoreShelves = () => {
    appState.shelfVisibleLimit += 8;
    renderShelves();
  };

  const button = loader.querySelector("#loadMoreShelves");
  button.addEventListener("click", loadMoreShelves);

  // Clear the old observer first; fall back to the manual button if unsupported.
  shelfObserver?.disconnect();
  if (!("IntersectionObserver" in window)) {
    return;
  }

  // Slightly larger pre-load margin than the rarity loader since shelves are taller.
  shelfObserver = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      shelfObserver?.disconnect();
      loadMoreShelves();
    }
  }, { rootMargin: "620px" });
  shelfObserver.observe(loader);
}

// Picks a CSS variant class for a shelf based on its position, purely for visual
// rhythm so the page isn't a monotonous stack of identical rows. The pattern differs
// per view: "Discover" gets the most varied layout (hero/wide/compact/spotlight),
// "All" and the rest get a lighter sprinkle.
function shelfVariantClass(index) {
  if (appState.activeCategory === "Discover") {
    if (index === 0 || index === 5) {
      return " shelf-hero";
    }

    if (index === 2 || index === 8) {
      return " shelf-wide";
    }

    if (index === 4 || index === 9) {
      return " shelf-compact";
    }

    return index % 3 === 0 ? " shelf-spotlight" : "";
  }

  if (appState.activeCategory === "All") {
    return index % 5 === 0 ? " shelf-wide" : "";
  }

  return index % 4 === 0 ? " shelf-spotlight" : "";
}

// The main shelf renderer. Two distinct paths: when a rarity filter is active it shows
// the chunked rarity volumes; otherwise it shows the discovery + base category shelves
// filtered to the active category, capped by the lazy-load limit. Old observers are
// disconnected up front so we don't keep stale infinite-scroll watchers around after a
// re-render.
function renderShelves() {
  rarityObserver?.disconnect();
  shelfObserver?.disconnect();

  // --- Rarity-filter path: render the pre-chunked "Volume" shelves and a loader. ---
  if (appState.activeRarity !== "all") {
    const rarityData = buildRarityShelves();
    const shelfElements = rarityData.shelves.map((shelf, index) => {
      const section = document.createElement("section");
      section.className = `shelf${appState.activeCategory === "Discover" && index % 3 === 0 ? " shelf-spotlight" : ""}`;
      section.style.setProperty("--shelf-delay", `${Math.min(index, 8) * 36}ms`);
      section.innerHTML = `
        <div class="shelf-heading">
          <h3>${shelf.label}</h3>
          <p>${shelf.items.length} shown here · ${shelf.note}</p>
        </div>
      `;
      section.append(createCarousel(shelf.label, shelf.items, `rarityRow-${appState.activeRarity}-${index}`));
      return section;
    });

    appDom.shelves.replaceChildren(...shelfElements);
    appendRarityLoader(rarityData.shown, rarityData.total);
    return;
  }

  // --- Normal path: curated category shelves built from the static `shelves` config. ---
  const baseRows = shelves.map((shelf) => ({
    ...shelf,
    label: shelf.label,
    note: shelf.note,
    categoryGroup: shelf.category,
    items: cantoneseCards.filter((item) => item.category === shelf.category)
  }));

  // Combine generated discovery rows with the curated base rows, drop any empty shelves,
  // and keep only those matching the active category filter.
  const matchingShelves = [...buildDiscoveryRows(), ...baseRows]
    .filter((shelf) => shelf.items?.length)
    .filter(shelfMatchesFilter);

  const visibleShelves = matchingShelves.slice(0, appState.shelfVisibleLimit);
  const shelfElements = visibleShelves
    .map((shelf, index) => {
      const section = document.createElement("section");
      section.className = `shelf${shelfVariantClass(index)}`;
      section.style.setProperty("--shelf-delay", `${Math.min(index, 8) * 36}ms`);
      section.innerHTML = `
        <div class="shelf-heading">
          <h3>${shelf.label}</h3>
          <p>${shelf.items.length} characters · ${shelf.note}</p>
        </div>
      `;

      section.append(createCarousel(shelf.label, shelf.items, `shelfRow-${appState.activeCategory.replace(/\W+/g, "-")}-${index}`));

      return section;
    })
    .filter(Boolean);

  appDom.shelves.replaceChildren(...shelfElements);
  appendShelfLoader(visibleShelves.length, matchingShelves.length);
}

// Renders the grid of Unicode block cards. Clicking a block either scrolls to the
// stream on the same page, or (when the stream lives on its own page) stashes the chosen
// block in sessionStorage and navigates to stream.html so the choice carries over.
function renderBlocks() {
  appDom.blockGrid.replaceChildren(
    ...unicodeBlocks.map((block) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "block-card";
      button.style.setProperty("--accent", block.accent);
      button.innerHTML = `
        <strong>${block.name}</strong>
        <span>${formatRange(block)} · ${formatNumber(countBlock(block))} positions</span>
        <span>${block.description}</span>
        <span class="block-sample" aria-hidden="true">${sampleForBlock(block)}</span>
      `;
      button.addEventListener("click", () => {
        const stream = document.querySelector("#stream");
        if (stream) {
          chooseBlock(block.id);
          stream.scrollIntoView({ behavior: "smooth", block: "start" });
        } else {
          // Blocks live on their own page now — carry the choice to the Stream page.
          try {
            sessionStorage.setItem("cantohub:active-block", block.id);
          } catch {}
          window.location.href = "stream.html";
        }
      });
      return button;
    })
  );
}

// Picks three representative sample characters spread across a block (start, quarter,
// half) to preview it on the block card. Step is clamped to at least 1 for tiny blocks.
function sampleForBlock(block) {
  const codePoints = codePointsForBlock(block);
  const step = Math.max(1, Math.floor(codePoints.length / 4));
  return [codePoints[0], codePoints[step], codePoints[step * 2]]
    .filter(Number.isFinite)
    .map(toCharacter)
    .join("");
}

// Populates the block <select> dropdown (Stream page) with one option per block and
// sets it to the currently active block.
function renderBlockSelect() {
  appDom.blockSelect.replaceChildren(
    ...unicodeBlocks.map((block) => {
      const option = document.createElement("option");
      option.value = block.id;
      option.textContent = `${block.name} (${formatRange(block)})`;
      return option;
    })
  );
  appDom.blockSelect.value = appState.activeBlockId;
}

// Switches the active block: resets paging to the first page, syncs the dropdown,
// remembers the choice in sessionStorage (so it survives a page hop), and re-renders
// the stream.
function chooseBlock(blockId) {
  appState.activeBlockId = blockId;
  appState.offset = 0;
  if (appDom.blockSelect) {
    appDom.blockSelect.value = blockId;
  }
  try {
    sessionStorage.setItem("cantohub:active-block", blockId);
  } catch {}
  renderStream();
}

// The block object currently selected, defaulting to the first block if the id is bad.
function activeBlock() {
  return unicodeBlocks.find((block) => block.id === appState.activeBlockId) ?? unicodeBlocks[0];
}

// Renders one page of the raw character stream for the active block. Works out the
// current page window from appState.offset/pageSize, builds a tile per code point into a
// document fragment (one DOM insert instead of many), updates the heading/range meta,
// and enables/disables the prev/next buttons at the ends of the list.
function renderStream() {
  if (!appDom.characterStream) {
    return;
  }
  const block = activeBlock();
  const codePoints = codePointsForBlock(block);
  const total = codePoints.length;
  const startIndex = appState.offset;
  const endIndex = Math.min(total, startIndex + appState.pageSize);
  const fragment = document.createDocumentFragment();

  for (let index = startIndex; index < endIndex; index += 1) {
    const codePoint = codePoints[index];
    const character = toCharacter(codePoint);
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "character-tile";
    tile.textContent = character;
    tile.title = `U+${hex(codePoint)}`;
    tile.setAttribute("aria-label", `${character} U+${hex(codePoint)}`);
    tile.addEventListener("click", () => openDialog(generatedCharacter(codePoint)));
    fragment.append(tile);
  }

  appDom.activeBlockName.textContent = block.name;
  appDom.activeBlockDescription.textContent = block.description;
  appDom.rangeMeta.textContent = `${formatRange(block)} · ${formatNumber(total)} positions`;
  appDom.characterStream.replaceChildren(fragment);
  appDom.prevPage.disabled = appState.offset === 0;
  appDom.nextPage.disabled = endIndex >= total;
  appDom.pageMeta.textContent = `${formatNumber(startIndex + 1)}-${formatNumber(endIndex)} of ${formatNumber(total)}`;
}

// The search engine. Gathers matches from several sources and merges them, de-duped by
// character (so the same character can't appear twice). Sources, in priority order:
//   1. curated Cantonese cards (substring match across all their fields)
//   2. typed-in characters that are real Traditional code points
//   3. a "U+XXXX" / hex code typed directly
//   4. the generated graph index (capped at 80 so a broad query stays responsive)
// Returns an array of card objects ready to render.
function searchCards(query) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  // Curated cards: build a lowercase haystack from every field and substring-match it.
  const curatedMatches = cantoneseCards.filter((item) => {
    const haystack = [item.char, item.jyutping, item.meaning, item.category, ...item.tags].join(" ").toLowerCase();
    return haystack.includes(normalized);
  });

  const graphMatches = graphSearchIndex
    .filter((item) => {
      const haystack = [item.char, item.jyutping, item.meaning, item.category, ...item.tags].join(" ").toLowerCase();
      return haystack.includes(normalized);
    })
    .slice(0, 80);

  // If the user literally pasted/typed a CJK character, look it up directly. We only
  // accept ones that fall in a known block and are Traditional.
  const directCharacters = Array.from(query)
    .filter((character) => {
      const codePoint = character.codePointAt(0);
      return getBlockForCodePoint(codePoint) && isTraditionalCodePoint(codePoint);
    })
    .map((character) => getCardByCharacter(character));

  // Allow searching by code point: "4E00" or "U+4E00". Build a card if it's valid.
  const hexMatch = normalized.match(/^(?:u\+)?([0-9a-f]{4,6})$/i);
  const hexCharacter = [];
  if (hexMatch) {
    const codePoint = Number.parseInt(hexMatch[1], 16);
    if (Number.isFinite(codePoint) && getBlockForCodePoint(codePoint) && isTraditionalCodePoint(codePoint)) {
      hexCharacter.push(generatedCharacter(codePoint));
    }
  }

  // Merge all sources keyed by character. Because a Map keeps the first insertion's
  // position but later sets overwrite the value, listing curated matches first gives
  // them priority while still de-duplicating against the graph results.
  const byKey = new Map();
  [...curatedMatches, ...directCharacters, ...hexCharacter, ...graphMatches].forEach((item) => {
    if (item?.char) {
      byKey.set(item.char, item);
    }
  });

  return [...byKey.values()];
}

// Reads the search box, sanitises it, runs the search, and paints the results grid.
// Handles the empty-query case (hide the panel), the no-results case (a friendly hint),
// and scrolls the panel into view the first time it appears.
function renderSearch() {
  const query = sanitiseSearchQuery(appDom.searchInput.value);
  const results = searchCards(query);
  const wasHidden = appDom.searchResults.classList.contains("is-hidden");

  if (!query) {
    appDom.searchResults.classList.add("is-hidden");
    appDom.searchGrid.replaceChildren();
    appDom.searchMeta.textContent = "";
    return;
  }

  appDom.searchResults.classList.remove("is-hidden");
  appDom.searchMeta.textContent = `${results.length} result${results.length === 1 ? "" : "s"}`;
  if (wasHidden) {
    requestAnimationFrame(() => appDom.searchResults.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  if (!results.length) {
    const empty = document.createElement("p");
    empty.className = "section-meta";
    empty.textContent = "No local match. Try a Cantonese particle, Jyutping, English meaning, or Unicode value.";
    empty.style.textAlign = "left";
    appDom.searchGrid.replaceChildren(empty);
    return;
  }

  appDom.searchGrid.replaceChildren(...results.map((item, index) => makeCard(item, false, index)));
}

// Opens the character detail dialog for a card and fills in every field: the big glyph
// (or placeholder), category, meaning, Jyutping, code point, block, and rarity pill.
// Accent colours follow the rarity tier. Uses the native <dialog>.showModal() when
// available and falls back to an `open` attribute on older browsers.
function openDialog(item) {
  const codePoint = getCodePoint(item.char);
  const block = Number.isFinite(codePoint) ? getBlockForCodePoint(codePoint) : null;
  const rarity = rarityForItem(item);
  appState.activeDialogItem = item;

  appDom.dialog.style.setProperty("--accent", rarity.color);
  appDom.dialog.style.setProperty("--rarity-color", rarity.color);
  if (needsGlyphPlaceholder(item)) {
    appDom.dialogCharacter.innerHTML = glyphPlaceholderMarkup(item, "dialog");
  } else {
    appDom.dialogCharacter.textContent = item.char;
  }
  appDom.dialogCategory.textContent = item.category;
  appDom.dialogTitle.textContent = needsGlyphPlaceholder(item) && Number.isFinite(codePoint) ? `Rare glyph ${hex(codePoint)}` : item.char;
  appDom.dialogMeaning.textContent = item.meaning;
  appDom.dialogJyutping.textContent = item.jyutping || "No Jyutping in local data";
  appDom.dialogUnicode.textContent = Number.isFinite(codePoint) ? `U+${hex(codePoint)}` : "Unknown";
  appDom.dialogBlock.textContent = block ? `${block.name} · ${formatRange(block)}` : "Outside configured blocks";
  appDom.dialogRarity.innerHTML = `<span class="rarity-pill rarity-${rarity.key}"><span aria-hidden="true">${rarity.icon}</span>${escapeHTML(rarity.label)}</span><small>${escapeHTML(rarity.description)}</small>`;
  updateDialogSaveButton();
  appDom.copyCharacter.textContent = "Copy Character";

  if (typeof appDom.dialog.showModal === "function") {
    appDom.dialog.showModal();
  } else {
    appDom.dialog.setAttribute("open", "");
  }
}

// Closes the detail dialog if it's currently open.
function closeDialog() {
  if (appDom.dialog.open) {
    appDom.dialog.close();
  }
}

// Keeps the dialog's save button label in sync with whether the shown character is on
// the watchlist ("Saved" vs "Add To List").
function updateDialogSaveButton() {
  if (!appState.activeDialogItem) {
    return;
  }
  appDom.saveCharacter.textContent = isSaved(appState.activeDialogItem.char) ? "Saved" : "Add To List";
}

// Copies text to the clipboard. Tries the modern async clipboard API first, then falls
// back to the old hidden-textarea + execCommand("copy") trick for browsers/contexts
// (e.g. non-secure origins) where the API isn't available.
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

// Renders the saved-characters grid on the watchlist page. Shows an empty-state message
// when nothing's saved, otherwise resolves each saved character back to a card and
// renders it. No-op on pages without a watchlist grid.
function renderWatchlist() {
  if (!appDom.watchlistGrid) {
    return;
  }
  if (!appState.watchlist.length) {
    const empty = document.createElement("p");
    empty.className = "section-meta";
    empty.textContent = "Saved characters will appear here.";
    empty.style.textAlign = "left";
    appDom.watchlistGrid.replaceChildren(empty);
    return;
  }

  appDom.watchlistGrid.replaceChildren(...appState.watchlist.map((character, index) => makeCard(getCardByCharacter(character), false, index)));
}

// Wires up every interactive element once at startup: search, rarity/category filters,
// carousel arrows (via one delegated listener), block select + paging, and all the
// dialog/watchlist buttons. Uses optional chaining throughout because each page only has
// some of these elements.
function bindEvents() {
  // Debounce keystrokes so the result grid is rebuilt once the user pauses, not on
  // every character — important because each query scans the full character index.
  appDom.searchInput?.addEventListener("input", debounce(renderSearch, 140));
  appDom.clearSearch?.addEventListener("click", () => {
    appDom.searchInput.value = "";
    renderSearch();
    appDom.searchInput.focus();
  });

  appDom.rarityFilters.forEach((button) => {
    button.addEventListener("click", () => {
      // Clicking the already-active rarity toggles it back off ("all"). Picking a rarity
      // resets the category to "All" and the lazy-load limits before re-rendering.
      const nextRarity = button.dataset.rarityFilter;
      appState.activeRarity = appState.activeRarity === nextRarity ? "all" : nextRarity;
      appState.activeCategory = "All";
      appState.rarityVisibleLimit = 420;
      appState.shelfVisibleLimit = 12;
      renderFilters();
      renderRarityFilters();
      renderFeatured();
      renderShelves();
      document.querySelector("#shelves")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  appDom.discoveryJumps.forEach((button) => {
    button.addEventListener("click", () => {
      selectDiscoveryCategory(button.dataset.discoveryJump || "Discover", true);
    });
  });

  // One delegated listener handles every carousel arrow, present and future. Carousels
  // are created dynamically, so listening on document means we don't have to re-bind each
  // time shelves re-render. The arrow's data attributes say which row and which way.
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-carousel-target]");
    if (!button) {
      return;
    }
    event.preventDefault();
    const row = document.getElementById(button.dataset.carouselTarget);
    scrollCarousel(row, Number(button.dataset.carouselDirection || 1));
  });

  appDom.blockSelect?.addEventListener("change", (event) => chooseBlock(event.target.value));

  appDom.prevPage?.addEventListener("click", () => {
    appState.offset = Math.max(0, appState.offset - appState.pageSize);
    renderStream();
  });

  appDom.nextPage?.addEventListener("click", () => {
    // Advance one page but never past the last item.
    const block = activeBlock();
    appState.offset = Math.min(countBlock(block) - 1, appState.offset + appState.pageSize);
    renderStream();
  });

  appDom.dialogClose?.addEventListener("click", closeDialog);
  // Click on the dialog's backdrop (the element itself, not its content) closes it.
  appDom.dialog?.addEventListener("click", (event) => {
    if (event.target === appDom.dialog) {
      closeDialog();
    }
  });

  appDom.copyCharacter?.addEventListener("click", async () => {
    if (!appState.activeDialogItem) {
      return;
    }
    await copyText(appState.activeDialogItem.char);
    appDom.copyCharacter.textContent = "Copied";
  });

  appDom.saveCharacter?.addEventListener("click", () => {
    if (!appState.activeDialogItem) {
      return;
    }
    toggleSaved(appState.activeDialogItem.char, true);
  });

  appDom.clearWatchlist?.addEventListener("click", () => {
    // Wipe the whole watchlist, persist the empty list, and refresh the UI.
    appState.watchlist = [];
    saveWatchlist();
    renderWatchlist();
    updateDialogSaveButton();
  });

  // Escape closes the dialog from anywhere (belt-and-braces alongside native <dialog>).
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeDialog();
    }
  });
}

// Entry point. Restores the last-viewed block from sessionStorage, then renders only the
// sections that actually exist on the current page (each render is guarded by a DOM
// check), and finally binds all the event listeners. Runs immediately at the bottom of
// the file.
function init() {
  // Each section now lives on its own page, so only render what this page contains.
  let savedBlock = null;
  try {
    savedBlock = sessionStorage.getItem("cantohub:active-block");
  } catch {}
  if (savedBlock && unicodeBlocks.some((block) => block.id === savedBlock)) {
    appState.activeBlockId = savedBlock;
  }

  if (appDom.totalCount) renderStats();
  if (appDom.categoryFilters) renderFilters();
  if (appDom.rarityFilters.length) renderRarityFilters();
  if (appDom.featuredRow) renderFeatured();
  if (appDom.shelves) renderShelves();
  if (appDom.blockGrid) renderBlocks();
  if (appDom.blockSelect) renderBlockSelect();
  if (appDom.characterStream) renderStream();
  if (appDom.watchlistGrid) renderWatchlist();
  bindEvents();
}

init();
