import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  PLAYER_RADIUS,
  SECONDARY_ROUTE_HOLD_YARDS,
  audibleAnchorForSegmentClick,
  clampOffensivePlayerPosition,
  clampPoint,
  cloneRoute,
  composeAudibleRoute,
  createInitialState,
  fieldLayoutForContext,
  getGridPoints,
  getRouteArrowheadPoints,
  isTwoPlusQbActive,
  lockPointToRouteAngle,
  lockPointToRouteAngleWithinTolerance,
  motionPath,
  normalizePlayContext,
  pitchLineEnd,
  pitchLineStart,
  playerSnapPosition,
  pointsToSvgPolygon,
  routeStartForPlayer,
  routeToPath,
  segmentMidpoint,
  snapLineEnd,
  snapToGrid,
  translateRoute,
} from "./editor";
import {
  DEFENDER_IDS,
  SIMULATION_MAX_YARDS,
  SIMULATION_STEP_YARDS,
  generateCover1NormalFrames,
  generateCover1PatFrames,
  generateCover2InvertNormalFrames,
  generateCover2InvertStrongNormalFrames,
  generateCover2InvertWeakNormalFrames,
  generateCover2NormalFrames,
  generateCover2PatFrames,
  generateCover3NormalFrames,
  generateCover3PatFrames,
  generateQuartersPatFrames,
  generateManNormalFrames,
  generateManPatFrames,
  getSimulationFrameAtYards,
} from "./simulation";
import type {
  DefenseId,
  EditorState,
  MotionPlayerId,
  PatPoints,
  PlayContext,
  PlayerId,
  Point,
  RouteSegment,
  SimulationFrame,
  SnapRecipientId,
  SimulationPlaybackState,
  TwoPlusQbStrategy,
  ZoneBox,
  SecondaryRoute,
} from "./types";
import { AuthPanel, type User, useAuth } from "./Auth";
import { AdminPanel } from "./Admin";
import { ImportChoicesDialog } from "./ImportChoicesDialog";
import { NavSidebar } from "./NavSidebar";
import { PlayPreview, usePlayCardMenu, type PlayPreviewData } from "./PlayCard";
import { PlaybooksScreen } from "./PlaybookScreen";
import {
  type ApiPlay,
  formatPlayDate,
  isEditorDirty,
  loadPlayIntoEditor,
  playToApiPayload,
  playerConfigFromPlayData,
} from "./savedPlays";
import {
  DEFAULT_PLAYER_CONFIG,
  DEFAULT_PLAYER_CONFIG_EXTRAS,
  type FullPlayerConfig,
  type PlayerConfig,
  applyPlayerConfig,
  fetchPlayerConfig,
} from "./playerConfig";
import { ConfigurationScreen } from "./ConfigurationScreen";
import { OrganizationsScreen, VaultSwitcher, canCreatePlayInVault, type Organization, type Vault } from "./OrganizationsScreen";
import {
  downloadJsonFile,
  readJsonFile,
  type ImportConflict,
  type ImportPreview,
  type ImportResolution,
} from "./importExport";
import {
  ShareDialog,
  SharedBadge,
  accessLabel,
  acquireEditLock,
  forceReleaseEditLock,
  isSharedAccess,
  releaseEditLock,
  type EditLock,
  type SharingAccess,
} from "./sharing";


const PLAYER_IDS: PlayerId[] = ["X", "Y", "C", "Z", "Q"];
const SNAP_RECIPIENT_IDS: SnapRecipientId[] = ["X", "Y", "Z", "Q"];
const ALTERNATE_QB_IDS = ["X", "Y", "Z"] as const;
const MOTION_PLAYER_IDS: MotionPlayerId[] = ["X", "Y", "Z", "Q"];
const PLAYBACK_STEP_DURATION_MS = 1200;
const PLAYBACK_TICK_MS = 20;
const ROUTE_STROKE_WIDTH = 7;
const AUDIBLE_ROUTE_STROKE_WIDTH = 3.024;
const YARDS_PER_PLAYBACK_TICK =
  (SIMULATION_STEP_YARDS * PLAYBACK_TICK_MS) /
  PLAYBACK_STEP_DURATION_MS;
const TIMELINE_EPSILON = 0.01;
const BALL_SNAP_TRANSFER_YARDS = 0.5;
const BALL_PITCH_TRANSFER_YARDS = 0.5;
type AppView = "editor" | "plays" | "playbooks" | "configuration" | "organizations" | "admin";
interface PlayImportDraft {
  envelope: unknown;
  conflicts: ImportConflict[];
  resolutions: Record<string, ImportResolution>;
  submitting: boolean;
  error: string | null;
}
const TABLET_NAV_QUERY = "(max-width: 1024px)";
const PHONE_NAV_QUERY = "(max-width: 767px)";
const STACKED_EDITOR_QUERY = "(max-width: 900px)";
const DEFENSE_OVERLAY_STORAGE_KEY = "flag-football-defense-overlay";
const TOUCH_ROUTE_ANGLE_SNAP_DEGREES = 10;
const AUDIBLE_ENDPOINT_SNAP_YARDS = 1;
const SIMULATION_DEBUG_SCHEMA_VERSION = 1;

const defenseLabels: Record<DefenseId, string> = {
  "cover-1-normal": "Cover 1 Normal",
  "cover-2-normal": "Cover 2 Normal",
  "cover-2-invert-normal": "Cover 2 Invert Normal",
  "cover-2-invert-strong-normal": "Cover 2 Invert Strong Normal",
  "cover-2-invert-weak-normal": "Cover 2 Invert Weak Normal",
  "cover-3-normal": "Cover 3 Normal",
  "man-normal": "Man Normal",
  "cover-1-pat": "PAT Cover 1",
  "cover-2-pat": "PAT Cover 2",
  "cover-3-pat": "PAT Cover 3",
  "quarters-pat": "PAT Quarters",
  "man-pat": "PAT Man",
};

const defenseButtonLabels: Record<DefenseId, string> = {
  "cover-1-normal": "Cover 1",
  "cover-2-normal": "Cover 2",
  "cover-2-invert-normal": "Cover 2",
  "cover-2-invert-strong-normal": "Cover 2",
  "cover-2-invert-weak-normal": "Cover 2",
  "cover-3-normal": "Cover 3",
  "man-normal": "Man",
  "cover-1-pat": "Cover 1",
  "cover-2-pat": "Cover 2",
  "cover-3-pat": "Cover 3",
  "quarters-pat": "Quarters",
  "man-pat": "Man",
};

const defenseVariantLabels: Record<DefenseId, string> = {
  "cover-1-normal": "Normal",
  "cover-2-normal": "Normal",
  "cover-2-invert-normal": "Invert",
  "cover-2-invert-strong-normal": "Invert Strong",
  "cover-2-invert-weak-normal": "Invert Weak",
  "cover-3-normal": "Normal",
  "man-normal": "Normal",
  "cover-1-pat": "PAT",
  "cover-2-pat": "PAT",
  "cover-3-pat": "PAT",
  "quarters-pat": "PAT",
  "man-pat": "PAT",
};

const defenseDescriptions: Record<DefenseId, string> = {
  "cover-1-normal":
    "Three shallow zone defenders plus one deep safety react to the receivers while the blitzer tracks the quarterback.",
  "cover-2-normal":
    "Four zone defenders react to the receivers while the blitzer tracks the quarterback.",
  "cover-2-invert-normal":
    "Corners bail to the deep halves while safeties come down into middle-biased shallow zones and the blitzer tracks the quarterback.",
  "cover-2-invert-strong-normal":
    "The strong side inverts with the corner deep and safety shallow while the weak side plays normal Cover 2.",
  "cover-2-invert-weak-normal":
    "The weak side inverts with the corner deep and safety shallow while the strong side plays normal Cover 2.",
  "cover-3-normal":
    "Corners drift to eight yards and play the deepest receiver in their outside thirds while the safeties rotate like Cover 1.",
  "man-normal":
    "Four defenders match receivers by their snap alignment, with corners holding their cushion early while the blitzer tracks the quarterback.",
  "cover-1-pat":
    "PAT Cover 1 uses a compressed redzone shell with three shallow defenders, one end-zone safety, and a quarterback-tracking blitzer.",
  "cover-2-pat":
    "PAT Cover 2 splits the short field into shallow and end-zone halves while the blitzer tracks the quarterback.",
  "cover-3-pat":
    "PAT Cover 3 keeps outside defenders responsible for end-zone width while the safeties rotate through the middle.",
  "quarters-pat":
    "PAT Quarters splits the scoring area into four vertical quarters from two yards before the goal line to the back line.",
  "man-pat":
    "PAT Man matches spread receivers by snap alignment and sorts bunched receivers near the goal line while the blitzer tracks the quarterback.",
};

const twoPlusQbStrategyLabels: Record<TwoPlusQbStrategy, string> = {
  "single-blitzer": "Single Blitzer",
  "blitz-main-qb": "Blitz Main QB",
  "blitz-original-qb": "Blitz Original QB",
};

function generateDefenseFrames(defenseId: DefenseId, editor: EditorState) {
  if (defenseId === "cover-1-normal") return generateCover1NormalFrames(editor);
  if (defenseId === "cover-2-invert-normal") return generateCover2InvertNormalFrames(editor);
  if (defenseId === "cover-2-invert-strong-normal") {
    return generateCover2InvertStrongNormalFrames(editor);
  }
  if (defenseId === "cover-2-invert-weak-normal") {
    return generateCover2InvertWeakNormalFrames(editor);
  }
  if (defenseId === "cover-3-normal") return generateCover3NormalFrames(editor);
  if (defenseId === "man-normal") return generateManNormalFrames(editor);
  if (defenseId === "cover-1-pat") return generateCover1PatFrames(editor);
  if (defenseId === "cover-2-pat") return generateCover2PatFrames(editor);
  if (defenseId === "cover-3-pat") return generateCover3PatFrames(editor);
  if (defenseId === "quarters-pat") return generateQuartersPatFrames(editor);
  if (defenseId === "man-pat") return generateManPatFrames(editor);
  return generateCover2NormalFrames(editor);
}

function defaultDefenseForContext(context: PlayContext): DefenseId {
  return normalizePlayContext(context).field === "pat"
    ? "cover-1-pat"
    : "cover-1-normal";
}

function defenseForContext(defenseId: DefenseId, context: PlayContext): DefenseId {
  const normalized = normalizePlayContext(context);
  if (normalized.field === "pat") {
    if (defenseId.endsWith("-pat")) return defenseId;
    if (
      defenseId === "cover-2-invert-normal" ||
      defenseId === "cover-2-invert-strong-normal" ||
      defenseId === "cover-2-invert-weak-normal"
    ) {
      return "cover-2-pat";
    }
    return `${defenseId.replace("-normal", "")}-pat` as DefenseId;
  }
  if (defenseId === "quarters-pat") return "cover-1-normal";
  if (defenseId.endsWith("-normal")) return defenseId;
  return `${defenseId.replace("-pat", "")}-normal` as DefenseId;
}

function coreDefenseId(defenseId: DefenseId): DefenseId {
  if (
    defenseId === "cover-2-invert-normal" ||
    defenseId === "cover-2-invert-strong-normal" ||
    defenseId === "cover-2-invert-weak-normal"
  ) {
    return "cover-2-normal";
  }
  return defenseId;
}

function defenseVariantsFor(coreId: DefenseId): DefenseId[] {
  if (coreId === "cover-2-normal") {
    return [
      "cover-2-normal",
      "cover-2-invert-normal",
      "cover-2-invert-strong-normal",
      "cover-2-invert-weak-normal",
    ];
  }
  return [coreId];
}

function readStoredDefenseOverlayEnabled(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(DEFENSE_OVERLAY_STORAGE_KEY) === "true";
}

interface DragState {
  type: "player" | "control";
  playerId?: PlayerId;
  segmentIndex?: number;
  pointerId: number;
  lastPoint: Point;
  moved: boolean;
}

function copySegments(segments: RouteSegment[]): RouteSegment[] {
  return segments.map((segment) => ({
    start: { ...segment.start },
    end: { ...segment.end },
    control: segment.control ? { ...segment.control } : undefined,
  }));
}

function copyAudibleAnchor(route: NonNullable<EditorState["routes"][PlayerId]>["audible"]) {
  return route
    ? {
        anchorSegmentIndex: route.anchorSegmentIndex,
        anchorT: route.anchorT,
        anchorPoint: { ...route.anchorPoint },
      }
    : null;
}

function copySecondaryRoute(route: SecondaryRoute | undefined) {
  return route
    ? {
        holdYards: route.holdYards,
        segments: copySegments(route.segments),
      }
    : null;
}

function routeEndPoint(segments: RouteSegment[] | undefined): Point | null {
  const lastSegment = segments?.[segments.length - 1];
  return lastSegment ? { ...lastSegment.end } : null;
}

function commitDraftRoute(editor: EditorState): EditorState {
  if (!editor.draft) return editor;
  const { playerId, segments } = editor.draft;
  const routes = { ...editor.routes };
  if (editor.draft.mode === "audible") {
    const mainSegments = editor.draft.mainSegments ?? editor.draft.original?.segments ?? [];
    if (mainSegments.length > 0) {
      const route = editor.draft.original ? cloneRoute(editor.draft.original) : { playerId, segments: [] };
      route.delayedStart = editor.draft.delayedStart;
      route.segments = copySegments(mainSegments);
      if (editor.draft.audibleAnchor && segments.length > 0) {
        route.audible = {
          ...editor.draft.audibleAnchor,
          anchorPoint: { ...editor.draft.audibleAnchor.anchorPoint },
          segments: copySegments(segments),
        };
      } else {
        delete route.audible;
      }
      routes[playerId] = route;
    }
  } else if (editor.draft.mode === "secondary") {
    const mainSegments =
      editor.draft.mainSegments ?? editor.draft.original?.segments ?? [];
    if (mainSegments.length > 0) {
      const route = editor.draft.original
        ? cloneRoute(editor.draft.original)
        : { playerId, segments: [] };
      route.delayedStart = editor.draft.delayedStart;
      route.segments = copySegments(mainSegments);
      if (segments.length > 0) {
        route.secondary = {
          holdYards: SECONDARY_ROUTE_HOLD_YARDS,
          segments: copySegments(segments),
        };
      } else {
        delete route.secondary;
      }
      routes[playerId] = route;
    }
  } else if (segments.length > 0) {
    const route = editor.draft.original ? cloneRoute(editor.draft.original) : { playerId, segments: [] };
    route.delayedStart = editor.draft.delayedStart;
    route.segments = copySegments(segments);
    routes[playerId] = route;
  } else {
    delete routes[playerId];
  }
  return { ...editor, routes, draft: null };
}

function translateDraftRoute(draft: NonNullable<EditorState["draft"]>, delta: Point) {
  const translated = translateRoute(
    { playerId: draft.playerId, segments: draft.segments },
    delta,
  );
  const translatedMain = draft.mainSegments
    ? translateRoute({ playerId: draft.playerId, segments: draft.mainSegments }, delta)
        .segments
    : undefined;
  return {
    ...draft,
    delayedStart: draft.delayedStart ?? false,
    segments: translated.segments,
    mainSegments: translatedMain,
    audibleAnchor: draft.audibleAnchor
      ? {
          ...draft.audibleAnchor,
          anchorPoint: {
            x: draft.audibleAnchor.anchorPoint.x + delta.x,
            y: draft.audibleAnchor.anchorPoint.y + delta.y,
          },
        }
      : draft.audibleAnchor,
    original: draft.original ? translateRoute(draft.original, delta) : null,
  };
}

function formatYards(yards: number): string {
  const rounded = Math.round(yards);
  return Math.abs(yards - rounded) < TIMELINE_EPSILON
    ? String(rounded)
    : yards.toFixed(1);
}

function simulationPositionLabel(yards: number): string {
  if (yards < 0) {
    return `Pre-snap motion · ${formatYards(yards)} yd`;
  }

  const nearestStepIndex = Math.round(yards / SIMULATION_STEP_YARDS);
  const nearestStep = nearestStepIndex + 1;
  const nearestStepYards = nearestStepIndex * SIMULATION_STEP_YARDS;
  if (Math.abs(yards - nearestStepYards) < TIMELINE_EPSILON) {
    return `Step ${nearestStep} · ${formatYards(yards)} yards`;
  }

  const lowerStep = Math.floor(yards / SIMULATION_STEP_YARDS) + 1;
  return `Between steps ${lowerStep} and ${lowerStep + 1} · ${formatYards(yards)} yards`;
}

