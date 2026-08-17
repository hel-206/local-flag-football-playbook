import {
  createInitialPlayers,
  DEFAULT_PLAY_CONTEXT,
  PLAYER_RADIUS,
  clampPoint,
  normalizePlayContext,
} from "./editor";
import { DEFAULT_PLAYER_CONFIG, type PlayerConfig } from "./playerConfig";
import type {
  AudibleRoute,
  AlternateQbId,
  DefenseId,
  EditorState,
  MotionPlayerId,
  PlayerId,
  PlayState,
  RouteSegment,
  SnapRecipientId,
  SecondaryRoute,
  TwoPlusQbStrategy,
  PlayContext,
} from "./types";
import type { SharingAccess } from "./sharing";

export interface SavedPlayMetadata {
  defaultDefenseId: DefenseId | null;
}

export interface SavedPlayDataV1 {
  schemaVersion: 1;
  play: {
    players: EditorState["players"];
    routes: EditorState["routes"];
    metadata: SavedPlayMetadata;
  };
}

export interface SavedPlayDataV2 {
  schemaVersion: 2;
  play: {
    players: EditorState["players"];
    routes: EditorState["routes"];
    setup: EditorState["setup"];
    metadata: SavedPlayMetadata;
  };
}

export interface SavedPlayDataV3 {
  schemaVersion: 3;
  play: {
    context: PlayContext;
    players: EditorState["players"];
    routes: EditorState["routes"];
    setup: EditorState["setup"];
    metadata: SavedPlayMetadata;
  };
}

export interface SavedPlayDataV4 {
  schemaVersion: 4;
  play: {
    context: PlayContext;
    players: EditorState["players"];
    routes: EditorState["routes"];
    setup: EditorState["setup"];
    metadata: SavedPlayMetadata;
  };
}

export interface SavedPlayDataV5 {
  schemaVersion: 5;
  play: {
    context: PlayContext;
    players: EditorState["players"];
    routes: EditorState["routes"];
    setup: EditorState["setup"];
    metadata: SavedPlayMetadata;
  };
}

export interface SavedPlayDataV6 {
  schemaVersion: 6;
  play: {
    context: PlayContext;
    players: EditorState["players"];
    routes: EditorState["routes"];
    setup: EditorState["setup"];
    metadata: SavedPlayMetadata;
    playerConfig: PlayerConfig;
  };
}

export type SavedPlayData =
  | SavedPlayDataV1
  | SavedPlayDataV2
  | SavedPlayDataV3
  | SavedPlayDataV4
  | SavedPlayDataV5
  | SavedPlayDataV6;

export interface ApiPlay {
  id: number;
  stableId: string;
  name: string;
  description: string | null;
  schemaVersion: number;
  playData: SavedPlayData;
  isStarred: boolean;
  createdAt: string;
  updatedAt: string;
  access?: SharingAccess;
}

const KNOWN_PLAYER_IDS: PlayerId[] = ["X", "Y", "C", "Z", "Q"];
const SNAP_RECIPIENT_IDS: SnapRecipientId[] = ["X", "Y", "Z", "Q"];
const ALTERNATE_QB_IDS: AlternateQbId[] = ["X", "Y", "Z"];
const MOTION_PLAYER_IDS: MotionPlayerId[] = ["X", "Y", "Z", "Q"];
const TWO_PLUS_QB_STRATEGIES: TwoPlusQbStrategy[] = [
  "single-blitzer",
  "blitz-main-qb",
  "blitz-original-qb",
];

export function playToApiPayload(
  editor: EditorState,
  defaultDefenseId: DefenseId,
  playerConfig: PlayerConfig,
): SavedPlayData {
  const players: EditorState["players"] = {} as EditorState["players"];
  for (const playerId of KNOWN_PLAYER_IDS) {
    const player = editor.players[playerId];
    players[playerId] = {
      ...player,
      position: { ...player.position },
    };
  }

  const routes: EditorState["routes"] = {};
  for (const playerId of KNOWN_PLAYER_IDS) {
    const route = editor.routes[playerId];
    if (!route) continue;
    routes[playerId] = {
      playerId: route.playerId,
      segments: route.segments.map((segment) => ({
        start: { ...segment.start },
        end: { ...segment.end },
        control: segment.control ? { ...segment.control } : undefined,
      })),
      delayedStart: route.delayedStart,
      audible: route.audible ? cloneAudible(route.audible) : undefined,
      secondary: route.secondary ? cloneSecondary(route.secondary) : undefined,
    };
  }

  return {
    schemaVersion: 6,
    play: {
      context: cloneContext(editor.context),
      players,
      routes,
      setup: cloneSetup(editor),
      metadata: { defaultDefenseId },
      playerConfig,
    },
  };
}

