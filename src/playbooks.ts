import type { SavedPlayData } from "./savedPlays";
import type { SharingAccess } from "./sharing";

export const PLAYBOOK_CODE_COLORS = ["Yellow", "Red", "Blue", "Green", "White"] as const;
export type PlaybookCodeColor = (typeof PLAYBOOK_CODE_COLORS)[number];

export interface PlaybookSlot {
  index: number;
  sourcePlayId: number | null;
  sourcePlayName: string;
  customLabel?: string;
  playData: SavedPlayData | null;
}

export interface PlaybookLayout {
  rows: number;
  columns: number;
}

export interface PlaybookData {
  schemaVersion: 1;
  dimensions: {
    widthCm: number;
    heightCm: number;
  };
  layout: PlaybookLayout;
  pageCount: number;
  codeColors: typeof PLAYBOOK_CODE_COLORS;
  codeStarts: Record<PlaybookCodeColor, number>;
  slots: PlaybookSlot[];
}

export interface ApiPlaybook {
  id: number;
  stableId: string;
  name: string;
  schemaVersion: number;
  playbookData: PlaybookData;
  createdAt: string;
  updatedAt: string;
  access?: SharingAccess;
}

export const PLAYBOOK_DEFAULT_LAYOUT: PlaybookLayout = { rows: 2, columns: 4 };
export const PLAYBOOK_MIN_ROWS = 1;
export const PLAYBOOK_MAX_ROWS = 4;
export const PLAYBOOK_MIN_COLUMNS = 1;
export const PLAYBOOK_MAX_COLUMNS = 5;
export const PLAYBOOK_MAX_SLOTS_PER_PAGE = 12;
export const PLAYBOOK_MAX_PAGES = 10;

export function createDefaultPlaybookData(): PlaybookData {
  return {
    schemaVersion: 1,
    dimensions: { widthCm: 11.2, heightCm: 5.5 },
    layout: PLAYBOOK_DEFAULT_LAYOUT,
    pageCount: 1,
    codeColors: PLAYBOOK_CODE_COLORS,
    codeStarts: { Yellow: 12, Red: 37, Blue: 3, Green: 58, White: 91 },
    slots: createBlankSlots(1, PLAYBOOK_DEFAULT_LAYOUT),
  };
}

export function playbookSlotsPerPage(layout: PlaybookLayout): number {
  return layout.rows * layout.columns;
}

export function createBlankSlots(pageCount: number, layout: PlaybookLayout = PLAYBOOK_DEFAULT_LAYOUT): PlaybookSlot[] {
  return Array.from({ length: pageCount * playbookSlotsPerPage(layout) }, (_, index) => ({
    index,
    sourcePlayId: null,
    sourcePlayName: "",
    playData: null,
  }));
}

type PlaybookInput = Omit<PlaybookData, "layout"> & { layout?: Partial<PlaybookLayout> };

export function normalizePlaybookData(data: PlaybookInput): PlaybookData {
  const layout = clampLayout(data.layout);
  const pageCount = clampPageCount(data.pageCount);
  const slotsByIndex = new Map(data.slots.map((slot) => [slot.index, slot]));
  return {
    schemaVersion: 1,
    dimensions: {
      widthCm: clampDimension(data.dimensions.widthCm, 11.2),
      heightCm: clampDimension(data.dimensions.heightCm, 5.5),
    },
    layout,
    pageCount,
    codeColors: PLAYBOOK_CODE_COLORS,
    codeStarts: {
      Yellow: clampCodeStart(data.codeStarts.Yellow),
      Red: clampCodeStart(data.codeStarts.Red),
      Blue: clampCodeStart(data.codeStarts.Blue),
      Green: clampCodeStart(data.codeStarts.Green),
      White: clampCodeStart(data.codeStarts.White),
    },
    slots: createBlankSlots(pageCount, layout).map((blank) => ({
      ...blank,
      ...slotsByIndex.get(blank.index),
      index: blank.index,
    })),
  };
}

export function resizePlaybookSlots(data: PlaybookData, pageCount: number): PlaybookData {
  return normalizePlaybookData({ ...data, pageCount });
}

export function resizePlaybookLayout(data: PlaybookData, layout: PlaybookLayout): PlaybookData {
  const nextLayout = clampLayout(layout);
  const highestSlotIndex = highestMeaningfulSlotIndex(data.slots);
  const nextSlotsPerPage = playbookSlotsPerPage(nextLayout);
  const requiredPages = highestSlotIndex < 0 ? data.pageCount : Math.ceil((highestSlotIndex + 1) / nextSlotsPerPage);
  if (requiredPages > PLAYBOOK_MAX_PAGES) {
    throw new Error(`Layout is too small to keep assigned plays within ${PLAYBOOK_MAX_PAGES} pages.`);
  }
  return normalizePlaybookData({
    ...data,
    layout: nextLayout,
    pageCount: Math.max(data.pageCount, requiredPages),
  });
}

export function callCodeForSlot(start: number, slotIndex: number): string {
  const value = ((clampCodeStart(start) - 1 + slotIndex) % 99) + 1;
  return String(value).padStart(2, "0");
}

export function generateRandomStarts(): Record<PlaybookCodeColor, number> {
  const starts: Record<PlaybookCodeColor, number> = {
    Yellow: 1,
    Red: 1,
    Blue: 1,
    Green: 1,
    White: 1,
  };
  for (const color of PLAYBOOK_CODE_COLORS) {
    starts[color] = Math.floor(Math.random() * 99) + 1;
  }
  return starts;
}

function clampPageCount(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(PLAYBOOK_MAX_PAGES, Math.max(1, Math.round(value)));
}

function clampLayout(value: Partial<PlaybookLayout> | undefined): PlaybookLayout {
  const rows = clampNumber(value?.rows, PLAYBOOK_DEFAULT_LAYOUT.rows, PLAYBOOK_MIN_ROWS, PLAYBOOK_MAX_ROWS);
  const maxColumnsForRows = Math.min(PLAYBOOK_MAX_COLUMNS, Math.floor(PLAYBOOK_MAX_SLOTS_PER_PAGE / rows));
  const columns = clampNumber(
    value?.columns,
    PLAYBOOK_DEFAULT_LAYOUT.columns,
    PLAYBOOK_MIN_COLUMNS,
    maxColumnsForRows,
  );
  return { rows, columns };
}

function clampNumber(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function highestMeaningfulSlotIndex(slots: PlaybookSlot[]): number {
  return slots.reduce((highest, slot) => (
    slot.sourcePlayId || slot.playData || slot.customLabel ? Math.max(highest, slot.index) : highest
  ), -1);
}

function clampCodeStart(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(99, Math.max(1, Math.round(value)));
}

function clampDimension(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(30, Math.max(1, Math.round(value * 10) / 10));
}