function simulationProgressLabel(yards: number): string {
  if (yards < 0) return "Go to pre-snap motion";
  const step = Math.round(yards / SIMULATION_STEP_YARDS) + 1;
  return `Go to step ${step}, ${formatYards(yards)} yards`;
}

function isVisiblePlaybackStep(yards: number): boolean {
  if (yards < 0) return true;
  return (
    Math.abs(yards % SIMULATION_STEP_YARDS) < TIMELINE_EPSILON ||
    Math.abs(yards - SIMULATION_MAX_YARDS) < TIMELINE_EPSILON
  );
}

function interpolatePoint(start: Point, end: Point, progress: number): Point {
  return {
    x: start.x + (end.x - start.x) * progress,
    y: start.y + (end.y - start.y) * progress,
  };
}

function zoneCenter(zone: ZoneBox): Point {
  if (zone.points && zone.points.length > 0) {
    return {
      x:
        zone.points.reduce((sum, point) => sum + point.x, 0) /
        zone.points.length,
      y:
        zone.points.reduce((sum, point) => sum + point.y, 0) /
        zone.points.length,
    };
  }

  return {
    x: zone.x + zone.width / 2,
    y: zone.y + zone.height / 2,
  };
}

function zonePolygonPoints(points: Point[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

function ballPositionForPlayback(
  editor: EditorState,
  frame: NonNullable<ReturnType<typeof getSimulationFrameAtYards>>,
): Point {
  const center = editor.players.C.position;
  const snapRecipient = editor.setup.snapRecipient;
  const snapSpot = playerSnapPosition(editor, snapRecipient);
  if (frame.yards < 0) return center;

  if (frame.yards < BALL_SNAP_TRANSFER_YARDS) {
    return interpolatePoint(
      center,
      snapSpot,
      frame.yards / BALL_SNAP_TRANSFER_YARDS,
    );
  }

  const pitchTarget = editor.setup.immediatePitchTarget;
  if (pitchTarget) {
    const pitchProgressYards = frame.yards - BALL_SNAP_TRANSFER_YARDS;
    const pitchSpot = playerSnapPosition(editor, pitchTarget);
    if (pitchProgressYards < BALL_PITCH_TRANSFER_YARDS) {
      return interpolatePoint(
        snapSpot,
        pitchSpot,
        pitchProgressYards / BALL_PITCH_TRANSFER_YARDS,
      );
    }
    return frame.offense[pitchTarget];
  }

  return frame.offense[snapRecipient];
}

function simulationDebugFrame(editor: EditorState, frame: SimulationFrame) {
  return {
    step: frame.step,
    yards: frame.yards,
    offense: frame.offense,
    ball: ballPositionForPlayback(editor, frame),
    defenders: Object.fromEntries(
      DEFENDER_IDS.map((id) => {
        const defender = frame.defenders[id];
        return [
          id,
          {
            position: defender.position,
            assignment: defender.assignment,
            hasQuarterbackContact: defender.hasQuarterbackContact,
          },
        ];
      }),
    ),
    zones: frame.zones,
  };
}

function buildSimulationDebugInfo(
  playback: SimulationPlaybackState,
  audibleSimulationPlayers: PlayerId[],
  activePlayId: number | null,
  activePlayName: string | null,
) {
  return {
    source: "flag-football-playbook.simulation-debug",
    schemaVersion: SIMULATION_DEBUG_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    app: {
      buildMode: "browser",
      url:
        typeof window === "undefined"
          ? null
          : `${window.location.origin}${window.location.pathname}`,
      userAgent:
        typeof window === "undefined" ? null : window.navigator.userAgent,
    },
    play: {
      id: activePlayId,
      name: activePlayName,
    },
    simulation: {
      defenseId: playback.defenseId,
      currentYards: playback.yards,
      isPlaying: playback.isPlaying,
      audibleSimulationPlayers,
      frameCount: playback.frames.length,
      visibleStepYards: playback.frames
        .filter((frame) => isVisiblePlaybackStep(frame.yards))
        .map((frame) => frame.yards),
    },
    field: fieldLayoutForContext(playback.editor.context),
    editor: playback.editor,
    frames: playback.frames.map((frame) =>
      simulationDebugFrame(playback.editor, frame),
    ),
  };
}

async function copyTextToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fall back for browsers that block the async clipboard API in app shells.
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!copied) throw new Error("Clipboard copy failed.");
}

