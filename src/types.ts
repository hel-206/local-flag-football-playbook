export type PlayerId = "X" | "Y" | "C" | "Z" | "Q";
export type SnapRecipientId = Exclude<PlayerId, "C">;
export type AlternateQbId = Extract<PlayerId, "X" | "Y" | "Z">;
export type MotionPlayerId = Exclude<PlayerId, "C">;
export type TwoPlusQbStrategy =
  | "single-blitzer"
  | "blitz-main-qb"
  | "blitz-original-qb";
export type FieldKind = "normal" | "pat";
export type PatPoints = 1 | 2;
export interface PlayContext {
  field: FieldKind;
  patPoints?: PatPoints;
}
export type DefenseId =
  | "cover-1-normal"
  | "cover-2-normal"
  | "cover-2-invert-normal"
  | "cover-2-invert-strong-normal"
  | "cover-2-invert-weak-normal"
  | "cover-3-normal"
  | "man-normal"
  | "cover-1-pat"
  | "cover-2-pat"
  | "cover-3-pat"
  | "quarters-pat"
  | "man-pat";
export type DefenderId = "LC" | "RC" | "LS" | "RS" | "B";

// Field-side terminology used across defensive coverages:
// - Strong Side: the side of the field with the most receivers before the play.
// - Weak Side: the side of the field with the fewest receivers before the play.
// Cover 2 Normal is symmetrical and does not use these terms for alignment,
// but non-symmetrical coverages such as Cover 1 will rely on them.

export interface Point {
  x: number;
  y: number;
}

export interface Player {
  id: PlayerId;
  label: string;
  color: string;
  fill: string;
  position: Point;
  locked: boolean;
}

export interface RouteSegment {
  start: Point;
  end: Point;
  control?: Point;
}

export interface AudibleRoute {
  anchorSegmentIndex: number;
  anchorT: number;
  anchorPoint: Point;
  segments: RouteSegment[];
}

export interface SecondaryRoute {
  holdYards: 5;
  segments: RouteSegment[];
}

export interface PlayerRoute {
  playerId: PlayerId;
  segments: RouteSegment[];
  delayedStart?: boolean;
  audible?: AudibleRoute;
  secondary?: SecondaryRoute;
}

export interface DraftRoute {
  playerId: PlayerId;
  original: PlayerRoute | null;
  mode: "main" | "audible-anchor" | "audible" | "secondary";
  segments: RouteSegment[];
  delayedStart: boolean;
  mainSegments?: RouteSegment[];
  audibleAnchor?: Omit<AudibleRoute, "segments"> | null;
  selectedSegment: number | null;
}

export interface OffensiveSetup {
  snapRecipient: SnapRecipientId;
  immediatePitchTarget: SnapRecipientId | null;
  alternateQbs: AlternateQbId[];
  motions: Partial<Record<MotionPlayerId, Point>>;
  twoPlusQbStrategy: TwoPlusQbStrategy;
}

export interface EditorState {
  context: PlayContext;
  players: Record<PlayerId, Player>;
  routes: Partial<Record<PlayerId, PlayerRoute>>;
  draft: DraftRoute | null;
  setup: OffensiveSetup;
}

export interface DefenderState {
  id: DefenderId;
  position: Point;
  assignment: PlayerId[];
  hasQuarterbackContact: boolean;
}

export interface ZoneBox {
  id: DefenderId;
  x: number;
  y: number;
  width: number;
  height: number;
  kind: "shallow" | "deep";
  points?: Point[];
}

export interface SimulationFrame {
  step: number;
  yards: number;
  offense: Record<PlayerId, Point>;
  defenders: Record<DefenderId, DefenderState>;
  zones: ZoneBox[];
}

export interface SimulationPlaybackState {
  defenseId: DefenseId;
  editor: EditorState;
  frames: SimulationFrame[];
  yards: number;
  isPlaying: boolean;
}

// Lightweight shape used for dirty-state comparison.
export interface PlayState {
  context: string;
  players: Record<PlayerId, { x: number; y: number }>;
  routes: Partial<Record<PlayerId, string>>;
  setup: string;
}
