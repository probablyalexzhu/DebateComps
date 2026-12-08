import type { CellData } from "./sheets";

// --- Reusable transforms ---

export const cleanNewlines = (v: string) =>
  v.replace(/([,;:.!?]) *\n/g, "$1 ").replace(/\n/g, ", ");

const stripWhitespace = (v: string) => v.replace(/\s+/g, "");
const stripOperatorSpaces = (v: string) => v.replace(/\s*([=+-])\s*/g, "$1");

const appendYearIfMissing = (test: RegExp) => (v: string, label: string) => {
  const trimmed = v.trim();
  return trimmed && !test.test(trimmed) ? `${trimmed} ${label}` : v;
};

// --- Canada helpers ---

const INSTITUTION_MAP = [
  {
    match: "calgary",
    location: "Calgary, Alberta, Canada",
    iana: "America/Edmonton",
  },
  {
    match: "alberta",
    location: "Edmonton, Alberta, Canada",
    iana: "America/Edmonton",
  },
  {
    match: "waterloo",
    location: "Waterloo, Ontario, Canada",
    iana: "America/Toronto",
  },
  {
    match: "laurier",
    location: "Waterloo, Ontario, Canada",
    iana: "America/Toronto",
  },
  {
    match: "new brunswick",
    location: "Fredericton, NB, Canada",
    iana: "America/Moncton",
  },
  {
    match: "mcgill",
    location: "Montreal, Quebec, Canada",
    iana: "America/Toronto",
  },
  {
    match: "british columbia",
    location: "Vancouver, BC, Canada",
    iana: "America/Vancouver",
  },
  {
    match: "british colombia",
    location: "Vancouver, BC, Canada",
    iana: "America/Vancouver",
  },
  {
    match: "dalhousie",
    location: "Halifax, NS, Canada",
    iana: "America/Halifax",
  },
  {
    match: "queen",
    location: "Kingston, Ontario, Canada",
    iana: "America/Toronto",
  },
  {
    match: "toronto",
    location: "Toronto, Ontario, Canada",
    iana: "America/Toronto",
  },
  {
    match: "western",
    location: "London, Ontario, Canada",
    iana: "America/Toronto",
  },
  {
    match: "carleton",
    location: "Ottawa, Ontario, Canada",
    iana: "America/Toronto",
  },
  {
    match: "uottawa",
    location: "Ottawa, Ontario, Canada",
    iana: "America/Toronto",
  },
  {
    match: "ottawa",
    location: "Ottawa, Ontario, Canada",
    iana: "America/Toronto",
  },
  {
    match: "eds",
    location: "Ottawa, Ontario, Canada",
    iana: "America/Toronto",
  },
];

function resolveCanadaInfo(
  institution: string,
): { location: string; iana: string } | null {
  const lower = institution.toLowerCase();
  for (const { match, location, iana } of INSTITUTION_MAP) {
    if (lower.includes(match)) return { location, iana };
  }
  return null;
}

function timezoneAbbr(iana: string, dateStr: string): string {
  try {
    let date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) date = new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: iana,
      timeZoneName: "short",
    }).formatToParts(date);
    return parts.find((p) => p.type === "timeZoneName")?.value || iana;
  } catch {
    return iana;
  }
}

const MONTH_RE =
  /^(january|february|march|april|may|june|july|august|september|october|november|december)$/i;
const NEW_YEAR_MONTHS_RE = /^(january|february|march|april)$/i;

/** Matches a season like "2026-2027" or "2026 - 2027" and returns its start year. */
const SEASON_RE = /\b(20\d{2})\s*[-–—/]\s*(20\d{2})\b/;
function parseSeasonStartYear(text: string): number | null {
  const m = text.match(SEASON_RE);
  if (!m) return null;
  const start = Number(m[1]);
  return Number(m[2]) === start + 1 ? start : null;
}

/**
 * Start year of the season a single-season sheet covers. Read from the sheet
 * itself (spreadsheet title, then the text above the header row) so it follows
 * whichever sheet the config points at, never the clock. Falls back to the
 * config's seasonStartYear when the sheet has no recognisable "YYYY-YYYY".
 */
function resolveSeasonStartYear(
  ctx: SheetContext,
  config: SourceConfig,
): number {
  const sourceId = config.id;
  const configured = config.seasonStartYear;
  if (configured === undefined)
    throw new Error(`[${sourceId}] seasonStartYear is not configured`);

  const fromTitle = parseSeasonStartYear(ctx.spreadsheetTitle);
  const fromHeader =
    ctx.preHeaderText.map(parseSeasonStartYear).find((y) => y !== null) ?? null;

  if (fromTitle !== null && fromHeader !== null && fromTitle !== fromHeader) {
    console.warn(
      `[${sourceId}] Spreadsheet title says season ${fromTitle} but header says ${fromHeader}; using the title.`,
    );
  }

  const fromSheet = fromTitle ?? fromHeader;
  if (fromSheet === null) {
    console.warn(
      `[${sourceId}] No "YYYY-YYYY" season found in the sheet; using configured seasonStartYear ${configured}.`,
    );
    return configured;
  }
  if (fromSheet !== configured) {
    console.warn(
      `[${sourceId}] Sheet says season ${fromSheet} but seasonStartYear is ${configured}; using the sheet. Update seasonStartYear.`,
    );
  }
  return fromSheet;
}