function App() {
  const [editor, setEditor] = useState<EditorState>(() =>
    applyPlayerConfig(createInitialState(), DEFAULT_PLAYER_CONFIG),
  );
  const [playerConfig, setPlayerConfig] = useState<PlayerConfig>(DEFAULT_PLAYER_CONFIG);
  const [playerConfigExtras, setPlayerConfigExtras] = useState({ ...DEFAULT_PLAYER_CONFIG_EXTRAS });
  const [selectedDefenseId, setSelectedDefenseId] =
    useState<DefenseId>("cover-1-normal");
  const [defenseOverlayEnabled, setDefenseOverlayEnabled] = useState(
    readStoredDefenseOverlayEnabled,
  );
  const [playback, setPlayback] =
    useState<SimulationPlaybackState | null>(null);
  const [audiblePickerOpen, setAudiblePickerOpen] = useState(false);
  const [audibleSimulationPlayers, setAudibleSimulationPlayers] = useState<PlayerId[]>([]);
  const [debugCopyStatus, setDebugCopyStatus] =
    useState<"idle" | "copied" | "failed">("idle");
  const [debugCopyText, setDebugCopyText] = useState("");
  const [motionTargetPlayer, setMotionTargetPlayer] =
    useState<MotionPlayerId | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState | null>(null);

  // Auth / saved plays state
  const { user, loading: authLoading, setUser } = useAuth();
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeVault, setActiveVault] = useState<Vault>({ kind: "personal" });
  const [organizationInvite, setOrganizationInvite] = useState<{ token: string; organization?: { id: number; name: string }; invitedEmail?: string; organizationRole?: string; teams?: Array<{ id: number; name: string; role: string }>; error?: string } | null>(null);
  const [shareOffer, setShareOffer] = useState<{ token: string; type: "play" | "playbook"; name?: string; invitedEmail?: string; permission?: string; error?: string } | null>(null);
  const [activePlayId, setActivePlayId] = useState<number | null>(null);
  const [activePlayName, setActivePlayName] = useState<string | null>(null);
  const [activePlayAccess, setActivePlayAccess] = useState<SharingAccess | null>(null);
  const [activePlayLock, setActivePlayLock] = useState<EditLock | null>(null);
  const [activePlayLockError, setActivePlayLockError] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<EditorState | null>(null);
  const [activeView, setActiveView] = useState<AppView>("editor");
  const [pendingSharedPlaybookId, setPendingSharedPlaybookId] = useState<number | null>(null);
  const [showAuthPrompt, setShowAuthPrompt] = useState(false);
  const [pendingSaveMode, setPendingSaveMode] = useState<"create" | "update" | null>(null);
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [saveDialogMode, setSaveDialogMode] = useState<"create" | "update">("create");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSubmitting, setSaveSubmitting] = useState(false);
  const [isNavExpanded, setIsNavExpanded] = useState(true);
  const [isTabletOrNarrower, setIsTabletOrNarrower] = useState(false);
  const [isEditorStacked, setIsEditorStacked] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [dirtyWarningAction, setDirtyWarningAction] = useState<
    | { type: "load"; playId: number }
    | { type: "logout" }
    | null
  >(null);
  const [clearMenuOpen, setClearMenuOpen] = useState(false);
  const clearMenuRef = useRef<HTMLDivElement | null>(null);
  const clearMenuButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!user) { setOrganizations([]); setActiveVault({ kind: "personal" }); return; }
    let cancelled = false;
    fetch("/api/organizations", { credentials: "same-origin" }).then((response) => response.json()).then((data) => {
      if (!cancelled && data.ok) setOrganizations(data.organizations ?? []);
    }).catch(() => { if (!cancelled) setOrganizations([]); });
    return () => { cancelled = true; };
  }, [user]);

  // Close the clear-all popup when clicking outside or pressing Escape.
  useEffect(() => {
    if (!clearMenuOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (clearMenuRef.current?.contains(target)) return;
      if (clearMenuButtonRef.current?.contains(target)) return;
      setClearMenuOpen(false);
    };

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setClearMenuOpen(false);
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [clearMenuOpen]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;

    const syncResponsiveNav = () => {
      const tabletOrNarrower = window.matchMedia(TABLET_NAV_QUERY).matches;
      const phone = window.matchMedia(PHONE_NAV_QUERY).matches;
      const editorStacked = window.matchMedia(STACKED_EDITOR_QUERY).matches;
      setIsTabletOrNarrower(tabletOrNarrower);
      setIsEditorStacked(editorStacked);
      if (tabletOrNarrower) setIsNavExpanded(false);
      if (!phone) setIsMobileMenuOpen(false);
    };

    const tabletQuery = window.matchMedia(TABLET_NAV_QUERY);
    const phoneQuery = window.matchMedia(PHONE_NAV_QUERY);
    const stackedEditorQuery = window.matchMedia(STACKED_EDITOR_QUERY);
    syncResponsiveNav();
    tabletQuery.addEventListener("change", syncResponsiveNav);
    phoneQuery.addEventListener("change", syncResponsiveNav);
    stackedEditorQuery.addEventListener("change", syncResponsiveNav);
    return () => {
      tabletQuery.removeEventListener("change", syncResponsiveNav);
      phoneQuery.removeEventListener("change", syncResponsiveNav);
      stackedEditorQuery.removeEventListener("change", syncResponsiveNav);
    };
  }, []);

  // Load per-user player configuration when auth state is known.
  useEffect(() => {
    if (!user) {
      setPlayerConfig(DEFAULT_PLAYER_CONFIG);
      setPlayerConfigExtras({ ...DEFAULT_PLAYER_CONFIG_EXTRAS });
      return;
    }
    let cancelled = false;
    fetchPlayerConfig().then((config) => {
      if (cancelled) return;
      if (config) {
        setPlayerConfig(config.players);
        setPlayerConfigExtras(config.extras);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Apply the current player config to a blank/new play so the editor reflects
  // the user's chosen labels and colors in real time.
  useEffect(() => {
    if (activePlayId) return;
    setEditor((current) => applyPlayerConfig(current, playerConfig));
  }, [playerConfig, activePlayId]);

  useEffect(() => {
    window.localStorage.setItem(
      DEFENSE_OVERLAY_STORAGE_KEY,
      String(defenseOverlayEnabled),
    );
  }, [defenseOverlayEnabled]);

  useEffect(() => {
    if (!activePlayId || !activePlayAccess?.canEdit) {
      setActivePlayLock(null);
      setActivePlayLockError(null);
      return;
    }

    let cancelled = false;
    let token: string | null = null;
    const renew = async () => {
      try {
        const lock = await acquireEditLock("play", activePlayId);
        if (cancelled) return;
        token = lock.token;
        setActivePlayLock(lock);
        setActivePlayLockError(null);
      } catch (err) {
        if (cancelled) return;
        setActivePlayLock(null);
        setActivePlayLockError(err instanceof Error ? err.message : "Edit lock unavailable");
      }
    };

    void renew();
    const interval = window.setInterval(() => {
      void renew();
    }, 30_000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      if (token) void releaseEditLock("play", activePlayId, token);
    };
  }, [activePlayId, activePlayAccess?.canEdit]);

  useEffect(() => {
    if (authLoading) return;
    const organizationInviteMatch = /^\/organization-invite\/([^/]+)/.exec(window.location.pathname);
    if (organizationInviteMatch) {
      let cancelled = false;
      void (async () => {
        try {
          const response = await fetch(`/api/organization-invites/${organizationInviteMatch[1]}`, { credentials: "same-origin" });
          const data = await response.json();
          if (cancelled) return;
          if (!response.ok || !data.ok) {
            if (data.code === "SIGN_IN_REQUIRED") setShowAuthPrompt(true);
            else setOrganizationInvite({ token: organizationInviteMatch[1], error: data.error ?? "Invitation is unavailable" });
            return;
          }
          const invitation = data.invitation;
          setOrganizationInvite({ token: organizationInviteMatch[1], organization: invitation ? { id: invitation.organizationId, name: invitation.organizationName } : undefined, invitedEmail: invitation?.invitedEmail, organizationRole: invitation?.organizationRole, teams: invitation?.teams ?? [] });
        } catch { if (!cancelled) setOrganizationInvite({ token: organizationInviteMatch[1], error: "Invitation is unavailable" }); }
      })();
      return () => { cancelled = true; };
    }
    const match = /^\/share\/(play|playbook)\/([^/]+)/.exec(window.location.pathname);
    if (!match) return;

    let cancelled = false;
    const openSharedLink = async () => {
      const [, resourceType, token] = match;
      try {
        const response = await fetch(`/api/shares/${token}`, { credentials: "same-origin" });
        const data = await response.json();
        if (cancelled) return;
        if (!response.ok || !data.ok) {
          if (data.code === "SIGN_IN_REQUIRED") setShowAuthPrompt(true);
          else {
            setPlaysError(data.error ?? "Share link failed");
            setActiveView("plays");
          }
          return;
        }
        setShareOffer({ token, type: resourceType as "play" | "playbook", name: data.resourceName, invitedEmail: data.invitedEmail, permission: data.permission });
      } catch {
        if (!cancelled) {
          setPlaysError("Share link failed");
          setActiveView("plays");
        }
      }
    };

    void openSharedLink();
    return () => {
      cancelled = true;
    };
  }, [authLoading, user?.email]);

  useEffect(() => {
    setSelectedDefenseId((current) => defenseForContext(current, editor.context));
  }, [editor.context]);

  // On initial mount, mark the default blank state as the saved snapshot so
  // loading doesn't warn about unsaved changes to an empty play.
  useEffect(() => {
    if (savedSnapshot === null && !activePlayId) {
      setSavedSnapshot(editor);
    }
  }, [savedSnapshot, activePlayId, editor]);

  const isDirty = useMemo(
    () => isEditorDirty(editor, savedSnapshot),
    [editor, savedSnapshot],
  );

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (isDirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const activePlayer = editor.draft
    ? editor.players[editor.draft.playerId]
    : null;
  const selectedPlayerId = editor.draft?.playerId ?? null;
  const selectedMotionPlayer =
    selectedPlayerId && selectedPlayerId !== "C"
      ? (selectedPlayerId as MotionPlayerId)
      : null;
  const twoPlusQbEnabled = isTwoPlusQbActive(editor);
  const fieldLayout = useMemo(
    () => fieldLayoutForContext(editor.context),
    [editor.context],
  );
  const gridPoints = useMemo(
    () => (activePlayer ? getGridPoints(activePlayer.position, fieldLayout.gridStepY) : []),
    [activePlayer, fieldLayout.gridStepY],
  );
  const currentFrame = useMemo(
    () =>
      playback
        ? getSimulationFrameAtYards(playback.editor, playback.frames, playback.yards)
        : null,
    [playback],
  );
  const overlayFrame = useMemo(
    () =>
      !playback && defenseOverlayEnabled
        ? generateDefenseFrames(selectedDefenseId, editor)[0]
        : null,
    [defenseOverlayEnabled, editor, playback, selectedDefenseId],
  );
  const displayFrame = currentFrame ?? overlayFrame;
  const displayDefenseId = playback?.defenseId ?? selectedDefenseId;
  const displayCoreDefenseId = coreDefenseId(displayDefenseId);
  const defenseButtonIds: DefenseId[] =
    normalizePlayContext(editor.context).field === "pat"
      ? ["cover-1-pat", "cover-2-pat", "cover-3-pat", "quarters-pat", "man-pat"]
      : ["cover-1-normal", "cover-2-normal", "cover-3-normal", "man-normal"];
  const defenseVariantIds = defenseVariantsFor(displayCoreDefenseId);
  const playbackBallPosition =
    playback && currentFrame ? ballPositionForPlayback(playback.editor, currentFrame) : null;
  const playbackStepFrames = useMemo(
    () =>
      playback
        ? playback.frames.filter((frame) => isVisiblePlaybackStep(frame.yards))
        : [],
    [playback],
  );
  const playbackYards = playback?.yards ?? 0;
  const currentStepIndex = playbackStepFrames.length
    ? playbackStepFrames.reduce(
        (closestIndex, frame, index) =>
          Math.abs(frame.yards - playbackYards) <
          Math.abs(playbackStepFrames[closestIndex].yards - playbackYards)
            ? index
            : closestIndex,
        0,
      )
    : 0;
  const playbackStartYards = playback?.frames[0]?.yards ?? 0;
  const playbackEndYards =
    playback?.frames[playback.frames.length - 1]?.yards ?? SIMULATION_MAX_YARDS;

  useEffect(() => {
    if (!playback?.isPlaying) return;

    const timer = window.setInterval(() => {
      setPlayback((current) => {
        if (!current?.isPlaying) return current;
        const yards = Math.min(
          current.yards + YARDS_PER_PLAYBACK_TICK,
          current.frames[current.frames.length - 1]?.yards ?? SIMULATION_MAX_YARDS,
        );
        const endYards = current.frames[current.frames.length - 1]?.yards ?? SIMULATION_MAX_YARDS;
        return {
          ...current,
          yards,
          isPlaying: yards < endYards,
        };
      });
    }, PLAYBACK_TICK_MS);

    return () => window.clearInterval(timer);
  }, [playback?.isPlaying]);



  const toFieldPoint = (
    event: Pick<PointerEvent, "clientX" | "clientY">,
  ): Point => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const clientX = Number.isFinite(event.clientX) ? event.clientX : 0;
    const clientY = Number.isFinite(event.clientY) ? event.clientY : 0;

    const ctm = svg.getScreenCTM();
    if (ctm) {
      const point = new DOMPoint(clientX, clientY).matrixTransform(
        ctm.inverse(),
      );
      if (Number.isFinite(point.x) && Number.isFinite(point.y)) {
        return { x: point.x, y: point.y };
      }
    }

    const rect = svg.getBoundingClientRect();
    const width = rect.width || 1000;
    const height = rect.height || 1000;
    return {
      x: ((clientX - rect.left) / width) * 1000,
      y: ((clientY - rect.top) / height) * 1000,
    };
  };

  const markDirtySnapshot = (nextEditor: EditorState) => {
    // Snapshot stays the same; dirty detection compares nextEditor to it.
    return nextEditor;
  };

  const selectPlayer = (playerId: PlayerId) => {
    if (playback) return;
    if (playerId === "C") setMotionTargetPlayer(null);
    setEditor((current) => {
      const existing = current.routes[playerId];
      let routes = current.routes;
      let draft = current.draft;

      // Auto-save the previous receiver's draft when switching to another receiver.
      if (draft && draft.playerId !== playerId) {
        routes = commitDraftRoute(current).routes;
        draft = null;
      }

      return markDirtySnapshot({
        ...current,
        routes,
        draft: {
          playerId,
          original: existing ? cloneRoute(existing) : null,
          mode: "main",
          segments: existing ? copySegments(existing.segments) : [],
          delayedStart: existing?.delayedStart ?? false,
          mainSegments: undefined,
          audibleAnchor: null,
          selectedSegment: null,
        },
      });
    });
  };

  const handleFieldClick = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (playback || dragRef.current?.moved) return;
    if (!editor.draft && !motionTargetPlayer) return;

    const rawPoint = clampPoint(toFieldPoint(event), 8);
    let nextPoint = snapToGrid(rawPoint, gridPoints);

    if (motionTargetPlayer) {
      setEditor((current) => {
        const playerId = motionTargetPlayer;
        const previousSnap = playerSnapPosition(current, playerId);
        const delta = {
          x: nextPoint.x - previousSnap.x,
          y: nextPoint.y - previousSnap.y,
        };
        const acceptedRoute = current.routes[playerId];
        let draft = current.draft;
        if (draft?.playerId === playerId) {
          draft = translateDraftRoute(draft, delta);
        }
        return markDirtySnapshot({
          ...current,
          setup: {
            ...current.setup,
            motions: {
              ...current.setup.motions,
              [playerId]: { ...nextPoint },
            },
          },
          routes: acceptedRoute
            ? {
                ...current.routes,
                [playerId]: translateRoute(acceptedRoute, delta),
              }
            : current.routes,
          draft,
        });
      });
      setMotionTargetPlayer(null);
      return;
    }

    setEditor((current) => {
      if (!current.draft) return current;
      if (current.draft.mode === "audible-anchor") return current;
      const player = current.players[current.draft.playerId];
      const lastSegment =
        current.draft.segments[current.draft.segments.length - 1];
      const secondaryStart = routeEndPoint(
        current.draft.mainSegments ?? current.draft.original?.segments ?? current.draft.segments,
      );
      const start =
        lastSegment?.end ??
        (current.draft.mode === "audible"
          ? current.draft.audibleAnchor?.anchorPoint
          : current.draft.mode === "secondary"
            ? secondaryStart
          : routeStartForPlayer(current, player.id));
      if (!start) return current;
      nextPoint = event.shiftKey
        ? snapToGrid(
            clampPoint(lockPointToRouteAngle(start, rawPoint), 8),
            gridPoints,
          )
        : isTabletOrNarrower
          ? snapToGrid(
              clampPoint(
                lockPointToRouteAngleWithinTolerance(
                  start,
                  rawPoint,
                  TOUCH_ROUTE_ANGLE_SNAP_DEGREES,
                ),
                8,
              ),
              gridPoints,
            )
        : nextPoint;

      if (Math.hypot(nextPoint.x - start.x, nextPoint.y - start.y) < 8) {
        return current;
      }

      return markDirtySnapshot({
        ...current,
        draft: {
          ...current.draft,
          segments: [
            ...current.draft.segments,
            { start: { ...start }, end: { ...nextPoint } },
          ],
          selectedSegment: current.draft.segments.length,
        },
      });
    });
  };

  const handlePlayerPointerDown = (
    event: ReactPointerEvent<SVGGElement>,
    playerId: PlayerId,
  ) => {
    event.stopPropagation();
    if (playback) return;
    const player = editor.players[playerId];
    if (player.locked) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      type: "player",
      playerId,
      pointerId: event.pointerId,
      lastPoint: toFieldPoint(event),
      moved: false,
    };
  };

  const handlePlayerPointerMove = (
    event: ReactPointerEvent<SVGGElement>,
  ) => {
    const drag = dragRef.current;
    if (
      !drag ||
      drag.type !== "player" ||
      drag.pointerId !== event.pointerId ||
      !drag.playerId
    ) {
      return;
    }

    const nextPointer = toFieldPoint(event);
    const delta = {
      x: nextPointer.x - drag.lastPoint.x,
      y: nextPointer.y - drag.lastPoint.y,
    };
    if (Math.hypot(delta.x, delta.y) < 0.5) return;

    drag.moved = true;
    drag.lastPoint = nextPointer;
    const playerId = drag.playerId;

    setEditor((current) => {
      const player = current.players[playerId];
      const nextPosition = clampOffensivePlayerPosition(
        {
          x: player.position.x + delta.x,
          y: player.position.y + delta.y,
        },
        current.context,
      );
      const appliedDelta = {
        x: nextPosition.x - player.position.x,
        y: nextPosition.y - player.position.y,
      };
      const acceptedRoute = current.routes[playerId];
      const routeFollowsPlayer = !current.setup.motions[playerId as MotionPlayerId];
      let draft = current.draft;
      if (draft?.playerId === playerId && routeFollowsPlayer) {
        draft = translateDraftRoute(draft, appliedDelta);
      }

      return markDirtySnapshot({
        ...current,
        players: {
          ...current.players,
          [playerId]: { ...player, position: nextPosition },
        },
        routes: acceptedRoute && routeFollowsPlayer
          ? {
              ...current.routes,
              [playerId]: translateRoute(acceptedRoute, appliedDelta),
            }
          : current.routes,
        draft,
      });
    });
  };

  const finishPlayerPointer = (
    event: ReactPointerEvent<SVGGElement>,
    playerId: PlayerId,
  ) => {
    event.stopPropagation();
    const drag = dragRef.current;
    const wasMoved = drag?.type === "player" && drag.moved;
    dragRef.current = null;
    if (!wasMoved) selectPlayer(playerId);
  };

  const selectSegment = (
    event: ReactPointerEvent<SVGPathElement>,
    index: number,
  ) => {
    event.stopPropagation();
    setEditor((current) =>
      current.draft
        ? markDirtySnapshot({
            ...current,
            draft: { ...current.draft, selectedSegment: index },
          })
        : current,
    );
  };

  const selectAudibleAnchor = (
    event: ReactPointerEvent<SVGPathElement>,
    index: number,
    segment: RouteSegment,
  ) => {
    event.stopPropagation();
    const snapDistance =
      (fieldLayout.gridStepY / SIMULATION_STEP_YARDS) * AUDIBLE_ENDPOINT_SNAP_YARDS;
    const anchor = audibleAnchorForSegmentClick(
      segment,
      index,
      toFieldPoint(event),
      snapDistance,
    );
    setEditor((current) => {
      if (!current.draft || current.draft.mode !== "audible-anchor") return current;
      return markDirtySnapshot({
        ...current,
        draft: {
          ...current.draft,
          mode: "audible",
          mainSegments: copySegments(current.draft.segments),
          audibleAnchor: anchor,
          segments: [],
          selectedSegment: null,
        },
      });
    });
  };

  const addAudible = () => {
    setEditor((current) => {
      if (!current.draft || current.draft.segments.length === 0) return current;
      return markDirtySnapshot({
        ...current,
        draft: {
          ...current.draft,
          mode: "audible-anchor",
          mainSegments: undefined,
          audibleAnchor: null,
          selectedSegment: null,
        },
      });
    });
  };

  const addSecondary = () => {
    setEditor((current) => {
      if (!current.draft || current.draft.mode !== "main" || current.draft.segments.length === 0) {
        return current;
      }
      return markDirtySnapshot({
        ...current,
        draft: {
          ...current.draft,
          mode: "secondary",
          mainSegments: copySegments(current.draft.segments),
          segments: [],
          selectedSegment: null,
        },
      });
    });
  };

  const editAudible = () => {
    setEditor((current) => {
      const draft = current.draft;
      const audible = draft?.original?.audible;
      if (!draft || !audible) return current;
      return markDirtySnapshot({
        ...current,
        draft: {
          ...draft,
          mode: "audible",
          mainSegments: copySegments(draft.segments),
          audibleAnchor: copyAudibleAnchor(audible),
          segments: copySegments(audible.segments),
          selectedSegment: audible.segments.length ? audible.segments.length - 1 : null,
        },
      });
    });
  };

  const editSecondary = () => {
    setEditor((current) => {
      const draft = current.draft;
      const secondary = draft?.original?.secondary;
      if (!draft || !secondary) return current;
      const copiedSecondary = copySecondaryRoute(secondary);
      if (!copiedSecondary) return current;
      return markDirtySnapshot({
        ...current,
        draft: {
          ...draft,
          mode: "secondary",
          mainSegments: copySegments(draft.segments),
          segments: copySegments(copiedSecondary.segments),
          selectedSegment: copiedSecondary.segments.length ? copiedSecondary.segments.length - 1 : null,
        },
      });
    });
  };

  const clearAudible = () => {
    setEditor((current) => {
      const playerId = current.draft?.playerId;
      if (!playerId) return current;
      const routes = { ...current.routes };
      const acceptedRoute = routes[playerId];
      if (acceptedRoute) {
        const nextRoute = cloneRoute(acceptedRoute);
        delete nextRoute.audible;
        routes[playerId] = nextRoute;
      }
      let draft = current.draft;
      if (draft) {
        const original = draft.original ? cloneRoute(draft.original) : null;
        if (original) delete original.audible;
        draft = {
          ...draft,
          original,
          mode: "main",
          segments: copySegments(draft.mainSegments ?? draft.original?.segments ?? draft.segments),
          mainSegments: undefined,
          audibleAnchor: null,
          selectedSegment: null,
        };
      }
      return markDirtySnapshot({ ...current, routes, draft });
    });
  };

  const clearSecondary = () => {
    setEditor((current) => {
      const playerId = current.draft?.playerId;
      if (!playerId) return current;
      const routes = { ...current.routes };
      const acceptedRoute = routes[playerId];
      if (acceptedRoute) {
        const nextRoute = cloneRoute(acceptedRoute);
        delete nextRoute.secondary;
        routes[playerId] = nextRoute;
      }
      let draft = current.draft;
      if (draft) {
        const original = draft.original ? cloneRoute(draft.original) : null;
        if (original) delete original.secondary;
        draft = {
          ...draft,
          original,
          mode: "main",
          segments: copySegments(draft.mainSegments ?? draft.original?.segments ?? draft.segments),
          mainSegments: undefined,
          selectedSegment: null,
        };
      }
      return markDirtySnapshot({ ...current, routes, draft });
    });
  };

  const toggleDelayedStart = () => {
    setEditor((current) => {
      if (!current.draft || current.draft.mode !== "main" || !current.draft.playerId) {
        return current;
      }

      const playerId = current.draft.playerId;
      const delayedStart = !current.draft.delayedStart;
      const routes = { ...current.routes };
      const route = routes[playerId];
      if (route) {
        routes[playerId] = {
          ...route,
          delayedStart,
        };
      }

      return markDirtySnapshot({
        ...current,
        routes,
        draft: {
          ...current.draft,
          delayedStart,
        },
      });
    });
  };

  const toggleCurve = () => {
    setEditor((current) => {
      if (!current.draft || current.draft.selectedSegment === null) {
        return current;
      }
      const index = current.draft.selectedSegment;
      const segments = copySegments(current.draft.segments);
      const segment = segments[index];
      segment.control = segment.control
        ? undefined
        : segmentMidpoint(segment);
      return markDirtySnapshot({
        ...current,
        draft: { ...current.draft, segments },
      });
    });
  };

  const handleControlPointerDown = (
    event: ReactPointerEvent<SVGCircleElement>,
    segmentIndex: number,
  ) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      type: "control",
      segmentIndex,
      pointerId: event.pointerId,
      lastPoint: toFieldPoint(event),
      moved: false,
    };
  };

  const handleControlPointerMove = (
    event: ReactPointerEvent<SVGCircleElement>,
  ) => {
    const drag = dragRef.current;
    if (
      !drag ||
      drag.type !== "control" ||
      drag.pointerId !== event.pointerId ||
      drag.segmentIndex === undefined
    ) {
      return;
    }
    const nextPoint = clampPoint(toFieldPoint(event), 8);
    drag.moved = true;
    setEditor((current) => {
      if (!current.draft) return current;
      const segments = copySegments(current.draft.segments);
      segments[drag.segmentIndex!] = {
        ...segments[drag.segmentIndex!],
        control: nextPoint,
      };
      return markDirtySnapshot({
        ...current,
        draft: { ...current.draft, segments },
      });
    });
  };

  const acceptRoute = () => {
    setEditor((current) => markDirtySnapshot(commitDraftRoute(current)));
  };

  const cancelRoute = () => {
    setEditor((current) => ({ ...current, draft: null }));
  };

  const clearRoute = () => {
    setEditor((current) => {
      if (!current.draft) return current;
      const routes = { ...current.routes };
      delete routes[current.draft.playerId];
      return markDirtySnapshot({ ...current, routes, draft: null });
    });
  };

  const clearAllRoutes = () => {
    setEditor((current) =>
      markDirtySnapshot({
        ...current,
        routes: {},
        draft: null,
      }),
    );
    setClearMenuOpen(false);
  };

  const resetEverything = () => {
    setEditor(applyPlayerConfig(createInitialState(), playerConfig));
    setActivePlayId(null);
    setActivePlayName(null);
    setSavedSnapshot(null);
    setClearMenuOpen(false);
  };

  const handleResetEverythingClick = () => {
    resetEverything();
  };

  const applyPlayContext = (context: PlayContext) => {
    const normalized = normalizePlayContext(context);
    setEditor(applyPlayerConfig(createInitialState(normalized), playerConfig));
    setSelectedDefenseId((current) => defenseForContext(current, normalized));
    setPlayback(null);
    setActivePlayId(null);
    setActivePlayName(null);
    setSavedSnapshot(null);
    setMotionTargetPlayer(null);
  };

  const setFieldKind = (field: PlayContext["field"]) => {
    const nextContext =
      field === "pat"
        ? { field: "pat" as const, patPoints: 1 as PatPoints }
        : { field: "normal" as const };
    if (normalizePlayContext(editor.context).field === nextContext.field) return;
    applyPlayContext(nextContext);
  };

  const setPatPoints = (patPoints: PatPoints) => {
    const current = normalizePlayContext(editor.context);
    if (current.field !== "pat" || current.patPoints === patPoints) return;
    applyPlayContext({ field: "pat", patPoints });
  };

  const setSnapRecipient = (snapRecipient: SnapRecipientId) => {
    setEditor((current) =>
      markDirtySnapshot({
        ...current,
        setup: {
          ...current.setup,
          snapRecipient,
          immediatePitchTarget:
            current.setup.immediatePitchTarget === snapRecipient
              ? null
              : current.setup.immediatePitchTarget,
        },
      }),
    );
  };

  const setImmediatePitchTarget = (target: SnapRecipientId | null) => {
    setEditor((current) =>
      markDirtySnapshot({
        ...current,
        setup: {
          ...current.setup,
          immediatePitchTarget:
            target && target !== current.setup.snapRecipient ? target : null,
        },
      }),
    );
  };

  const toggleAlternateQb = (playerId: (typeof ALTERNATE_QB_IDS)[number]) => {
    setEditor((current) => {
      const hasPlayer = current.setup.alternateQbs.includes(playerId);
      return markDirtySnapshot({
        ...current,
        setup: {
          ...current.setup,
          alternateQbs: hasPlayer
            ? current.setup.alternateQbs.filter((id) => id !== playerId)
            : [...current.setup.alternateQbs, playerId],
        },
      });
    });
  };

  const setTwoPlusQbStrategy = (strategy: TwoPlusQbStrategy) => {
    setEditor((current) =>
      markDirtySnapshot({
        ...current,
        setup: {
          ...current.setup,
          twoPlusQbStrategy: strategy,
        },
      }),
    );
  };

  const clearMotionForSelectedPlayer = () => {
    if (!selectedMotionPlayer) return;
    setEditor((current) => {
      const playerId = selectedMotionPlayer;
      const previousSnap = playerSnapPosition(current, playerId);
      const nextSnap = current.players[playerId].position;
      const delta = {
        x: nextSnap.x - previousSnap.x,
        y: nextSnap.y - previousSnap.y,
      };
      const motions = { ...current.setup.motions };
      delete motions[playerId];
      const acceptedRoute = current.routes[playerId];
      let draft = current.draft;
      if (draft?.playerId === playerId) {
        draft = translateDraftRoute(draft, delta);
      }
      return markDirtySnapshot({
        ...current,
        setup: { ...current.setup, motions },
        routes: acceptedRoute
          ? {
              ...current.routes,
              [playerId]: translateRoute(acceptedRoute, delta),
            }
          : current.routes,
        draft,
      });
    });
    setMotionTargetPlayer(null);
  };

  const undoPoint = () => {
    setEditor((current) => {
      if (!current.draft || current.draft.segments.length === 0) {
        return current;
      }
      const segments = current.draft.segments.slice(0, -1);
      return markDirtySnapshot({
        ...current,
        draft: {
          ...current.draft,
          segments,
          selectedSegment: segments.length ? segments.length - 1 : null,
        },
      });
    });
  };

  const audibleEligiblePlayers = PLAYER_IDS.filter(
    (playerId) => !!editor.routes[playerId]?.audible,
  );

  const toggleAudibleSimulationPlayer = (playerId: PlayerId) => {
    setAudibleSimulationPlayers((current) => {
      const next = current.includes(playerId)
        ? current.filter((id) => id !== playerId)
        : [...current, playerId];

      if (playback) {
        rebuildSimulationPlayback(next, playback.yards);
      }

      return next;
    });
  };

  const simulationEditorWithAudibles = (
    baseEditor: EditorState,
    selectedPlayers = audibleSimulationPlayers,
  ): EditorState => {
    const selected = new Set(selectedPlayers);
    const routes = { ...baseEditor.routes };
    for (const playerId of selected) {
      const route = routes[playerId];
      if (route?.audible) {
        const composed = composeAudibleRoute(route);
        routes[playerId] = { ...composed };
      }
    }
    return { ...baseEditor, routes, draft: null };
  };

  const rebuildSimulationPlayback = (
    selectedPlayers: PlayerId[],
    preserveYards?: number,
  ) => {
    setPlayback((current) => {
      if (!current) return current;

      const committedEditor = commitDraftRoute(editor);
      const simulationEditor = simulationEditorWithAudibles(
        committedEditor,
        selectedPlayers,
      );
      const frames = generateDefenseFrames(current.defenseId, simulationEditor);
      const minYards = frames[0]?.yards ?? 0;
      const maxYards = frames[frames.length - 1]?.yards ?? SIMULATION_MAX_YARDS;
      const yardMark = preserveYards ?? current.yards;

      return {
        ...current,
        editor: simulationEditor,
        frames,
        yards: Math.max(minYards, Math.min(yardMark, maxYards)),
        isPlaying: false,
      };
    });
  };

  const restartSimulationWith = (newDefenseId: DefenseId) => {
    setSelectedDefenseId(newDefenseId);
    if (!playback) return;
    const simulationEditor = simulationEditorWithAudibles(commitDraftRoute(editor));
    const frames = generateDefenseFrames(newDefenseId, simulationEditor);
    setPlayback({
      defenseId: newDefenseId,
      editor: simulationEditor,
      frames,
      yards: frames[0]?.yards ?? 0,
      isPlaying: false,
    });
  };

  const startSimulation = () => {
    const committedEditor = commitDraftRoute(editor);
    setEditor(committedEditor);
    const simulationEditor = simulationEditorWithAudibles(committedEditor);
    const frames = generateDefenseFrames(selectedDefenseId, simulationEditor);
    setPlayback({
      defenseId: selectedDefenseId,
      editor: simulationEditor,
      frames,
      yards: frames[0]?.yards ?? 0,
      isPlaying: false,
    });
  };

  const setSimulationPosition = (yards: number) => {
    setPlayback((current) =>
      current
        ? {
            ...current,
            yards: Math.max(
              current.frames[0]?.yards ?? 0,
              Math.min(
                yards,
                current.frames[current.frames.length - 1]?.yards ??
                  SIMULATION_MAX_YARDS,
              ),
            ),
            isPlaying: false,
          }
        : current,
    );
  };

  const goToPreviousStep = () => {
    if (!playback) return;
    const targetFrame = [...playbackStepFrames]
      .reverse()
      .find((frame) => frame.yards < playback.yards - TIMELINE_EPSILON);
    if (targetFrame) setSimulationPosition(targetFrame.yards);
  };

  const goToNextStep = () => {
    if (!playback) return;
    const targetFrame = playbackStepFrames.find(
      (frame) => frame.yards > playback.yards + TIMELINE_EPSILON,
    );
    if (targetFrame) setSimulationPosition(targetFrame.yards);
  };

  const togglePlayback = () => {
    setPlayback((current) =>
      current
        ? {
            ...current,
            isPlaying: !current.isPlaying,
          }
        : current,
    );
  };

  const replaySimulation = () => {
    setPlayback((current) =>
      current
        ? {
            ...current,
            yards: current.frames[0]?.yards ?? 0,
            isPlaying: true,
          }
        : current,
    );
  };

  const exitPlayback = () => setPlayback(null);

  const copySimulationDebugInfo = async () => {
    if (!playback) return;

    const debugInfo = buildSimulationDebugInfo(
      playback,
      audibleSimulationPlayers,
      activePlayId,
      activePlayName,
    );
    const debugText = JSON.stringify(debugInfo, null, 2);

    try {
      await copyTextToClipboard(debugText);
      setDebugCopyStatus("copied");
      setDebugCopyText("");
    } catch {
      setDebugCopyStatus("failed");
      setDebugCopyText(debugText);
    }
  };

  // Saved plays actions
  const needsSharedPlayLock = activePlayId !== null && Boolean(activePlayAccess?.canEdit && !activePlayAccess.isOwner);
  const activePlayMatchesVault = activePlayId === null || !activePlayAccess?.vault
    || (activePlayAccess.vault === "personal" && activeVault.kind === "personal")
    || (activePlayAccess.vault === "organization" && activeVault.kind === "organization"
      && activePlayAccess.organizationId === activeVault.organization.id
      && (activeVault.archive
        ? activePlayAccess.owningTeamId === null
        : activePlayAccess.owningTeamId !== null && (activeVault.teamId === null || activeVault.teamId === activePlayAccess.owningTeamId)));
  const activePlayIsInOtherVault = !activePlayMatchesVault;
  const canCreateInActiveVault = canCreatePlayInVault(activeVault);
  const canCopyPersonalPlayToActiveTeam = activePlayAccess?.vault === "personal" && activeVault.kind === "organization" && canCreateInActiveVault;
  const editorReadOnly = activePlayId !== null && activePlayAccess
    ? !activePlayAccess.canEdit || Boolean(activePlayLockError) || (needsSharedPlayLock && !activePlayLock)
    : false;
  const canUseSaveActions = editor.draft === null;
  const canSave = canUseSaveActions && !editorReadOnly && !activePlayIsInOtherVault;
  const canSaveAs = canUseSaveActions && activePlayAccess?.vault !== "organization" && canCreateInActiveVault;

  const handleSaveClick = () => {
    if (!canUseSaveActions || !canCreateInActiveVault || editorReadOnly || (activePlayIsInOtherVault && !canCopyPersonalPlayToActiveTeam)) return;
    if (!user) {
      setShowAuthPrompt(true);
      setPendingSaveMode(activePlayId ? "update" : "create");
      return;
    }
    if (activePlayId && !canCopyPersonalPlayToActiveTeam) {
      setSaveDialogMode("update");
    } else {
      setSaveDialogMode("create");
    }
    setShowSaveDialog(true);
  };

  const handleSaveAsClick = () => {
    if (!canSaveAs) return;
    if (!user) {
      setShowAuthPrompt(true);
      setPendingSaveMode("create");
      return;
    }
    setSaveDialogMode("create");
    setShowSaveDialog(true);
  };

  const handleAuthSuccess = (nextUser: User) => {
    setUser(nextUser);
    setShowAuthPrompt(false);
    if (pendingSaveMode) {
      setSaveDialogMode(pendingSaveMode);
      setShowSaveDialog(true);
      setPendingSaveMode(null);
    }
  };

  const handleCancelAuthPrompt = () => {
    setShowAuthPrompt(false);
    setPendingSaveMode(null);
  };

  const handleSaveSubmit = async (name: string, description: string) => {
    setSaveSubmitting(true);
    setSaveError(null);
    try {
      const payload = playToApiPayload(
        editor,
        defenseForContext(selectedDefenseId, editor.context),
        playerConfig,
      );
      if (saveDialogMode === "update" && activePlayId) {
        const response = await fetch(`/api/plays/${activePlayId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ name, description, playData: payload, lockToken: activePlayLock?.token }),
        });
        const data = await response.json();
        if (!response.ok) {
          setSaveError(data.error ?? "Save failed");
          if (response.status === 423) {
            setActivePlayLockError(data.error ?? "Edit lock unavailable");
          }
        } else {
          setActivePlayName(data.play.name);
          setActivePlayAccess(data.play.access ?? null);
          setSavedSnapshot(
            loadPlayIntoEditor(data.play.playData)?.editor ?? editor,
          );
          setShowSaveDialog(false);
        }
      } else {
        const creatingInOrganization = activeVault.kind === "organization";
        if (creatingInOrganization && !canCreatePlayInVault(activeVault)) {
          setSaveError("Choose a team where you can create plays before saving organization content.");
          return;
        }
        const response = await fetch("/api/plays", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(creatingInOrganization
            ? { organizationId: activeVault.organization.id, owningTeamId: activeVault.teamId, name, description, playData: payload }
            : { name, description, playData: payload }),
        });
        const data = await response.json();
        if (!response.ok) {
          setSaveError(data.error ?? "Save failed");
        } else {
          const created = data.play ?? (data.id ? { id: data.id, name, playData: payload } : null);
          setActivePlayId(created.id);
          setActivePlayName(created.name);
          setActivePlayAccess(created.access ?? (creatingInOrganization ? { canView: true, canEdit: true, canDelete: false, canShare: false, canDuplicate: false, canExport: false, canLeave: false, canStar: false, canPrint: true, isOwner: false, level: "owner", shareId: null, permission: null, owner: { id: 0, email: "organization", firstName: "Organization" }, vault: "organization", organizationId: activeVault.organization.id, owningTeamId: activeVault.teamId } : null));
          setSavedSnapshot(
            loadPlayIntoEditor(data.play.playData)?.editor ?? editor,
          );
          setShowSaveDialog(false);
        }
      }
    } catch {
      setSaveError("Network error");
    } finally {
      setSaveSubmitting(false);
    }
  };

  const handleLoadPlay = (play: ApiPlay) => {
    if (isDirty) {
      setDirtyWarningAction({ type: "load", playId: play.id });
      return;
    }
    performLoadPlay(play);
  };

  const performLoadPlay = async (play: ApiPlay) => {
    let playData = play.playData;
    if (!playData) {
      try {
        const response = await fetch(`/api/plays/${play.id}`, {
          credentials: "same-origin",
        });
        const data = await response.json();
        if (!response.ok || !data.ok) return;
        playData = data.play?.playData;
      } catch {
        return;
      }
    }
    const loaded = loadPlayIntoEditor(playData);
    if (!loaded) return;
    const snapshotConfig = playerConfigFromPlayData(playData) ?? playerConfig;
    const displayEditor = applyPlayerConfig(loaded.editor, snapshotConfig);
    setEditor(displayEditor);
    setActivePlayId(play.id);
    setActivePlayName(play.name);
    setActivePlayAccess(play.access ?? null);
    setActivePlayLock(null);
    setActivePlayLockError(null);
    setSavedSnapshot(displayEditor);
    setSelectedDefenseId(
      loaded.metadata.defaultDefenseId
        ? defenseForContext(loaded.metadata.defaultDefenseId, loaded.editor.context)
        : defaultDefenseForContext(loaded.editor.context),
    );
    setActiveView("editor");
  };

  const handleDirtyWarningConfirm = () => {
    if (!dirtyWarningAction) return;
    if (dirtyWarningAction.type === "logout") {
      performLogout();
    } else if (dirtyWarningAction.type === "load") {
      const play = myPlays.find((p) => p.id === dirtyWarningAction.playId);
      if (play) performLoadPlay(play);
    }
    setDirtyWarningAction(null);
  };

  const handleDirtyWarningCancel = () => {
    setDirtyWarningAction(null);
  };

  const performLogout = async () => {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    });
    setUser(null);
  };

  const handleLogoutClick = () => {
    if (isDirty) {
      setDirtyWarningAction({ type: "logout" });
      return;
    }
    performLogout();
  };

  // My Plays library data
  const [myPlays, setMyPlays] = useState<ApiPlay[]>([]);
  const [playsLoading, setPlaysLoading] = useState(false);
  const [playsError, setPlaysError] = useState<string | null>(null);
  const [showStarredOnly, setShowStarredOnly] = useState(false);
  const [playImportDraft, setPlayImportDraft] = useState<PlayImportDraft | null>(null);

  const visiblePlays = useMemo(
    () => myPlays.filter((play) => !showStarredOnly || play.isStarred),
    [myPlays, showStarredOnly],
  );

  useEffect(() => {
    if (activeView !== "plays" || !user) return;
    let cancelled = false;
    setPlaysLoading(true);
    setPlaysError(null);
    fetch(activeVault.kind === "organization"
      ? `/api/plays?organizationId=${activeVault.organization.id}${activeVault.teamId ? `&teamId=${activeVault.teamId}` : ""}${activeVault.archive ? "&archive=true" : ""}`
      : "/api/plays", { credentials: "same-origin" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (!data.ok) {
          setPlaysError(data.error ?? "Failed to load plays");
          setMyPlays([]);
        } else {
          setMyPlays(data.plays ?? []);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setPlaysError("Network error");
      })
      .finally(() => {
        if (cancelled) return;
        setPlaysLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeView, user, showSaveDialog, activeVault]);

  const handleDeletePlay = async (playId: number) => {
    const response = await fetch(`/api/plays/${playId}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (response.ok) {
      setMyPlays((current) => current.filter((p) => p.id !== playId));
      if (activePlayId === playId) {
        setActivePlayId(null);
        setActivePlayName(null);
        setActivePlayAccess(null);
        setActivePlayLock(null);
        setActivePlayLockError(null);
        setSavedSnapshot(null);
      }
    }
  };

  const handleDuplicatePlay = async (play: ApiPlay) => {
    const response = await fetch(`/api/plays/${play.id}/duplicate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ name: `${play.name} Copy` }),
    });
    if (response.ok) {
      const data = await response.json();
      setMyPlays((current) => [data.play, ...current]);
    }
  };

  const submitPlayImport = async (
    envelope: unknown,
    resolutions: Record<string, ImportResolution>,
  ) => {
    const response = await fetch("/api/plays/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ envelope, resolutions }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data.error ?? "Import failed");
    }
    setMyPlays((current) => [data.play, ...current.filter((play) => play.id !== data.play.id)]);
    setPlaysError(null);
  };

  const handleImportPlayFile = async (file: File) => {
    try {
      const envelope = await readJsonFile(file);
      const response = await fetch("/api/plays/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ envelope }),
      });
      const preview = (await response.json()) as ImportPreview;
      if (!response.ok || !preview.ok) {
        setPlaysError(preview.error ?? "Import preview failed");
        return;
      }
      const conflicts = preview.conflicts ?? [];
      if (conflicts.length === 0) {
        await submitPlayImport(envelope, {});
        return;
      }
      setPlayImportDraft({
        envelope,
        conflicts,
        resolutions: {},
        submitting: false,
        error: null,
      });
    } catch (err) {
      setPlaysError(err instanceof Error ? err.message : "Import failed");
    }
  };

  const handleConfirmPlayImport = async () => {
    if (!playImportDraft) return;
    setPlayImportDraft((current) => current ? { ...current, submitting: true, error: null } : current);
    try {
      await submitPlayImport(playImportDraft.envelope, playImportDraft.resolutions);
      setPlayImportDraft(null);
    } catch (err) {
      setPlayImportDraft((current) =>
        current
          ? {
              ...current,
              submitting: false,
              error: err instanceof Error ? err.message : "Import failed",
            }
          : current,
      );
    }
  };

  const handleExportPlay = async (play: ApiPlay) => {
    try {
      const response = await fetch(`/api/plays/${play.id}/export`, { credentials: "same-origin" });
      const envelope = await response.json();
      if (!response.ok) {
        setPlaysError(envelope.error ?? "Export failed");
        return;
      }
      downloadJsonFile(envelope, play.name || "play", "ffplay.json");
      setPlaysError(null);
    } catch {
      setPlaysError("Export failed");
    }
  };

  const handleLeavePlay = async (play: ApiPlay) => {
    const response = await fetch(`/api/plays/${play.id}/leave`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (!response.ok) {
      setPlaysError("Leave share failed");
      return;
    }
    setMyPlays((current) => current.filter((item) => item.id !== play.id));
    if (activePlayId === play.id) {
      setActivePlayId(null);
      setActivePlayName(null);
      setActivePlayAccess(null);
      setActivePlayLock(null);
      setActivePlayLockError(null);
      setSavedSnapshot(null);
    }
  };

  const handleRenamePlay = async (playId: number, name: string, description: string) => {
    const play = myPlays.find((item) => item.id === playId);
    let lockToken: string | undefined;
    if (play?.access?.canEdit && !play.access.isOwner) {
      try {
        const lock = await acquireEditLock("play", playId);
        lockToken = lock.token;
      } catch {
        setPlaysError("This shared play is locked by another editor.");
        return;
      }
    }
    const response = await fetch(`/api/plays/${playId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ name, description, lockToken }),
    });
    if (response.ok) {
      const data = await response.json();
      setMyPlays((current) =>
        current.map((p) => (p.id === playId ? data.play : p)),
      );
      if (activePlayId === playId) {
        setActivePlayName(data.play.name);
        setActivePlayAccess(data.play.access ?? activePlayAccess);
      }
    }
    if (lockToken) void releaseEditLock("play", playId, lockToken);
  };

  const handleStarPlay = async (play: ApiPlay) => {
    if (play.access && !play.access.canStar) return;
    const nextStarred = !play.isStarred;
    setMyPlays((current) =>
      current.map((existing) =>
        existing.id === play.id ? { ...existing, isStarred: nextStarred } : existing,
      ),
    );

    try {
      const response = await fetch(`/api/plays/${play.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ isStarred: nextStarred }),
      });
      if (!response.ok) {
        setMyPlays((current) =>
          current.map((existing) =>
            existing.id === play.id ? { ...existing, isStarred: play.isStarred } : existing,
          ),
        );
        return;
      }

      const data = await response.json();
      const persistedStarred =
        typeof data?.play?.isStarred === "boolean" ? data.play.isStarred : undefined;

      if (persistedStarred !== undefined) {
        setMyPlays((current) =>
          current.map((existing) =>
            existing.id === play.id
              ? { ...existing, ...data.play, isStarred: persistedStarred }
              : existing,
          ),
        );
        return;
      }

      const listResponse = await fetch("/api/plays", { credentials: "same-origin" });
      if (!listResponse.ok) {
        setMyPlays((current) =>
          current.map((existing) =>
            existing.id === play.id ? { ...existing, isStarred: nextStarred } : existing,
          ),
        );
        return;
      }

      const listData = await listResponse.json();
      const refreshed = (listData?.plays ?? []).find(
        (candidate: { id: number; isStarred?: boolean }) => candidate.id === play.id,
      );
      if (refreshed) {
        setMyPlays((current) =>
          current.map((existing) =>
            existing.id === play.id
              ? {
                  ...existing,
                  ...refreshed,
                  isStarred:
                    typeof refreshed.isStarred === "boolean" ? refreshed.isStarred : nextStarred,
                }
              : existing,
          ),
        );
        return;
      }

      setMyPlays((current) =>
        current.map((existing) =>
          existing.id === play.id ? { ...existing, isStarred: nextStarred } : existing,
        ),
      );
    } catch {
      setMyPlays((current) =>
        current.map((existing) =>
          existing.id === play.id ? { ...existing, isStarred: play.isStarred } : existing,
        ),
      );
    }
  };

  const handleForceUnlockActivePlay = async () => {
    if (!activePlayId || !activePlayAccess?.canDelete) return;
    try {
      await forceReleaseEditLock("play", activePlayId);
      setActivePlayLockError(null);
      setActivePlayLock(null);
      const lock = await acquireEditLock("play", activePlayId);
      setActivePlayLock(lock);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Force unlock failed");
    }
  };


  const renderSimulationTimeline = ({
    id,
    className = "",
    ariaLabel = "Play timeline",
    showTicks = true,
  }: {
    id: string;
    className?: string;
    ariaLabel?: string;
    showTicks?: boolean;
  }) => {
    if (!playback) return null;
    const minYards = playback.frames[0]?.yards ?? 0;
    const maxYards =
      playback.frames[playback.frames.length - 1]?.yards ??
      SIMULATION_MAX_YARDS;

    return (
      <div className={`simulation-timeline${className ? ` ${className}` : ""}`}>
        <div className="timeline-heading">
          <label htmlFor={id}>Play timeline</label>
          <output htmlFor={id}>{formatYards(playback.yards)} yd</output>
        </div >
        <input
          id={id}
          className="timeline-slider"
          type="range"
          min={minYards}
          max={maxYards}
          step="0.1"
          value={playback.yards}
          onChange={(event) =>
            setSimulationPosition(Number(event.currentTarget.value))
          }
          aria-label={ariaLabel}
          aria-valuetext={simulationPositionLabel(playback.yards)}
        />
        {showTicks && (
          <div className="timeline-ticks" aria-hidden="true">
            {playbackStepFrames.map((frame) => (
              <span key={frame.yards} className="timeline-tick" />
            ))}
          </div >
        )}
      </div >
    );
  };

  const renderRouteEditActions = ({
    className = "",
    compact = false,
  }: {
    className?: string;
    compact?: boolean;
  } = {}) => {
    if (playback) return null;
    const canEditMain = !editor.draft || editor.draft.mode === "main";
    const selectedAudible = editor.draft?.original?.audible;
    const selectedSecondary = editor.draft?.original?.secondary;
    const selectedDelayedStart = editor.draft?.mode === "main" && editor.draft.delayedStart === true;
    const canSetDelayedStart = editor.draft?.mode === "main";
    const routeActionDisabled = editorReadOnly;

    return (
      <div className={`tool-grid route-edit-actions${className ? ` ${className}` : ""}`}>
        <button
          className="button button-tool"
          onClick={acceptRoute}
          disabled={routeActionDisabled || !editor.draft}
          aria-label="Accept route"
        >
          {compact ? "Accept" : "Accept route"}
        </button>
        <button
          className="button button-tool"
          onClick={undoPoint}
          disabled={routeActionDisabled || !editor.draft || editor.draft.segments.length === 0}
          aria-label="Undo point"
        >
          {compact ? "Undo" : "Undo point"}
        </button>
        <button
          className="button button-tool"
          onClick={cancelRoute}
          disabled={routeActionDisabled || !editor.draft}
          aria-label="Cancel route"
        >
          Cancel
        </button>
        <button
          className="button button-tool"
          onClick={toggleCurve}
          disabled={routeActionDisabled || !editor.draft || editor.draft.selectedSegment === null}
          aria-label="Curve Route"
        >
          {compact ? "Curve" : "Curve Route"}
        </button>
        <button
          className="button button-tool"
          onClick={toggleDelayedStart}
          disabled={routeActionDisabled || !canSetDelayedStart}
          aria-label={selectedDelayedStart ? "Remove Delayed Start" : "Add Delayed Start"}
        >
          {compact ? "Delay" : selectedDelayedStart ? "Remove Delayed Start" : "Add Delayed Start"}
        </button>
        <button
          className="button button-tool"
          onClick={addAudible}
          disabled={routeActionDisabled || !editor.draft || editor.draft.segments.length === 0 || !canEditMain}
          aria-label="Add Audible"
        >
          {compact ? "Audible" : "Add Audible"}
        </button>
        <button
          className="button button-tool"
          onClick={editAudible}
          disabled={routeActionDisabled || !editor.draft || !selectedAudible || !canEditMain}
          aria-label="Edit Audible"
        >
          {compact ? "Edit Aud" : "Edit Audible"}
        </button>
        <button
          className="button button-tool danger"
          onClick={clearAudible}
          disabled={routeActionDisabled || !editor.draft || !selectedAudible}
          aria-label="Clear Audible"
        >
          {compact ? "Clear Aud" : "Clear Audible"}
        </button>
        <button
          className="button button-tool"
          onClick={addSecondary}
          disabled={routeActionDisabled || !editor.draft || editor.draft.segments.length === 0 || !canEditMain}
          aria-label="Add Secondary"
        >
          {compact ? "Secondary" : "Add Secondary"}
        </button>
        <button
          className="button button-tool"
          onClick={editSecondary}
          disabled={routeActionDisabled || !editor.draft || !selectedSecondary || !canEditMain}
          aria-label="Edit Secondary"
        >
          {compact ? "Edit Sec" : "Edit Secondary"}
        </button>
        <button
          className="button button-tool danger"
          onClick={clearSecondary}
          disabled={routeActionDisabled || !editor.draft || !selectedSecondary}
          aria-label="Clear Secondary"
        >
          {compact ? "Clear Sec" : "Clear Secondary"}
        </button>
        <button
          className="button button-tool danger"
          onClick={clearRoute}
          disabled={routeActionDisabled || !editor.draft}
          aria-label="Clear route"
        >
          {compact ? "Clear" : "Clear route"}
        </button>
      </div>
    );
  };

  const routeStatusLabel = editor.draft
    ? editor.draft.mode === "audible-anchor"
      ? `Choose ${editor.draft.playerId} audible start`
      : editor.draft.mode === "audible"
        ? `Editing ${editor.draft.playerId} audible`
        : editor.draft.mode === "secondary"
          ? `Editing ${editor.draft.playerId} secondary`
        : `Editing ${editor.draft.playerId} route`
    : activePlayName
      ? `${activePlayName} loaded`
      : "No active route";

  return (
    <>
      <NavSidebar
        user={user ?? null}
        loading={authLoading}
        isExpanded={isNavExpanded}
        isMobileOpen={isMobileMenuOpen}
        activeView={activeView}
        onToggleExpanded={() => setIsNavExpanded((v) => !v)}
        onToggleMobile={() => setIsMobileMenuOpen((v) => !v)}
        onOpenEditor={() => {
          setActiveView("editor");
          setIsMobileMenuOpen(false);
        }}
        onOpenPlays={() => {
          setActiveView("plays");
          setIsMobileMenuOpen(false);
        }}
        onOpenPlaybooks={() => {
          setActiveView("playbooks");
          setIsMobileMenuOpen(false);
        }}
        onOpenConfiguration={() => {
          setActiveView("configuration");
          setIsMobileMenuOpen(false);
        }}
        onOpenOrganizations={() => { setActiveView("organizations"); setIsMobileMenuOpen(false); }}
        onOpenAdmin={() => {
          setActiveView("admin");
          setIsMobileMenuOpen(false);
        }}
        onLogout={handleLogoutClick}
        onUserChange={setUser}
      />

      <div className={`app-shell ${isNavExpanded ? "app-shell--expanded" : ""}`}>
        {user && <VaultSwitcher vault={activeVault} organizations={organizations} onChange={setActiveVault} />}
        {activeView === "admin" ? (
          <AdminPanel />
        ) : activeView === "configuration" ? (
          <ConfigurationScreen
            user={user ?? null}
            initialConfig={{
              players: playerConfig,
              extras: playerConfigExtras,
            }}
            onConfigChange={(config) => {
              setPlayerConfig(config.players);
              setPlayerConfigExtras(config.extras);
            }}
          />
        ) : activeView === "organizations" ? (
          <OrganizationsScreen onSelectVault={(vault) => { setActiveVault(vault); setActiveView("plays"); }} />
        ) : activeView === "playbooks" ? (
          <PlaybooksScreen
            user={user ?? null}
            initialPlaybookId={pendingSharedPlaybookId}
            onInitialPlaybookLoaded={() => setPendingSharedPlaybookId(null)}
            vault={activeVault}
          />
        ) : activeView === "plays" ? (
          <MyPlaysScreen
            user={user ?? null}
            plays={visiblePlays}
            loading={playsLoading}
            error={playsError}
            showStarredOnly={showStarredOnly}
            activePlayId={activePlayId}
            onBackToEditor={() => setActiveView("editor")}
            onToggleShowStarredOnly={setShowStarredOnly}
            onLoad={handleLoadPlay}
            onDelete={handleDeletePlay}
            onDuplicate={handleDuplicatePlay}
            onExport={handleExportPlay}
            onLeave={handleLeavePlay}
            onImportFile={activeVault.kind === "personal" ? handleImportPlayFile : undefined}
            onRename={handleRenamePlay}
            onStarPlay={handleStarPlay}
          />
        ) : (
          <div className="workspace">
        <div className="control-column">
          <div className="sidebar">
            <div className="panel-section save-panel">
              <div className="tool-grid">
                <button
                  className="button button-primary"
                  onClick={handleSaveClick}
                  disabled={!canUseSaveActions || !canCreateInActiveVault || editorReadOnly || (activePlayIsInOtherVault && !canCopyPersonalPlayToActiveTeam)}
                  title={canSave ? undefined : "Accept or cancel the current route before saving."}
                >
                  {canCopyPersonalPlayToActiveTeam ? "Save copy to active team" : "Save"}
                </button>
                <button
                  className="button button-secondary"
                  onClick={handleSaveAsClick}
                  disabled={!canSaveAs}
                  title={canSaveAs ? undefined : "Accept or cancel the current route before saving."}
                >
                  Save As
                </button>
                <div className="clear-menu" ref={clearMenuRef}>
                  <button
                    ref={clearMenuButtonRef}
                    className="button button-secondary button-danger"
                    onClick={() => setClearMenuOpen((open) => !open)}
                    disabled={!!playback || editorReadOnly}
                    aria-expanded={clearMenuOpen}
                    aria-haspopup="menu"
                    title={
                      playback
                        ? "Clear all is disabled during playback."
                        : "Clear routes or reset the entire play."
                    }
                  >
                    Clear all
                  </button>
                  {clearMenuOpen && (
                    <div
                      className="clear-menu__popover"
                      role="menu"
                      aria-label="Clear options"
                    >
                      <button
                        className="clear-menu__item"
                        role="menuitem"
                        onClick={clearAllRoutes}
                      >
                        Clear Routes
                      </button>
                      <button
                        className="clear-menu__item clear-menu__item--danger"
                        role="menuitem"
                        onClick={handleResetEverythingClick}
                      >
                        Reset Everything
                      </button>
                    </div>
                  )}
                </div>
              </div >
              {activePlayName && (
                <p className="active-play-name">
                  {editorReadOnly ? "Viewing" : "Editing"}: {activePlayName}{" "}
                  <SharedBadge access={activePlayAccess ?? undefined} />
                </p>
              )}
              {activePlayAccess && (
                <p className="save-blocked-hint">
                  {accessLabel(activePlayAccess)}
                  {!activePlayAccess.isOwner && activePlayAccess.vault !== "organization" ? ` from ${activePlayAccess.owner.firstName}` : ""}
                </p>
              )}
              {editorReadOnly && (
                <p className="save-blocked-hint" role="alert">
                  {activePlayLockError ?? (activePlayAccess?.vault === "organization" ? "This organization play is read-only." : "This shared play is read-only. Duplicate or Save As to make your own copy.")}
                  {activePlayAccess?.canDelete && activePlayLockError && (
                    <button type="button" className="button button-secondary" onClick={handleForceUnlockActivePlay}>
                      Force unlock
                    </button>
                  )}
                </p>
              )}
              {!canSave && (
                <p className="save-blocked-hint" role="alert">
                  {editorReadOnly ? "Save is disabled for this shared play." : "Accept or cancel the current route before saving."}
                </p>
              )}
            </div >
            <div className="panel-section setup-panel">
              <div className="section-heading">
                <h2>Field setup</h2>
              </div >
              <div className="defense-selection-cascading">
                <div className="selection-tier" aria-label="Field type">
                  <button
                    className={`button button-sm ${editor.context.field === "normal" ? "active" : ""}`}
                    aria-pressed={editor.context.field === "normal"}
                    disabled={!!playback}
                    onClick={() => setFieldKind("normal")}
                  >
                    Normal
                  </button>
                  <button
                    className={`button button-sm ${editor.context.field === "pat" ? "active" : ""}`}
                    aria-pressed={editor.context.field === "pat"}
                    disabled={!!playback}
                    onClick={() => setFieldKind("pat")}
                  >
                    PAT
                  </button>
                </div >
                {editor.context.field === "pat" && (
                  <div className="selection-tier" aria-label="PAT points">
                    <button
                      className={`button button-sm ${editor.context.patPoints !== 2 ? "active" : ""}`}
                      aria-pressed={editor.context.patPoints !== 2}
                      disabled={!!playback}
                      onClick={() => setPatPoints(1)}
                    >
                      1PT
                    </button>
                    <button
                      className={`button button-sm ${editor.context.patPoints === 2 ? "active" : ""}`}
                      aria-pressed={editor.context.patPoints === 2}
                      disabled={!!playback}
                      onClick={() => setPatPoints(2)}
                    >
                      2PT
                    </button>
                  </div >
                )}
              </div >
            </div >
            <div className={`panel-section route-panel ${playback ? "route-panel--collapsed" : ""}`}>
              <div className="section-heading">
                <h2>Draw a route</h2>
              </div >
              {!playback && (
                <>
                  <div className="route-status">
                    <span
                      className="status-dot"
                      style={{
                        background: editor.draft
                          ? "#e83d43"
                          : activePlayName
                            ? "#5c9f31"
                            : "#7b867f",
                      }}
                    />
                    {routeStatusLabel}
                  </div >
                  <div className="offense-setup">
                    <div className="setup-row">
                      <label htmlFor="snap-recipient">Snap to</label>
                      <select
                        id="snap-recipient"
                        value={editor.setup.snapRecipient}
                        onChange={(event) =>
                          setSnapRecipient(event.currentTarget.value as SnapRecipientId)
                        }
                      >
                        {SNAP_RECIPIENT_IDS.map((playerId) => (
                          <option key={playerId} value={playerId}>
                            {editor.players[playerId].label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="setup-row">
                      <label htmlFor="pitch-target">Pitch to</label>
                      <select
                        id="pitch-target"
                        value={editor.setup.immediatePitchTarget ?? ""}
                        onChange={(event) =>
                          setImmediatePitchTarget(
                            event.currentTarget.value
                              ? (event.currentTarget.value as SnapRecipientId)
                              : null,
                          )
                        }
                      >
                        <option value="">None</option>
                        {SNAP_RECIPIENT_IDS.filter(
                          (playerId) => playerId !== editor.setup.snapRecipient,
                        ).map((playerId) => (
                          <option key={playerId} value={playerId}>
                            {editor.players[playerId].label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="alternate-qb-row" aria-label="Alternate QB toggles">
                      {ALTERNATE_QB_IDS.map((playerId) => (
                        <label key={playerId} className="toggle-chip">
                          <input
                            type="checkbox"
                            checked={editor.setup.alternateQbs.includes(playerId)}
                            onChange={() => toggleAlternateQb(playerId)}
                          />
                          <span>{editor.players[playerId].label} alt QB</span>
                        </label>
                      ))}
                    </div>
                    <div className="motion-controls">
                      <button
                        className={`button button-tool ${motionTargetPlayer ? "active" : ""}`}
                        onClick={() => {
                          if (!selectedMotionPlayer) return;
                          setMotionTargetPlayer((current) =>
                            current === selectedMotionPlayer ? null : selectedMotionPlayer,
                          );
                        }}
                        disabled={!selectedMotionPlayer}
                      >
                        Set Motion
                      </button>
                      <button
                        className="button button-tool"
                        onClick={clearMotionForSelectedPlayer}
                        disabled={
                          !selectedMotionPlayer ||
                          !editor.setup.motions[selectedMotionPlayer]
                        }
                      >
                        Clear Motion
                      </button>
                    </div>
                  </div>
                  {!isEditorStacked && renderRouteEditActions()}
                  <p className="helper-text">
                    {editor.draft?.mode === "secondary"
                      ? "Secondary routes start at the end of the main route and hold for 5 yards before continuing."
                      : "Switching receivers auto-saves the route you were editing."}
                  </p>
                </>
              )}
            </div >

            <div className="panel-section defense-panel">
              <div className="section-heading">
                <h2>Defense</h2>
              </div >
              <div className="defense-selection-cascading">
                <div className="selection-tier defense-options-tier">
                  {defenseButtonIds.map((defenseId) => (
                    <button
                      key={defenseId}
                      className={`button button-sm ${displayCoreDefenseId === defenseId ? "active" : ""}`}
                      aria-pressed={displayCoreDefenseId === defenseId}
                      onClick={() => restartSimulationWith(defenseId)}
                    >
                      {defenseButtonLabels[defenseId]}
                    </button>
                  ))}
                </div >
                <div className="selection-tier" aria-label="Defense variant">
                  {defenseVariantIds.map((defenseId) => (
                    <button
                      key={defenseId}
                      className={`button button-sm ${displayDefenseId === defenseId ? "active" : ""}`}
                      aria-pressed={displayDefenseId === defenseId}
                      disabled={defenseVariantIds.length === 1}
                      onClick={() => restartSimulationWith(defenseId)}
                    >
                      {defenseVariantLabels[defenseId]}
                    </button>
                  ))}
                </div >
                <div className="selection-tier">
                  {(
                    [
                      "single-blitzer",
                      "blitz-main-qb",
                      "blitz-original-qb",
                    ] as TwoPlusQbStrategy[]
                  ).map((strategy) => (
                    <button
                      key={strategy}
                      className={`button button-sm ${
                        editor.setup.twoPlusQbStrategy === strategy ? "active" : ""
                      }`}
                      aria-pressed={editor.setup.twoPlusQbStrategy === strategy}
                      disabled={!twoPlusQbEnabled}
                      onClick={() => setTwoPlusQbStrategy(strategy)}
                      title={
                        twoPlusQbEnabled
                          ? undefined
                          : "Choose a receiver snap, immediate pitch, or alternate QB to enable 2+ QB strategy."
                      }
                    >
                      {twoPlusQbStrategyLabels[strategy]}
                    </button>
                  ))}
                </div >
              </div >
              <p className="simulation-copy">
                {defenseDescriptions[displayDefenseId]}
              </p>
              {playback && currentFrame ? (
                <>
                  <div
                    className="simulation-progress"
                    aria-label={`Simulation position ${formatYards(currentFrame.yards)} of ${formatYards(playbackEndYards)} yards`}
                  >
                    {playbackStepFrames.map((frame, index) => (
                      <button
                        key={frame.yards}
                        className={`progress-step${
                          index === currentStepIndex ? " active" : ""
                        }${frame.yards < playback.yards ? " complete" : ""}`}
                        onClick={() => setSimulationPosition(frame.yards)}
                        aria-label={simulationProgressLabel(frame.yards)}
                      />
                    ))}
                  </div >
                  {renderSimulationTimeline({ id: "simulation-timeline" })}
                  <div className="audible-sim-controls">
                    <button
                      className={`button button-tool ${audiblePickerOpen ? "active" : ""}`}
                      onClick={() => setAudiblePickerOpen((open) => !open)}
                      disabled={audibleEligiblePlayers.length === 0}
                      aria-expanded={audiblePickerOpen}
                    >
                      Audible
                    </button>
                    {audiblePickerOpen && (
                      <div className="audible-player-picker" aria-label="Audible simulation players">
                        {audibleEligiblePlayers.map((playerId) => (
                          <button
                            key={playerId}
                            className={`button button-sm ${
                              audibleSimulationPlayers.includes(playerId)
                                ? "active"
                                : ""
                            }`}
                            aria-pressed={audibleSimulationPlayers.includes(playerId)}
                            onClick={() => toggleAudibleSimulationPlayer(playerId)}
                          >
                            {editor.players[playerId].label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="simulation-controls">
                    <button
                      className="button button-tool"
                      onClick={goToPreviousStep}
                      disabled={playback.yards <= playbackStartYards}
                    >
                      Previous
                    </button>
                    <button
                      className="button button-primary"
                      onClick={togglePlayback}
                      disabled={playback.yards >= playbackEndYards}
                    >
                      {playback.isPlaying ? "Pause" : "Resume"}
                    </button>
                    <button
                      className="button button-tool"
                      onClick={goToNextStep}
                      disabled={playback.yards >= playbackEndYards}
                    >
                      Next
                    </button>
                  </div >
                  <div className="simulation-secondary-controls">
                    <button
                      className="button button-tool"
                      onClick={copySimulationDebugInfo}
                    >
                      Copy debugging info
                    </button>
                    {playback.yards === playbackEndYards ? (
                      <button
                        className="button button-primary"
                        onClick={replaySimulation}
                      >
                        Replay
                      </button>
                    ) : (
                      <button
                        className="button button-quiet"
                        onClick={exitPlayback}
                      >
                        Exit simulation
                      </button>
                    )}
                  </div >
                  <p className="simulation-debug-status" aria-live="polite">
                    {debugCopyStatus === "copied"
                      ? "Debugging info copied."
                      : debugCopyStatus === "failed"
                        ? "Could not copy automatically. Select the debugging info below."
                        : ""}
                  </p>
                  {debugCopyText && (
                    <textarea
                      className="simulation-debug-payload"
                      aria-label="Simulation debugging info"
                      readOnly
                      value={debugCopyText}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                  )}
                </>
              ) : (
                <>
                  <label className="toggle-row">
                    <span>Show defense overlay</span>
                    <input
                      type="checkbox"
                      checked={defenseOverlayEnabled}
                      onChange={(event) =>
                        setDefenseOverlayEnabled(event.currentTarget.checked)
                      }
                    />
                  </label>
                  <div className="action-row">
                    <button
                      className="button button-primary simulate-button"
                      onClick={startSimulation}
                    >
                      Simulate play
                    </button>
                  </div >
                </>
              )}
            </div >
          </div >
        </div >

        <div
          className={`field-column ${displayFrame ? "simulation-active" : ""}`}
        >
          <div className="field-meta">
            {playback ? (
              <span>{simulationPositionLabel(playback.yards)}</span>
            ) : defenseOverlayEnabled ? (
              <span>{defenseLabels[selectedDefenseId]} shell</span>
            ) : null}
          </div >

          <div className="field-frame">
            <svg
              ref={svgRef}
              className="play-field"
              viewBox="0 0 1000 1000"
              onPointerDown={handleFieldClick}
              role="img"
              aria-label="Football field"
            >
              <image
                href={fieldLayout.imageHref}
                x="0"
                y="0"
                width="1000"
                height="1000"
                preserveAspectRatio="none"
              />
              <defs>
                <marker
                  id="pitch-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" className="pitch-arrowhead" />
                </marker>
              </defs>
              {!playback && gridPoints.map((point, index) => (
                <circle
                  key={index}
                  className="grid-dot"
                  cx={point.x}
                  cy={point.y}
                  r="3"
                />
              ))}
              <g className="motion-lines">
                {MOTION_PLAYER_IDS.map((playerId) => {
                  const end = editor.setup.motions[playerId];
                  if (!end) return null;
                  const player = editor.players[playerId];
                  return (
                    <g key={playerId}>
                      <path
                        d={motionPath(player.position, end)}
                        stroke={player.color}
                      />
                      <circle
                        className="motion-end-dot"
                        cx={end.x}
                        cy={end.y}
                        r="8"
                        fill={player.color}
                      />
                    </g>
                  );
                })}
              </g>
              {!playback && (
                <g className="ball-lines">
                  <line
                    className="snap-line"
                    x1={editor.players.C.position.x}
                    y1={editor.players.C.position.y}
                    x2={snapLineEnd(editor).x}
                    y2={snapLineEnd(editor).y}
                  />
                  {pitchLineEnd(editor) && (
                    <line
                      className="pitch-line"
                      x1={pitchLineStart(editor).x}
                      y1={pitchLineStart(editor).y}
                      x2={pitchLineEnd(editor)!.x}
                      y2={pitchLineEnd(editor)!.y}
                      markerEnd="url(#pitch-arrow)"
                    />
                  )}
                </g>
              )}
              {playbackBallPosition && (
                <g className="ball-lines">
                  <circle
                    className="football-dot"
                    aria-label="Football"
                    cx={playbackBallPosition.x}
                    cy={playbackBallPosition.y}
                    r="7"
                  />
                </g>
              )}
              {displayFrame && (
                <g className="coverage-zones">
                  {displayFrame.zones.map((zone) =>
                    zone.points ? (
                      <polygon
                        key={zone.id}
                        className={zone.kind === "deep" ? "deep" : undefined}
                        points={zonePolygonPoints(zone.points)}
                      />
                    ) : (
                      <rect
                        key={zone.id}
                        className={zone.kind === "deep" ? "deep" : undefined}
                        x={zone.x}
                        y={zone.y}
                        width={zone.width}
                        height={zone.height}
                      />
                    ),
                  )}
                </g>
              )}
              {displayFrame &&
                displayDefenseId !== "man-normal" &&
                Math.abs(displayFrame.yards) < TIMELINE_EPSILON && (
                  <g className="zone-assignment-markers">
                    {displayFrame.zones.map((zone) => {
                      const defender = displayFrame.defenders[zone.id];
                      const target = zoneCenter(zone);
                      if (
                        !defender ||
                        !Number.isFinite(defender.position.x) ||
                        !Number.isFinite(defender.position.y) ||
                        !Number.isFinite(target.x) ||
                        !Number.isFinite(target.y)
                      ) {
                        return null;
                      }
                      return (
                        <line
                          key={zone.id}
                          x1={defender.position.x}
                          y1={defender.position.y}
                          x2={target.x}
                          y2={target.y}
                        />
                      );
                    })}
                  </g>
                )}
              {displayFrame && (displayDefenseId === "man-normal" || displayDefenseId === "man-pat") && (
                <g className="man-assignment-markers">
                  {(["LC", "LS", "RS", "RC"] as const).map((defenderId) => {
                    const defender = displayFrame.defenders[defenderId];
                    const targetId = defender.assignment[0];
                    if (!targetId || targetId === "Q") return null;
                    const target = displayFrame.offense[targetId];
                    if (
                      !target ||
                      !Number.isFinite(defender.position.x) ||
                      !Number.isFinite(defender.position.y) ||
                      !Number.isFinite(target.x) ||
                      !Number.isFinite(target.y)
                    ) {
                      return null;
                    }
                    return (
                      <line
                        key={defenderId}
                        x1={defender.position.x}
                        y1={defender.position.y}
                        x2={target.x}
                        y2={target.y}
                      />
                    );
                  })}
                </g>
              )}
              {PLAYER_IDS.map((playerId) => {
                const basePlayer = editor.players[playerId];
                const position = playback
                  ? displayFrame?.offense[playerId] ?? basePlayer.position
                  : basePlayer.position;
                const acceptedRoute = editor.routes[playerId];
                const isDrafting = editor.draft?.playerId === playerId;
                const isAudibleDraft =
                  isDrafting && editor.draft?.mode === "audible";
                const isSecondaryDraft =
                  isDrafting && editor.draft?.mode === "secondary";
                const audibleSegments = isAudibleDraft
                  ? editor.draft!.segments
                  : acceptedRoute?.audible?.segments;
                const secondarySegments = isSecondaryDraft
                  ? editor.draft!.segments
                  : acceptedRoute?.secondary?.segments;
                const acceptedArrowhead = acceptedRoute
                  ? getRouteArrowheadPoints(
                      acceptedRoute.segments,
                      ROUTE_STROKE_WIDTH,
                    )
                  : null;
                const draftMainArrowhead =
                  (isAudibleDraft || isSecondaryDraft) && editor.draft!.mainSegments
                    ? getRouteArrowheadPoints(
                        editor.draft!.mainSegments,
                        ROUTE_STROKE_WIDTH,
                      )
                    : null;
                const secondaryArrowhead =
                  secondarySegments && secondarySegments.length > 0
                    ? getRouteArrowheadPoints(secondarySegments, ROUTE_STROKE_WIDTH)
                    : null;
                const audibleArrowhead =
                  audibleSegments && audibleSegments.length > 0
                    ? getRouteArrowheadPoints(
                        audibleSegments,
                        AUDIBLE_ROUTE_STROKE_WIDTH,
                      )
                    : null;
                const audibleAnchorPoint =
                  isAudibleDraft
                    ? editor.draft!.audibleAnchor?.anchorPoint
                    : acceptedRoute?.audible?.anchorPoint;
                const showAudibleAnchorDot = Boolean(
                  audibleAnchorPoint &&
                    (isAudibleDraft
                      ? editor.draft!.audibleAnchor
                      : (acceptedRoute?.audible?.segments?.length ?? 0) > 0),
                );
                const isDelayedStart =
                  isDrafting && editor.draft?.mode === "main"
                    ? editor.draft.delayedStart
                    : acceptedRoute?.delayedStart;
                const playerFill = isDelayedStart ? "#ffffff" : basePlayer.fill;
                return (
                  <g key={playerId}>
                    {acceptedRoute && (
                      <>
                        <path
                          d={routeToPath(acceptedRoute.segments)}
                          className={`route-segment ${isDrafting ? "draft-route" : ""}`}
                          stroke={basePlayer.color}
                          fill="none"
                          onClick={(event) => {
                            if (isDrafting) {
                              selectSegment(
                                event as unknown as ReactPointerEvent<SVGPathElement>,
                                acceptedRoute.segments.length - 1,
                              );
                            }
                          }}
                        />
                        {acceptedArrowhead && (
                          <polygon
                            className="route-arrowhead"
                            points={pointsToSvgPolygon(acceptedArrowhead)}
                            fill={basePlayer.color}
                            pointerEvents="none"
                          />
                        )}
                      </>
                    )}
                    {(isAudibleDraft || isSecondaryDraft) && editor.draft!.mainSegments && !acceptedRoute && (
                      <>
                        <path
                          d={routeToPath(editor.draft!.mainSegments)}
                          className="route-segment draft-route"
                          stroke={basePlayer.color}
                          fill="none"
                        />
                        {draftMainArrowhead && (
                          <polygon
                            className="route-arrowhead"
                            points={pointsToSvgPolygon(draftMainArrowhead)}
                            fill={basePlayer.color}
                            pointerEvents="none"
                          />
                        )}
                      </>
                    )}
                    {!isAudibleDraft && audibleSegments && audibleSegments.length > 0 && (
                      <>
                        <path
                          d={routeToPath(audibleSegments)}
                          className={`route-segment audible-route ${isAudibleDraft ? "draft-route" : ""}`}
                          stroke={playerConfigExtras.audibleColor}
                          fill="none"
                          strokeWidth={AUDIBLE_ROUTE_STROKE_WIDTH}
                        />
                        {audibleArrowhead && (
                          <polygon
                            className="route-arrowhead audible-arrowhead"
                            points={pointsToSvgPolygon(audibleArrowhead)}
                            fill={playerConfigExtras.audibleColor}
                            pointerEvents="none"
                          />
                        )}
                      </>
                    )}
                    {!isSecondaryDraft && secondarySegments && secondarySegments.length > 0 && (
                      <>
                        <path
                          d={routeToPath(secondarySegments)}
                          className={`route-segment secondary-route ${isSecondaryDraft ? "draft-route" : ""}`}
                          stroke={basePlayer.color}
                          fill="none"
                          strokeWidth={ROUTE_STROKE_WIDTH}
                          onClick={(event) => {
                            if (isSecondaryDraft) {
                              selectSegment(
                                event as unknown as ReactPointerEvent<SVGPathElement>,
                                secondarySegments.length - 1,
                              );
                            }
                          }}
                        />
                        {secondaryArrowhead && (
                          <polygon
                            className="route-arrowhead secondary-arrowhead"
                            points={pointsToSvgPolygon(secondaryArrowhead)}
                            fill={basePlayer.color}
                            pointerEvents="none"
                          />
                        )}
                      </>
                    )}
                    {showAudibleAnchorDot && audibleAnchorPoint && (
                      <circle
                        cx={audibleAnchorPoint.x}
                        cy={audibleAnchorPoint.y}
                        r={4.5}
                        className="audible-anchor-dot"
                      />
                    )}
                    {isDrafting &&
                      editor.draft!.segments.map((segment, index) => {
                        const isAudibleSegment = editor.draft!.mode === "audible";
                        const isSecondarySegment = editor.draft!.mode === "secondary";
                        const isFinalDraftSegment =
                          index === editor.draft!.segments.length - 1;
                        const arrowhead = isFinalDraftSegment
                          ? getRouteArrowheadPoints(
                              editor.draft!.segments,
                              isAudibleSegment
                                ? AUDIBLE_ROUTE_STROKE_WIDTH
                                : ROUTE_STROKE_WIDTH,
                            )
                          : null;
                        return (
                          <g key={index}>
                            <path
                              d={routeToPath([segment])}
                              className={`route-segment draft-route ${isAudibleSegment ? "audible-route" : ""} ${isSecondarySegment ? "secondary-route" : ""} ${editor.draft!.selectedSegment === index ? "selected" : ""}`}
                              stroke={isAudibleSegment ? playerConfigExtras.audibleColor : basePlayer.color}
                              strokeWidth={
                                isAudibleSegment
                                  ? AUDIBLE_ROUTE_STROKE_WIDTH
                                  : ROUTE_STROKE_WIDTH
                              }
                              onClick={(event) => {
                                if (editor.draft!.mode === "audible-anchor") {
                                  selectAudibleAnchor(
                                    event as unknown as ReactPointerEvent<SVGPathElement>,
                                    index,
                                    segment,
                                  );
                                  return;
                                }
                                selectSegment(
                                  event as unknown as ReactPointerEvent<SVGPathElement>,
                                  index,
                                );
                              }}
                            />
                            {arrowhead && (
                              <polygon
                                className={`route-arrowhead ${isAudibleSegment ? "audible-arrowhead" : ""} ${isSecondarySegment ? "secondary-arrowhead" : ""}`}
                                points={pointsToSvgPolygon(arrowhead)}
                                fill={isAudibleSegment ? playerConfigExtras.audibleColor : basePlayer.color}
                                pointerEvents="none"
                              />
                            )}
                          </g>
                        );
                      })}
                    <g
                      className={`field-player ${playback ? "simulating" : ""} ${basePlayer.locked ? "locked" : ""}`}
                      transform={`translate(${position.x}, ${position.y})`}
                      onPointerDown={(event) =>
                        handlePlayerPointerDown(
                          event as unknown as ReactPointerEvent<SVGGElement>,
                          playerId,
                        )
                      }
                      onPointerMove={(event) =>
                        handlePlayerPointerMove(
                          event as unknown as ReactPointerEvent<SVGGElement>,
                        )
                      }
                      onPointerUp={(event) =>
                        finishPlayerPointer(
                          event as unknown as ReactPointerEvent<SVGGElement>,
                          playerId,
                        )
                      }
                      onPointerCancel={(event) =>
                        finishPlayerPointer(
                          event as unknown as ReactPointerEvent<SVGGElement>,
                          playerId,
                        )
                      }
                      aria-label={`${playerId} offensive player`}
                      role="img"
                    >
                      <circle
                        cx="0"
                        cy="0"
                        r={PLAYER_RADIUS}
                        fill={playerFill}
                        className={
                          isDelayedStart ? "field-player__body--delayed-start" : ""
                        }
                        stroke={basePlayer.color}
                        strokeWidth="7"
                      />
                      <text
                        x="0"
                        y="0"
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill={basePlayer.color}
                      >
                        {playerId}
                      </text>
                      {isDrafting && (
                        <circle
                          className="selection-ring"
                          cx="0"
                          cy="0"
                          r={PLAYER_RADIUS + 10}
                        />
                      )}
                    </g>
                  </g>
                );
              })}
              {!playback && editor.draft?.segments.map((segment, index) => {
                if (
                  editor.draft?.selectedSegment !== index ||
                  !segment.control
                ) {
                  return null;
                }
                const midpoint = segmentMidpoint(segment);
                return (
                  <g key={`control-${index}`} className="curve-control">
                    <line
                      x1={midpoint.x}
                      y1={midpoint.y}
                      x2={segment.control.x}
                      y2={segment.control.y}
                    />
                    <circle
                      className="curve-control-hit-target"
                      cx={segment.control.x}
                      cy={segment.control.y}
                      r="34"
                      onPointerDown={(event) =>
                        handleControlPointerDown(
                          event as unknown as ReactPointerEvent<SVGCircleElement>,
                          index,
                        )
                      }
                      onPointerMove={(event) =>
                        handleControlPointerMove(
                          event as unknown as ReactPointerEvent<SVGCircleElement>,
                        )
                      }
                      onPointerUp={() => {
                        dragRef.current = null;
                      }}
                    />
                    <circle
                      className="curve-control-dot"
                      cx={segment.control.x}
                      cy={segment.control.y}
                      r="16"
                      onPointerDown={(event) =>
                        handleControlPointerDown(
                          event as unknown as ReactPointerEvent<SVGCircleElement>,
                          index,
                        )
                      }
                      onPointerMove={(event) =>
                        handleControlPointerMove(
                          event as unknown as ReactPointerEvent<SVGCircleElement>,
                        )
                      }
                      onPointerUp={() => {
                        dragRef.current = null;
                      }}
                    />
                  </g>
                );
              })}
              {displayFrame &&
                DEFENDER_IDS.map((defenderId) => {
                  const defender = displayFrame.defenders[defenderId];
                  if (!defender) return null;
                  return (
                    <g
                      key={defenderId}
                      className={`defensive-player ${defender.hasQuarterbackContact ? "contact" : ""}`}
                      transform={`translate(${defender.position.x}, ${defender.position.y})`}
                      aria-label={`${defenderId} defender`}
                      role="img"
                    >
                      <circle cx="0" cy="0" r="28" />
                      <text
                        x="0"
                        y="0"
                        textAnchor="middle"
                        dominantBaseline="central"
                      >
                        {defenderId}
                      </text>
                    </g>
                  );
                })}
            </svg>
            {editorReadOnly && (
              <div className="field-readonly-overlay" aria-hidden="true">
                {activePlayLockError ? "Locked by another editor" : "Read-only"}
              </div>
            )}
          </div >
          {isEditorStacked &&
            renderRouteEditActions({
              className: "route-edit-actions--under-field",
              compact: true,
            })}
          {renderSimulationTimeline({
            id: "field-simulation-timeline",
            className: "field-simulation-timeline",
            ariaLabel: "Field play timeline",
            showTicks: false,
          })}
          <p className="field-tip">
            {playback
              ? "Drag the timeline or use Previous/Next to step through the play."
              : defenseOverlayEnabled
                ? "Drag players or edit routes while the defense shell updates."
              : "Drag players to move them. Tap a receiver, then tap the field to add route steps. Hold shift for straight lines."}
          </p>
        </div >
        </div >
        )}
      </div >




      {showAuthPrompt && (
        <div className="dialog-backdrop" role="presentation">
          <div
            className="dialog dialog--narrow"
            role="dialog"
            aria-label="Sign in to save"
          >
            <h2>Save your play</h2>
            <p className="dialog-subtitle">
              Sign up or log in to save plays. Your current drawing will be kept.
            </p>
            <AuthPanel
              user={null}
              promptSignup
              onAuthSuccess={handleAuthSuccess}
              onCancelPrompt={handleCancelAuthPrompt}
            />
          </div >
        </div >
      )}

      {organizationInvite && (
        <div className="dialog-backdrop" role="presentation">
          <div className="dialog dialog--narrow" role="dialog" aria-label="Organization invitation">
            <h2>{organizationInvite.error ? "Invitation unavailable" : "Join organization"}</h2>
            <p>{organizationInvite.error ?? `You have been invited to join ${organizationInvite.organization?.name ?? "this organization"}${organizationInvite.invitedEmail ? ` as ${organizationInvite.invitedEmail}` : ""}${organizationInvite.organizationRole ? ` with organization role ${organizationInvite.organizationRole}` : ""}.`}</p>
            {!organizationInvite.error && organizationInvite.teams && organizationInvite.teams.length > 0 && <ul>{organizationInvite.teams.map((team) => <li key={team.id}>{team.name}: {team.role}</li>)}</ul>}
            {!organizationInvite.error && <div className="auth-form-actions"><button className="button button-primary" onClick={() => { if (!user) { setShowAuthPrompt(true); return; } void (async () => {
              try {
                const response = await fetch(`/api/organization-invites/${organizationInvite.token}`, { method: "POST", credentials: "same-origin" });
                const data = await response.json(); if (!response.ok || !data.ok) { setOrganizationInvite((current) => current ? { ...current, error: data.error ?? "Invitation could not be accepted" } : current); return; }
                const organization = { ...data.organization, role: data.organization.role ?? "member" } as Organization;
                setOrganizations((current) => [...current.filter((item) => item.id !== organization.id), organization]); setActiveVault({ kind: "organization", organization, teamId: null, teamRole: null }); setActiveView("plays"); setOrganizationInvite(null); window.history.replaceState(null, "", "/");
                try {
                  const refreshed = await fetch("/api/organizations", { credentials: "same-origin" }).then((listResponse) => listResponse.json());
                  if (refreshed.ok) setOrganizations(refreshed.organizations ?? [organization]);
                } catch { /* Acceptance already succeeded; the list refresh is best-effort. */ }
              } catch { setOrganizationInvite((current) => current ? { ...current, error: "Invitation could not be accepted" } : current); }
            })(); }}>Accept invitation</button><button className="button button-secondary" onClick={() => { setOrganizationInvite(null); window.history.replaceState(null, "", "/"); }}>Not now</button></div>}
          </div>
        </div>
      )}

      {shareOffer && (
        <div className="dialog-backdrop" role="presentation"><div className="dialog dialog--narrow" role="dialog" aria-label="Shared item invitation"><h2>Open shared {shareOffer.type}</h2><p>{shareOffer.name ? `You were invited to open ${shareOffer.name}` : "You were invited to a shared item"}{shareOffer.invitedEmail ? ` as ${shareOffer.invitedEmail}` : ""}{shareOffer.permission ? ` with ${shareOffer.permission} access` : ""}.</p><div className="auth-form-actions"><button className="button button-primary" onClick={() => void (async () => { if (!user) { setShowAuthPrompt(true); return; } try { const response = await fetch(`/api/shares/${shareOffer.token}`, { method: "POST", credentials: "same-origin" }); const data = await response.json(); if (!response.ok || !data.ok) { setShareOffer((current) => current ? { ...current, error: data.error ?? "Could not accept share" } : current); return; } setShareOffer(null); window.history.replaceState(null, "", "/"); if (shareOffer.type === "play") { const item = await fetch(`/api/plays/${data.resourceId}`, { credentials: "same-origin" }).then((itemResponse) => itemResponse.json()); if (item.ok) await performLoadPlay(item.play as ApiPlay); } else { setPendingSharedPlaybookId(Number(data.resourceId)); setActiveView("playbooks"); } } catch { setShareOffer((current) => current ? { ...current, error: "Could not accept share" } : current); } })()}>Accept</button><button className="button button-secondary" onClick={() => { setShareOffer(null); window.history.replaceState(null, "", "/"); }}>Not now</button></div>{shareOffer.error && <p role="alert" className="form-error">{shareOffer.error}</p>}</div></div>
      )}

      {showSaveDialog && (
        <SaveDialog
          mode={saveDialogMode}
          initialName={activePlayName ?? ""}
          initialDescription={""}
          error={saveError}
          submitting={saveSubmitting}
          onSubmit={handleSaveSubmit}
          onCancel={() => setShowSaveDialog(false)}
        />
      )}

      {playImportDraft && (
        <ImportChoicesDialog
          title="Import play"
          conflicts={playImportDraft.conflicts}
          resolutions={playImportDraft.resolutions}
          submitting={playImportDraft.submitting}
          error={playImportDraft.error}
          onChoose={(key, resolution) =>
            setPlayImportDraft((current) =>
              current
                ? { ...current, resolutions: { ...current.resolutions, [key]: resolution } }
                : current,
            )
          }
          onCancel={() => setPlayImportDraft(null)}
          onConfirm={handleConfirmPlayImport}
        />
      )}

      {dirtyWarningAction && (
        <DirtyWarningDialog
          action={dirtyWarningAction}
          onConfirm={handleDirtyWarningConfirm}
          onCancel={handleDirtyWarningCancel}
        />
      )}
    </>
  );
}

function SaveDialog({
  mode,
  initialName,
  initialDescription,
  error,
  submitting,
  onSubmit,
  onCancel,
}: {
  mode: "create" | "update";
  initialName: string;
  initialDescription: string;
  error: string | null;
  submitting: boolean;
  onSubmit: (name: string, description: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);

  useEffect(() => {
    setName(initialName);
    setDescription(initialDescription);
  }, [initialName, initialDescription]);

  return (
    <div className="dialog-backdrop" role="presentation">
      <div className="dialog dialog--narrow" role="dialog" aria-label={mode === "create" ? "Save play" : "Update play"}>
        <h2>{mode === "create" ? "Save play" : "Update play"}</h2>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <form
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(name.trim(), description.trim());
          }}
        >
          <label htmlFor="save-name">Play name (optional)</label>
          <input
            id="save-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={255}
            autoFocus
          />
          <label htmlFor="save-description">Description (optional)</label>
          <textarea
            id="save-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            maxLength={1000}
          />
          <div className="auth-form-actions">
            <button
              type="submit"
              className="button button-primary"
              disabled={submitting}
              aria-label={mode === "create" ? "Save play" : "Update play"}
            >
              {mode === "create" ? "Save" : "Update"}
            </button>
            <button
              type="button"
              className="button button-quiet"
              onClick={onCancel}
              disabled={submitting}
            >
              Cancel
            </button>
          </div >
        </form>
      </div >
    </div >
  );
}

function MyPlaysScreen({
  user,
  plays,
  loading,
  error,
  showStarredOnly,
  activePlayId,
  onBackToEditor,
  onToggleShowStarredOnly,
  onLoad,
  onDelete,
  onDuplicate,
  onExport,
  onLeave,
  onImportFile,
  onRename,
  onStarPlay,
}: {
  plays: ApiPlay[];
  loading: boolean;
  error: string | null;
  showStarredOnly: boolean;
  activePlayId: number | null;
  user: User | null;
  onBackToEditor: () => void;
  onToggleShowStarredOnly: (showStarredOnly: boolean) => void;
  onLoad: (play: ApiPlay) => void;
  onDelete: (playId: number) => void;
  onDuplicate: (play: ApiPlay) => void;
  onExport: (play: ApiPlay) => void;
  onLeave: (play: ApiPlay) => void;
  onImportFile?: (file: File) => void;
  onRename: (playId: number, name: string, description: string) => void;
  onStarPlay: (play: ApiPlay) => void;
}) {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [menuOpenForId, setMenuOpenForId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [sharingPlay, setSharingPlay] = useState<ApiPlay | null>(null);

  return (
    <main className="plays-screen" aria-label="My Plays screen">
      <section className="plays-screen__hero">
        <div>
          <p className="eyebrow">Library</p>
          <h2>Saved plays</h2>
          <p>Open, duplicate, rename, or delete the plays you have saved to your account.</p>
        </div >
        <div className="plays-screen__hero-actions">
        <label className="toggle">
          <input
            type="checkbox"
            className="toggle__input"
            checked={showStarredOnly}
            onChange={(event) => onToggleShowStarredOnly(event.target.checked)}
            aria-label="Show starred only"
          />
            <span className="toggle__switch" aria-hidden />
            <span className="toggle__label">Show starred only</span>
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              className="toggle__input"
              checked={showDetails}
              onChange={(event) => setShowDetails(event.target.checked)}
              aria-label="Show play details"
            />
            <span className="toggle__switch" aria-hidden />
            <span className="toggle__label">Show details</span>
          </label>
          <input
            ref={importInputRef}
            className="file-input-hidden"
            type="file"
            accept=".ffplay.json,application/json"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file && onImportFile) onImportFile(file);
              event.currentTarget.value = "";
            }}
            aria-label="Choose play import file"
          />
          <button
            className="button button-secondary"
            onClick={() => importInputRef.current?.click()}
            disabled={!user || !onImportFile}
          >
            {onImportFile ? "Import play" : "Import unavailable in organization vault"}
          </button>
          <button className="button button-secondary" onClick={onBackToEditor}>
            Back to editor
          </button>
        </div >
      </section>

      <section className="plays-screen__card" aria-label="My Plays">
        {!user && (
          <p className="empty-state">Sign up or log in from the sidebar to save and load plays.</p>
        )}
        {user && loading && <p className="empty-state">Loading…</p>}
        {user && !loading && error && <p className="auth-error" role="alert">{error}</p>}
        {user && !loading && !error && plays.length === 0 && (
          <p className="empty-state">
            {showStarredOnly
              ? "No starred plays yet. Star plays from this screen so they appear here."
              : "No saved plays yet. Draw a play and click Save to get started."}
          </p>
        )}
        {user && !loading && !error && plays.length > 0 && (
          <ul className="plays-grid" role="list">
            {plays.map((play) => (
              <PlayCardItem
                key={play.id}
                play={play}
                isActive={activePlayId === play.id}
                showDetails={showDetails}
                menuOpen={menuOpenForId === play.id}
                editing={editingId === play.id}
                editName={editName}
                editDescription={editDescription}
                deleting={deletingId === play.id}
                onOpenMenu={() => setMenuOpenForId(play.id)}
                onCloseMenu={() => setMenuOpenForId(null)}
                onLoad={() => onLoad(play)}
                onStartEdit={() => {
                  if (play.access && !play.access.canEdit) return;
                  setEditingId(play.id);
                  setEditName(play.name);
                  setEditDescription(play.description ?? "");
                  setMenuOpenForId(null);
                }}
                onCancelEdit={() => setEditingId(null)}
                onChangeEditName={setEditName}
                onChangeEditDescription={setEditDescription}
                onSubmitEdit={() => {
                  onRename(play.id, editName.trim(), editDescription.trim());
                  setEditingId(null);
                }}
                onStar={() => onStarPlay(play)}
                onShare={() => {
                  setSharingPlay(play);
                  setMenuOpenForId(null);
                }}
                onDuplicate={() => {
                  onDuplicate(play);
                  setMenuOpenForId(null);
                }}
                onExport={() => {
                  onExport(play);
                  setMenuOpenForId(null);
                }}
                onStartDelete={() => {
                  setDeletingId(play.id);
                  setMenuOpenForId(null);
                }}
                onLeave={() => {
                  onLeave(play);
                  setMenuOpenForId(null);
                }}
                onCancelDelete={() => setDeletingId(null)}
                onConfirmDelete={() => {
                  onDelete(play.id);
                  setDeletingId(null);
                }}
              />
            ))}
          </ul>
        )}
      </section>
      {sharingPlay && (
        <ShareDialog
          resourceType="play"
          resourceId={sharingPlay.id}
          resourceName={sharingPlay.name || `Play #${sharingPlay.id}`}
          onClose={() => setSharingPlay(null)}
        />
      )}
    </main>
  );
}

interface PlayCardItemProps {
  play: ApiPlay;
  isActive: boolean;
  showDetails: boolean;
  menuOpen: boolean;
  editing: boolean;
  editName: string;
  editDescription: string;
  deleting: boolean;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onLoad: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onChangeEditName: (name: string) => void;
  onChangeEditDescription: (description: string) => void;
  onSubmitEdit: () => void;
  onStar: () => void;
  onShare: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onStartDelete: () => void;
  onLeave: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

function PlayCardItem({
  play,
  isActive,
  showDetails,
  menuOpen,
  editing,
  editName,
  editDescription,
  deleting,
  onOpenMenu,
  onCloseMenu,
  onLoad,
  onStartEdit,
  onCancelEdit,
  onChangeEditName,
  onChangeEditDescription,
  onSubmitEdit,
  onStar,
  onShare,
  onDuplicate,
  onExport,
  onStartDelete,
  onLeave,
  onCancelDelete,
  onConfirmDelete,
}: PlayCardItemProps) {
  const { menuRef, buttonRef } = usePlayCardMenu(menuOpen, onCloseMenu);
  const preview = useMemo(() => buildPlayPreview(play), [play]);
  const canRename = play.access?.canEdit ?? true;
  const canShare = play.access?.canShare ?? true;
  const canDelete = play.access?.canDelete ?? true;
  const canLeave = play.access?.canLeave ?? false;
  const canStar = play.access?.canStar ?? true;
  const canDuplicate = play.access?.canDuplicate ?? true;
  const canExport = play.access?.canExport ?? true;
  const starLabel = play.isStarred
    ? `Unstar play ${play.name || `Play #${play.id}`}`
    : `Star play ${play.name || `Play #${play.id}`}`;

  const cardClassName = [
    "play-card",
    isActive ? "play-card--active" : "",
    editing ? "play-card--editing" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      className={cardClassName}
      data-testid="play-card"
      data-play-id={play.id}
    >
      {editing ? (
        <form
          className="play-card__edit-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmitEdit();
          }}
        >
          <input
            type="text"
            value={editName}
            onChange={(e) => onChangeEditName(e.target.value)}
            required
            maxLength={255}
            autoFocus
            aria-label="Play name"
          />
          <textarea
            value={editDescription}
            onChange={(e) => onChangeEditDescription(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder="Description (optional)"
            aria-label="Play description"
          />
          <div className="play-card__edit-actions">
            <button type="submit" className="button button-primary">
              Save
            </button>
            <button
              type="button"
              className="button button-quiet"
              onClick={onCancelEdit}
            >
              Cancel
            </button>
          </div >
        </form>
      ) : (
        <>
          <button
            type="button"
            className={`play-card__star-button ${play.isStarred ? "play-card__star-button--active" : ""}`}
            onClick={(event) => {
              event.stopPropagation();
              onStar();
            }}
            disabled={!canStar}
            aria-label={starLabel}
            title={starLabel}
          >
            {play.isStarred ? "★" : "☆"}
          </button>

        <button
          type="button"
          className="play-card__body"
          onClick={onLoad}
          aria-label={`Open play ${play.name || `Play #${play.id}`} in editor`}
        >
          <div className="play-card__preview">
            <PlayPreview preview={preview} />
          </div >
          {showDetails && (
            <div className="play-card__details">
              <span className="play-card__name">
                {play.name || `Play #${play.id}`}
              </span>
              <SharedBadge access={play.access} />
              {play.description && (
                <span className="play-card__description">{play.description}</span>
              )}
              <span className="play-card__date">
                Updated {formatPlayDate(play.updatedAt)}
              </span>
            </div >
          )}
        </button>
        </>
      )}

      {!editing && (
        <div
          className={`play-card__menu ${menuOpen ? "play-card__menu--open" : ""}`}
          ref={menuRef}
        >
          <button
            ref={buttonRef}
            type="button"
            className="play-card__menu-button"
            onClick={(event) => {
              event.stopPropagation();
              if (menuOpen) {
                onCloseMenu();
              } else {
                onOpenMenu();
              }
            }}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`Actions for play ${play.name || `Play #${play.id}`}`}
          >
            <span aria-hidden>⋮</span>
          </button>
          {menuOpen && (
            <ul className="play-card__menu-list" role="menu">
              {canRename && (
                <li role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="play-card__menu-item"
                    onClick={onStartEdit}
                  >
                    Rename
                  </button>
                </li>
              )}
              {canShare && (
                <li role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="play-card__menu-item"
                    onClick={onShare}
                  >
                    Share
                  </button>
                </li>
              )}
              {canDuplicate && <li role="none">
                <button
                  type="button"
                  role="menuitem"
                  className="play-card__menu-item"
                  onClick={onDuplicate}
                >
                  Duplicate
                </button>
              </li>}
              {canExport && <li role="none">
                <button
                  type="button"
                  role="menuitem"
                  className="play-card__menu-item"
                  onClick={onExport}
                >
                  Export
                </button>
              </li>}
              {canDelete && (
                <li role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="play-card__menu-item play-card__menu-item--danger"
                    onClick={onStartDelete}
                  >
                    Delete
                  </button>
                </li>
              )}
              {canLeave && (
                <li role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="play-card__menu-item play-card__menu-item--danger"
                    onClick={onLeave}
                  >
                    Leave share
                  </button>
                </li>
              )}
            </ul>
          )}
        </div >
      )}

      {deleting && (
        <div className="play-card__confirm" role="alertdialog" aria-label="Confirm delete">
          <span>Delete “{play.name}”?</span>
          <button
            type="button"
            className="button button-tool danger"
            onClick={onConfirmDelete}
          >
            Delete
          </button>
          <button
            type="button"
            className="button button-quiet"
            onClick={onCancelDelete}
          >
            Cancel
          </button>
        </div >
      )}
    </li>
  );
}

function buildPlayPreview(play: ApiPlay): PlayPreviewData {
  // The player data isn't strictly required to render the preview
  // (we have the route endpoints and a fallback color), but pulling it
  // through the loader gives us the same defaults as the main editor and
  // surfaces schema issues consistently.
  const loaded = loadPlayIntoEditor(play.playData);
  if (loaded) {
    return {
      context: loaded.editor.context,
      players: loaded.editor.players,
      routes: loaded.editor.routes,
      setup: loaded.editor.setup,
    };
  }
  return { players: {}, routes: {} };
}

function DirtyWarningDialog({
  action,
  onConfirm,
  onCancel,
}: {
  action: { type: "load" | "logout" };
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titles = {
    load: "Load another play?",
    logout: "Log out?",
  };
  const messages = {
    load: "You have unsaved changes. Loading another play will replace them.",
    logout: "You have unsaved changes. Logging out will keep them in the editor, but make sure you save first.",
  };

  return (
    <div className="dialog-backdrop" role="presentation">
      <div className="dialog dialog--narrow" role="dialog" aria-label={titles[action.type]}>
        <h2>{titles[action.type]}</h2>
        <p>{messages[action.type]}</p>
        <div className="auth-form-actions">
          <button className="button button-primary" onClick={onConfirm}>
            {action.type === "logout" ? "Log out anyway" : "Discard changes"}
          </button>
          <button className="button button-secondary" onClick={onCancel}>
            Keep editing
          </button>
        </div >
      </div >
    </div >
  );
}

export default App;