export function playerConfigFromPlayData(playData: unknown): PlayerConfig | null {
  if (!playData || typeof playData !== "object") return null;
  const data = playData as Partial<SavedPlayData>;
  if (data.schemaVersion !== 6 || !data.play || typeof data.play !== "object") return null;
  const config = (data.play as { playerConfig?: unknown }).playerConfig;
  if (!config || typeof config !== "object") return null;
  const result: PlayerConfig = { ...DEFAULT_PLAYER_CONFIG };
  for (const playerId of KNOWN_PLAYER_IDS) {
    const entry = (config as Record<string, unknown>)[playerId];
    if (!entry || typeof entry !== "object") continue;
    const e = entry as { label?: unknown; color?: unknown; fill?: unknown };
    if (typeof e.label !== "string" || typeof e.color !== "string" || typeof e.fill !== "string") continue;
    result[playerId] = { label: e.label, color: e.color, fill: e.fill };
  }
  return result;
}

export function loadPlayIntoEditor(
  playData: unknown,
): { editor: EditorState; metadata: SavedPlayMetadata } | null {
  if (!playData || typeof playData !== "object") return null;
  const data = playData as Partial<SavedPlayData>;
  if (
    data.schemaVersion !== 1 &&
    data.schemaVersion !== 2 &&
    data.schemaVersion !== 3 &&
    data.schemaVersion !== 4 &&
    data.schemaVersion !== 5 &&
    data.schemaVersion !== 6
  ) {
    return null;
  }
  if (!data.play || typeof data.play !== "object") return null;

  const play = data.play as Partial<SavedPlayData["play"]>;
  const context =
    data.schemaVersion === 3 ||
    data.schemaVersion === 4 ||
    data.schemaVersion === 5 ||
    data.schemaVersion === 6
      ? normalizePlayContext((play as { context?: PlayContext }).context)
      : DEFAULT_PLAY_CONTEXT;
  const initialPlayers = createInitialPlayers(context);
  const players: EditorState["players"] = { ...initialPlayers };
  const initialSetup: EditorState["setup"] = {
    snapRecipient: "Q",
    immediatePitchTarget: null,
    alternateQbs: [],
    motions: {},
    twoPlusQbStrategy: "single-blitzer",
  };
  if (play.players && typeof play.players === "object") {
    for (const playerId of KNOWN_PLAYER_IDS) {
      const saved = (play.players as Record<string, unknown>)[playerId];
      if (!saved || typeof saved !== "object") continue;
      const position = (saved as { position?: unknown }).position;
      if (position && typeof position === "object") {
        const point = position as { x?: unknown; y?: unknown };
        const x = Number(point.x);
        const y = Number(point.y);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          players[playerId] = {
            ...initialPlayers[playerId],
            position: clampPoint({ x, y }, PLAYER_RADIUS),
          };
        }
      }
    }
  }

  const routes: EditorState["routes"] = {};
  if (play.routes && typeof play.routes === "object") {
    for (const playerId of KNOWN_PLAYER_IDS) {
      const saved = (play.routes as Record<string, unknown>)[playerId];
      if (!saved || typeof saved !== "object") continue;
      const segments = (saved as { segments?: unknown }).segments;
      if (!Array.isArray(segments)) continue;
      const validSegments = segments
        .map((segment: unknown) => {
          if (!segment || typeof segment !== "object") return null;
          const s = segment as {
            start?: { x?: unknown; y?: unknown };
            end?: { x?: unknown; y?: unknown };
            control?: { x?: unknown; y?: unknown };
          };
          const start = pointFrom(s.start);
          const end = pointFrom(s.end);
          if (!start || !end) return null;
          const control = pointFrom(s.control);
          return { start, end, ...(control ? { control } : {}) };
        })
        .filter((s): s is NonNullable<typeof s> => s !== null);
      if (validSegments.length > 0) {
        const delayedStart =
          typeof (saved as { delayedStart?: unknown }).delayedStart === "boolean"
            ? (saved as { delayedStart: boolean }).delayedStart
            : undefined;
        const audible =
          data.schemaVersion === 4 || data.schemaVersion === 5 || data.schemaVersion === 6
            ? audibleFrom((saved as { audible?: unknown }).audible)
            : null;
        const secondary =
          data.schemaVersion === 5 || data.schemaVersion === 6
            ? secondaryFrom((saved as { secondary?: unknown }).secondary)
            : null;
        routes[playerId] = {
          playerId,
          segments: validSegments,
          delayedStart,
          audible: audible ?? undefined,
          secondary: secondary ?? undefined,
        };
      }
    }
  }

  const metadata: SavedPlayMetadata = {
    defaultDefenseId: null,
  };
  if (play.metadata && typeof play.metadata === "object") {
    const m = play.metadata as { defaultDefenseId?: unknown };
    if (
      m.defaultDefenseId === "cover-1-normal" ||
      m.defaultDefenseId === "cover-2-normal" ||
      m.defaultDefenseId === "cover-2-invert-normal" ||
      m.defaultDefenseId === "cover-2-invert-strong-normal" ||
      m.defaultDefenseId === "cover-2-invert-weak-normal" ||
      m.defaultDefenseId === "cover-3-normal" ||
      m.defaultDefenseId === "man-normal" ||
      m.defaultDefenseId === "cover-1-pat" ||
      m.defaultDefenseId === "cover-2-pat" ||
      m.defaultDefenseId === "cover-3-pat" ||
      m.defaultDefenseId === "quarters-pat" ||
      m.defaultDefenseId === "man-pat"
    ) {
      metadata.defaultDefenseId = m.defaultDefenseId;
    }
  }

  const setup = { ...initialSetup, motions: { ...initialSetup.motions } };
  if (
    data.schemaVersion === 2 ||
    data.schemaVersion === 3 ||
    data.schemaVersion === 4 ||
    data.schemaVersion === 5 ||
    data.schemaVersion === 6
  ) {
    const savedSetup = (play as { setup?: unknown }).setup;
    if (savedSetup && typeof savedSetup === "object") {
      const s = savedSetup as {
        snapRecipient?: unknown;
        immediatePitchTarget?: unknown;
        alternateQbs?: unknown;
        motions?: unknown;
        twoPlusQbStrategy?: unknown;
      };
      if (isSnapRecipientId(s.snapRecipient)) {
        setup.snapRecipient = s.snapRecipient;
      }
      if (s.immediatePitchTarget === null || s.immediatePitchTarget === undefined) {
        setup.immediatePitchTarget = null;
      } else if (
        isSnapRecipientId(s.immediatePitchTarget) &&
        s.immediatePitchTarget !== setup.snapRecipient
      ) {
        setup.immediatePitchTarget = s.immediatePitchTarget;
      }
      if (Array.isArray(s.alternateQbs)) {
        const savedAlternates = s.alternateQbs;
        setup.alternateQbs = ALTERNATE_QB_IDS.filter((id) =>
          savedAlternates.includes(id),
        );
      }
      if (s.motions && typeof s.motions === "object") {
        for (const playerId of MOTION_PLAYER_IDS) {
          const point = pointFrom((s.motions as Record<string, unknown>)[playerId]);
          if (point) setup.motions[playerId] = clampPoint(point, PLAYER_RADIUS);
        }
      }
      if (isTwoPlusQbStrategy(s.twoPlusQbStrategy)) {
        setup.twoPlusQbStrategy = s.twoPlusQbStrategy;
      }
    }
  }

  return {
    editor: {
      context,
      players,
      routes,
      draft: null,
      setup,
    },
    metadata,
  };
}

