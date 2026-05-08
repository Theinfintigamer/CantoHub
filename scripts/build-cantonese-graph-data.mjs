import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const sourceDir = process.argv[2] || "/private/tmp/unihan";
const readingsFile = path.join(sourceDir, "Unihan_Readings.txt");
const variantsFile = path.join(sourceDir, "Unihan_Variants.txt");
const dictionaryLikeFile = path.join(sourceDir, "Unihan_DictionaryLikeData.txt");
const irgSourcesFile = path.join(sourceDir, "Unihan_IRGSources.txt");
const outputFile = path.join(root, "data", "cantonese-graph-data.js");

const blocks = [
  ["ext-a", "Extension A", 0x3400, 0x4dbf],
  ["cjk", "CJK Unified Ideographs", 0x4e00, 0x9fff],
  ["compat", "Compatibility", 0xf900, 0xfaff],
  ["ext-b", "Extension B", 0x20000, 0x2a6df],
  ["ext-c", "Extension C", 0x2a700, 0x2b73f],
  ["ext-d", "Extension D", 0x2b740, 0x2b81f],
  ["ext-e", "Extension E", 0x2b820, 0x2ceaf],
  ["ext-f", "Extension F", 0x2ceb0, 0x2ebef],
  ["ext-i", "Extension I", 0x2ebf0, 0x2ee5f],
  ["compat-supp", "Compatibility Supplement", 0x2f800, 0x2fa1f],
  ["ext-g", "Extension G", 0x30000, 0x3134f],
  ["ext-h", "Extension H", 0x31350, 0x323af],
  ["ext-j", "Extension J", 0x323b0, 0x3347f]
];

const initials = ["gw", "kw", "ng", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "z", "c", "s", "j", "w"];

function codePointToCharacter(hex) {
  return String.fromCodePoint(Number.parseInt(hex, 16));
}

function primaryReading(readings) {
  return readings.split(/\s+/)[0] || "";
}

function readingInitial(reading) {
  const clean = reading.toLowerCase().replace(/[1-6]$/u, "");
  return initials.find((initial) => clean.startsWith(initial)) || "∅";
}

function readingTone(reading) {
  return reading.match(/[1-6]$/u)?.[0] || "?";
}

function blockId(hex) {
  const codePoint = Number.parseInt(hex, 16);
  return blocks.find(([, , start, end]) => codePoint >= start && codePoint <= end)?.[0] || "other";
}

function parseUnihanLines(text, wantedProperty) {
  const values = new Map();
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#")) {
      continue;
    }
    const [scalar, property, value] = line.split("\t");
    if (property === wantedProperty && scalar?.startsWith("U+")) {
      values.set(scalar.slice(2), value.trim());
    }
  }
  return values;
}

const [readingsText, variantsText, dictionaryLikeText, irgSourcesText] = await Promise.all([
  fs.readFile(readingsFile, "utf8"),
  fs.readFile(variantsFile, "utf8"),
  fs.readFile(dictionaryLikeFile, "utf8"),
  fs.readFile(irgSourcesFile, "utf8")
]);

const cantoneseReadings = parseUnihanLines(readingsText, "kCantonese");
const definitions = parseUnihanLines(readingsText, "kDefinition");
const simplifiedWithTraditionalVariant = new Set(parseUnihanLines(variantsText, "kTraditionalVariant").keys());
const traditionalWithSimplifiedVariant = new Set(parseUnihanLines(variantsText, "kSimplifiedVariant").keys());
const simplifiedExclusionHexes = [...simplifiedWithTraditionalVariant]
  .filter((hex) => blockId(hex) !== "other")
  .sort((a, b) => Number.parseInt(a, 16) - Number.parseInt(b, 16));
const gradeLevels = parseUnihanLines(dictionaryLikeText, "kGradeLevel");
const unihanCore = parseUnihanLines(dictionaryLikeText, "kUnihanCore2020");
const totalStrokes = parseUnihanLines(irgSourcesText, "kTotalStrokes");

const entries = [];
const pronunciationCounts = new Map();
const initialCounts = new Map();
const toneCounts = new Map();
const blockCounts = new Map();
let excludedSimplified = 0;

for (const [hex, readings] of [...cantoneseReadings.entries()].sort(([a], [b]) => Number.parseInt(a, 16) - Number.parseInt(b, 16))) {
  if (simplifiedWithTraditionalVariant.has(hex)) {
    excludedSimplified += 1;
    continue;
  }

  const primary = primaryReading(readings);
  const initial = readingInitial(primary);
  const tone = readingTone(primary);
  const block = blockId(hex);
  const definition = definitions.get(hex) || "";
  const grade = gradeLevels.get(hex) || "";
  const core = unihanCore.get(hex) || "";
  const strokes = Number.parseInt(totalStrokes.get(hex) || "", 10) || "";
  const entry = [hex, readings, initial, tone, block, traditionalWithSimplifiedVariant.has(hex) ? 1 : 0, definition, grade, core, strokes];

  entries.push(entry);
  pronunciationCounts.set(primary, (pronunciationCounts.get(primary) || 0) + 1);
  initialCounts.set(initial, (initialCounts.get(initial) || 0) + 1);
  toneCounts.set(tone, (toneCounts.get(tone) || 0) + 1);
  blockCounts.set(block, (blockCounts.get(block) || 0) + 1);
}

const data = {
  meta: {
    title: "HK Cantonese Traditional Character Pronunciation Graph",
    generatedFrom: "Unicode 17.0.0 Unihan_Readings kCantonese and Unihan_Variants",
    generatedAt: new Date().toISOString(),
    scriptMode: "traditional-only",
    totalKCantonese: cantoneseReadings.size,
    traditionalNodeCount: entries.length,
    excludedSimplified,
    totalSimplifiedExclusionCount: simplifiedExclusionHexes.length,
    pronunciationCount: pronunciationCounts.size,
    definitionCount: entries.filter((entry) => entry[6]).length,
    gradeCount: entries.filter((entry) => entry[7]).length,
    coreCount: entries.filter((entry) => entry[8]).length,
    strokeCount: entries.filter((entry) => entry[9]).length,
    note: "Traditional-only mode excludes code points with kTraditionalVariant, which are usually simplified forms that map to traditional variants. The exported excludedSimplifiedHex list is also used by the app to keep generated Unicode browsing Traditional-only. Readings use Unicode kCantonese Jyutping-style data, English meanings use kDefinition when available, and study order uses kGradeLevel/kUnihanCore2020 plus rarity fallbacks."
  },
  excludedSimplifiedHex: simplifiedExclusionHexes,
  blocks: Object.fromEntries(blocks.map(([id, name]) => [id, name])),
  initials: Object.fromEntries([...initialCounts.entries()].sort((a, b) => b[1] - a[1])),
  tones: Object.fromEntries([...toneCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
  pronunciations: Object.fromEntries([...pronunciationCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 80)),
  chars: entries
};

await fs.mkdir(path.dirname(outputFile), { recursive: true });
await fs.writeFile(
  outputFile,
  `window.CANTONESE_GRAPH_DATA = ${JSON.stringify(data)};\n`,
  "utf8"
);

console.log(`Wrote ${entries.length.toLocaleString("en-US")} graph nodes to ${outputFile}`);
console.log(`Excluded ${excludedSimplified.toLocaleString("en-US")} simplified forms with kTraditionalVariant`);
console.log(`Example: ${entries.slice(0, 8).map(([hex, readings]) => `${codePointToCharacter(hex)}:${readings}`).join(" ")}`);