// --- Types ---

export interface SheetRange {
  label: string;
  range: string;
}

/** Sheet-level text available before rows are processed. */
export interface SheetContext {
  spreadsheetTitle: string;
  /** Non-empty cell text from rows above the header row */
  preHeaderText: string[];
}

export interface SourceConfig {
  id: string;
  label: string;
  dropdownLabel: string;
  flagCode: string | null;
  route: string;
  sheetName: string;
  sheetUrl: string;

  sheetId: string;
  ranges: () => SheetRange[];
  /** For single-season sheets: fallback season start year if the sheet doesn't state one */
  seasonStartYear?: number;

  headerDetection: "firstCellEquals" | "anyCellContains";
  headerDetectionValue: string;

  headerMap: Record<string, string>;

  linkFields: Set<string>;

  fieldDefaults: Record<string, string>;
  fieldTransforms: Record<string, (value: string, label: string) => string>;
  cleanNewlinesOnExtract: boolean;

  categoryColors: { hex: string; category: string }[];
  colorThreshold?: number;

  postRow?: (tournament: Record<string, string>) => void;

  statefulIteration?: {
    initialState: (
      ctx: SheetContext,
      config: SourceConfig,
    ) => Record<string, string>;
    processRow: (
      cells: CellData[],
      filledCount: number,
      firstVal: string,
      state: Record<string, string>,
    ) => "skip" | "include";
    getDateLabel: (state: Record<string, string>) => string;
  };
}

// --- Source configs ---

const globalConfig: SourceConfig = {
  id: "global",
  label: "",
  dropdownLabel: "Global",
  flagCode: null,
  route: "/",
  sheetName: "Global Debating Spreadsheet",
  sheetUrl:
    "https://docs.google.com/spreadsheets/d/1R9s3MAh1H_7rJ9NQhO18p6o7bvekrIDTk27l7emXk6o",

  sheetId: "1R9s3MAh1H_7rJ9NQhO18p6o7bvekrIDTk27l7emXk6o",
  ranges: () => {
    const currentYear = new Date().getFullYear();
    const nextYear = currentYear + 1;
    return [
      { label: currentYear.toString(), range: `${currentYear}!A1:K1000` },
      { label: nextYear.toString(), range: `${nextYear}!A1:K1000` },
    ];
  },

  headerDetection: "anyCellContains",
  headerDetectionValue: "Competition Name",

  headerMap: {
    "Competition Name": "competitionName",
    "Online/In Person": "location",
    Location: "location",
    Format: "format",
    Date: "date",
    Timezone: "timezone",
    "Reg Link": "regLink",
    "Judge Rule": "judgeRule",
    Fees: "fees",
    "Profit Status": "profitStatus",
    "Team Cap": "teamCap",
    "Info Link": "infoLink",
  },

  linkFields: new Set(["regLink", "infoLink"]),

  fieldDefaults: {},
  fieldTransforms: {
    timezone: (v) => stripWhitespace(v),
    judgeRule: (v) => stripOperatorSpaces(v),
    date: appendYearIfMissing(/\d{4}$/),
  },
  cleanNewlinesOnExtract: false,

  categoryColors: [
    { hex: "#fbbc04", category: "premier" },
    { hex: "#25d6e4", category: "wudc" },
    { hex: "#dd7e6b", category: "large" },
    { hex: "#93c47d", category: "rr" },
  ],
};

const indiaConfig: SourceConfig = {
  id: "india",
  label: "India",
  dropdownLabel: "India",
  flagCode: "in",
  route: "/india",
  sheetName: "Indian Debating Spreadsheet",
  sheetUrl:
    "https://docs.google.com/spreadsheets/d/1_LlgPi3rxGRpqr2AvP3Ngx1WjkDkarIkQqAn2itMceg",

  sheetId: "1_LlgPi3rxGRpqr2AvP3Ngx1WjkDkarIkQqAn2itMceg",
  ranges: () => {
    const currentYear = new Date().getFullYear();
    const nextYear = currentYear + 1;
    return [
      { label: currentYear.toString(), range: `${currentYear}!A1:M1000` },
      { label: nextYear.toString(), range: `${nextYear}!A1:M1000` },
    ];
  },

  headerDetection: "firstCellEquals",
  headerDetectionValue: "Name",

  headerMap: {
    Name: "competitionName",
    Mode: "_mode",
    Date: "date",
    Format: "format",
    Institution: "_institution",
    City: "_city",
    "Last Checked Reg Status": "regLink",
    "Judge Rule": "judgeRule",
    Cost: "fees",
    "Profit Status": "profitStatus",
    Link: "infoLink",
  },

  linkFields: new Set(["regLink", "infoLink"]),

  fieldDefaults: { teamCap: "", timezone: "IST" },
  fieldTransforms: {
    judgeRule: (v) => stripOperatorSpaces(v),
    date: appendYearIfMissing(/\d{4}$/),
  },
  cleanNewlinesOnExtract: true,

  categoryColors: [
    { hex: "#e06666", category: "large" },
    { hex: "#93c47d", category: "rr" },
  ],

  postRow: (t) => {
    const mode = t._mode || "";
    const city = t._city || "";
    t.location =
      mode === "Online" ? "Online" : [city, "India"].filter(Boolean).join(", ");
    delete t._mode;
    delete t._institution;
    delete t._city;
  },
};