function pointFrom(value: unknown): { x: number; y: number } | null {
  if (!value || typeof value !== "object") return null;
  const point = value as { x?: unknown; y?: unknown };
  const x = Number(point.x);
  const y = Number(point.y);
  if (Number.isFinite(x) && Number.isFinite(y)) {
    return { x, y };
  }
  return null;
}

export function normalizeEditorForCompare(editor: EditorState): PlayState {
  const players: Record<
    PlayerId,
    { x: number; y: number }
  > = {} as Record<PlayerId, { x: number; y: number }>;
  for (const playerId of KNOWN_PLAYER_IDS) {
    const player = editor.players[playerId];
    players[playerId] = {
      x: Math.round(player.position.x * 100) / 100,
      y: Math.round(player.position.y * 100) / 100,
    };
  }

  const routes: Record<PlayerId, string> = {} as Record<PlayerId, string>;
  for (const playerId of KNOWN_PLAYER_IDS) {
    const route = editor.routes[playerId];
    if (!route) continue;
    routes[playerId] = JSON.stringify({
      segments: route.segments.map((segment) => ({
        start: {
          x: Math.round(segment.start.x * 100) / 100,
          y: Math.round(segment.start.y * 100) / 100,
        },
        end: {
          x: Math.round(segment.end.x * 100) / 100,
          y: Math.round(segment.end.y * 100) / 100,
        },
        control: segment.control
          ? {
              x: Math.round(segment.control.x * 100) / 100,
              y: Math.round(segment.control.y * 100) / 100,
            }
          : undefined,
      })),
      audible: route.audible
        ? {
            anchorSegmentIndex: route.audible.anchorSegmentIndex,
            anchorT: Math.round(route.audible.anchorT * 10000) / 10000,
            anchorPoint: {
              x: Math.round(route.audible.anchorPoint.x * 100) / 100,
              y: Math.round(route.audible.anchorPoint.y * 100) / 100,
            },
            segments: route.audible.segments.map((segment) => ({
              start: {
                x: Math.round(segment.start.x * 100) / 100,
                y: Math.round(segment.start.y * 100) / 100,
              },
              end: {
                x: Math.round(segment.end.x * 100) / 100,
                y: Math.round(segment.end.y * 100) / 100,
              },
              control: segment.control
                ? {
                    x: Math.round(segment.control.x * 100) / 100,
                    y: Math.round(segment.control.y * 100) / 100,
                  }
                : undefined,
              })),
          }
        : undefined,
      secondary: route.secondary
        ? {
            holdYards: route.secondary.holdYards,
            segments: route.secondary.segments.map((segment) => ({
              start: {
                x: Math.round(segment.start.x * 100) / 100,
                y: Math.round(segment.start.y * 100) / 100,
              },
              end: {
                x: Math.round(segment.end.x * 100) / 100,
                y: Math.round(segment.end.y * 100) / 100,
              },
              control: segment.control
                ? {
                    x: Math.round(segment.control.x * 100) / 100,
                    y: Math.round(segment.control.y * 100) / 100,
                  }
                : undefined,
            })),
          }
        : undefined,
      delayedStart: route.delayedStart === true,
    });
  }

  return {
    context: JSON.stringify(cloneContext(editor.context)),
    players,
    routes,
    setup: JSON.stringify(cloneSetup(editor)),
  };
}

export function isEditorDirty(
  editor: EditorState,
  snapshot: EditorState | null,
): boolean {
  if (!snapshot) return true;
  const current = normalizeEditorForCompare(editor);
  const saved = normalizeEditorForCompare(snapshot);

  for (const playerId of KNOWN_PLAYER_IDS) {
    if (current.players[playerId].x !== saved.players[playerId].x) return true;
    if (current.players[playerId].y !== saved.players[playerId].y) return true;
    if (current.routes[playerId] !== saved.routes[playerId]) return true;
  }
  if (current.context !== saved.context) return true;
  if (current.setup !== saved.setup) return true;

  return false;
}

function cloneContext(context: PlayContext): PlayContext {
  const normalized = normalizePlayContext(context);
  return normalized.field === "pat"
    ? { field: "pat", patPoints: normalized.patPoints ?? 1 }
    : { field: "normal" };
}

function cloneAudible(audible: AudibleRoute): AudibleRoute {
  return {
    anchorSegmentIndex: audible.anchorSegmentIndex,
    anchorT: audible.anchorT,
    anchorPoint: { ...audible.anchorPoint },
    segments: audible.segments.map((segment) => ({
      start: { ...segment.start },
      end: { ...segment.end },
      control: segment.control ? { ...segment.control } : undefined,
    })),
  };
}