const canadaConfig: SourceConfig = {
  id: "canada",
  label: "Canada",
  dropdownLabel: "Canada",
  flagCode: "ca",
  route: "/canada",
  sheetName: "CUSID University Schedule",
  sheetUrl:
    "https://docs.google.com/spreadsheets/d/1EzzC_WpsQS6hT_ysH5NrUnRAfekZTrKJDkPmdBLOjio",

  sheetId: "1EzzC_WpsQS6hT_ysH5NrUnRAfekZTrKJDkPmdBLOjio",
  // The 2026-2027 sheet has a single tab whose title ("2025-2026 University")
  // wasn't updated when the content was rolled forward, so we omit the tab name
  // and read the first (only) sheet — robust to the stale title.
  ranges: () => [{ label: "", range: "A1:G1000" }],
  // CUSID publishes a new spreadsheet each season (runs May–April). Update this
  // with sheetId. It's only a fallback: the season is read from the sheet first.
  seasonStartYear: 2026,

  headerDetection: "firstCellEquals",
  headerDetectionValue: "Date",

  headerMap: {
    Date: "date",
    "Competition Name": "competitionName",
    "Hosting Institution": "_institution",
    Format: "format",
    "Location (Online/In-Person)": "_mode",
    Fee: "fees",
    "Info Link": "infoLink",
  },

  linkFields: new Set(["infoLink"]),

  fieldDefaults: {
    timezone: "TBA",
    regLink: "",
    judgeRule: "",
    profitStatus: "",
    teamCap: "",
  },
  fieldTransforms: {
    date: appendYearIfMissing(/\d{4}$/),
    format: (v) =>
      v
        .replace("British Parliamentary", "BP")
        .replace("Canadian Parliamentary", "CanPar")
        .replace("North American Style", "NorthAms"),
    fees: (v) => cleanNewlines(v),
  },
  cleanNewlinesOnExtract: false,

  // CUSID legend → site categories. All "Title" tournaments map to premier;
  // International Major maps to large; Intervarsity (white) has no tab.
  categoryColors: [
    { hex: "#d9d2e9", category: "premier" }, // International Title
    { hex: "#fff2cc", category: "premier" }, // National Title
    { hex: "#c9daf8", category: "premier" }, // West Title
    { hex: "#d9ead3", category: "premier" }, // Central Title
    { hex: "#f4cccc", category: "premier" }, // East Title
    { hex: "#d9d9d9", category: "large" }, // International Major
  ],
  colorThreshold: 15,

  postRow: (t) => {
    const mode = t._mode || "";
    const institution = t._institution || "";
    const resolved = resolveCanadaInfo(institution);
    t.location =
      mode === "Online" ? "Online" : resolved ? resolved.location : institution;
    if (resolved) t.timezone = timezoneAbbr(resolved.iana, t.date);
    delete t._mode;
    delete t._institution;
  },

  statefulIteration: {
    // Undated rows get a year from the month header above them:
    // May–Dec → season start year, Jan–Apr → start year + 1.
    initialState: (ctx, config) => {
      const start = resolveSeasonStartYear(ctx, config);
      return { currentYear: String(start), nextYear: String(start + 1) };
    },
    processRow: (cells, filledCount, firstVal, state) => {
      if (!firstVal) return "skip";

      if (filledCount <= 1 && MONTH_RE.test(firstVal)) {
        if (NEW_YEAR_MONTHS_RE.test(firstVal))
          state.currentYear = state.nextYear;
        return "skip";
      }

      const competitionName = (cells[1]?.formattedValue || "").trim();
      if (!competitionName) return "skip";

      return "include";
    },
    getDateLabel: (state) => state.currentYear,
  },
};

// --- Exports ---

export const SOURCE_CONFIGS: Record<string, SourceConfig> = {
  global: globalConfig,
  india: indiaConfig,
  canada: canadaConfig,
};

export const SOURCE_LIST = [globalConfig, canadaConfig, indiaConfig];