function cloneSecondary(secondary: SecondaryRoute): SecondaryRoute {
  return {
    holdYards: secondary.holdYards,
    segments: secondary.segments.map((segment) => ({
      start: { ...segment.start },
      end: { ...segment.end },
      control: segment.control ? { ...segment.control } : undefined,
    })),
  };
}

function audibleFrom(value: unknown): AudibleRoute | null {
  if (!value || typeof value !== "object") return null;
  const audible = value as {
    anchorSegmentIndex?: unknown;
    anchorT?: unknown;
    anchorPoint?: unknown;
    segments?: unknown;
  };
  const anchorSegmentIndex = Number(audible.anchorSegmentIndex);
  const anchorT = Number(audible.anchorT);
  const anchorPoint = pointFrom(audible.anchorPoint);
  if (
    !Number.isInteger(anchorSegmentIndex) ||
    anchorSegmentIndex < 0 ||
    !Number.isFinite(anchorT) ||
    anchorT < 0 ||
    anchorT > 1 ||
    !anchorPoint ||
    !Array.isArray(audible.segments)
  ) {
    return null;
  }
  const segments = audible.segments
    .map((segment: unknown) => {
      if (!segment || typeof segment !== "object") return null;
      const s = segment as {
        start?: { x?: unknown; y?: unknown };
        end?: { x?: unknown; y?: unknown };
        control?: { x?: unknown; y?: unknown };
      };
      const start = pointFrom(s.start);
      const end = pointFrom(s.end);
      if (!start || !end) return null;
      const control = pointFrom(s.control);
      return { start, end, ...(control ? { control } : {}) };
    })
    .filter((s): s is RouteSegment => s !== null);
  if (segments.length === 0) return null;
  return { anchorSegmentIndex, anchorT, anchorPoint, segments };
}

function secondaryFrom(value: unknown): SecondaryRoute | null {
  if (!value || typeof value !== "object") return null;
  const secondary = value as {
    holdYards?: unknown;
    segments?: unknown;
  };
  if (secondary.holdYards !== 5 || !Array.isArray(secondary.segments)) {
    return null;
  }
  const segments = secondary.segments
    .map((segment: unknown) => {
      if (!segment || typeof segment !== "object") return null;
      const s = segment as {
        start?: { x?: unknown; y?: unknown };
        end?: { x?: unknown; y?: unknown };
        control?: { x?: unknown; y?: unknown };
      };
      const start = pointFrom(s.start);
      const end = pointFrom(s.end);
      if (!start || !end) return null;
      const control = pointFrom(s.control);
      return { start, end, ...(control ? { control } : {}) };
    })
    .filter((s): s is RouteSegment => s !== null);
  if (segments.length === 0) return null;
  return { holdYards: 5, segments };
}

function cloneSetup(editor: EditorState): EditorState["setup"] {
  const motions: EditorState["setup"]["motions"] = {};
  for (const playerId of MOTION_PLAYER_IDS) {
    const point = editor.setup.motions[playerId];
    if (point) {
      motions[playerId] = {
        x: Math.round(point.x * 100) / 100,
        y: Math.round(point.y * 100) / 100,
      };
    }
  }
  return {
    snapRecipient: editor.setup.snapRecipient,
    immediatePitchTarget:
      editor.setup.immediatePitchTarget === editor.setup.snapRecipient
        ? null
        : editor.setup.immediatePitchTarget,
    alternateQbs: ALTERNATE_QB_IDS.filter((id) =>
      editor.setup.alternateQbs.includes(id),
    ),
    motions,
    twoPlusQbStrategy: editor.setup.twoPlusQbStrategy,
  };
}

function isSnapRecipientId(value: unknown): value is SnapRecipientId {
  return SNAP_RECIPIENT_IDS.includes(value as SnapRecipientId);
}

function isTwoPlusQbStrategy(value: unknown): value is TwoPlusQbStrategy {
  return TWO_PLUS_QB_STRATEGIES.includes(value as TwoPlusQbStrategy);
}

export function formatPlayDate(isoString: string): string {
  const date = new Date(isoString);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
