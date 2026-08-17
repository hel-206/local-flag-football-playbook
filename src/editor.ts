import type {
  AudibleRoute,
  MotionPlayerId,
  EditorState,
  PatPoints,
  Player,
  PlayerId,
  PlayContext,
  PlayerRoute,
  Point,
  RouteSegment,
} from "./types";

export const FIELD_SIZE = 1000;
export const PLAYER_RADIUS = 34;
export const LINE_OF_SCRIMMAGE = 799.4;
export const GRID_STEP_X = 200;
export const GRID_STEP_Y = 199.6;
export const NORMAL_FIELD_IMAGE = "/field-normal.svg";
export const PAT_FIELD_IMAGE = "/field-redzone.svg";
export const PAT_GOAL_LINE = 333.67;
export const PAT_ONE_POINT_LINE_OF_SCRIMMAGE = 500;
export const PAT_TWO_POINT_LINE_OF_SCRIMMAGE = 666.33;
export const PAT_GRID_STEP_Y =
  PAT_TWO_POINT_LINE_OF_SCRIMMAGE - PAT_ONE_POINT_LINE_OF_SCRIMMAGE;
export const SNAP_RADIUS = 28;
export const MOTION_ZIG_ZAG_WIDTH = PLAYER_RADIUS * 0.8;
export const MOTION_ZIG_ZAG_STEP = MOTION_ZIG_ZAG_WIDTH * Math.sqrt(3);
export const AUDIBLE_ROUTE_COLOR = "#7c3aed";
export const SECONDARY_ROUTE_HOLD_YARDS = 5;

export const DEFAULT_PLAY_CONTEXT: PlayContext = { field: "normal" };

export interface FieldLayout {
  imageHref: string;
  lineOfScrimmage: number;
  gridStepY: number;
  goalLine: number | null;
  patPoints: PatPoints | null;
}

export function normalizePlayContext(context?: PlayContext): PlayContext {
  if (context?.field === "pat") {
    return { field: "pat", patPoints: context.patPoints === 2 ? 2 : 1 };
  }
  return { field: "normal" };
}

export function fieldLayoutForContext(context?: PlayContext): FieldLayout {
  const normalized = normalizePlayContext(context);
  if (normalized.field === "pat") {
    const patPoints = normalized.patPoints ?? 1;
    return {
      imageHref: PAT_FIELD_IMAGE,
      lineOfScrimmage:
        patPoints === 2
          ? PAT_TWO_POINT_LINE_OF_SCRIMMAGE
          : PAT_ONE_POINT_LINE_OF_SCRIMMAGE,
      gridStepY: PAT_GRID_STEP_Y,
      goalLine: PAT_GOAL_LINE,
      patPoints,
    };
  }
  return {
    imageHref: NORMAL_FIELD_IMAGE,
    lineOfScrimmage: LINE_OF_SCRIMMAGE,
    gridStepY: GRID_STEP_Y,
    goalLine: null,
    patPoints: null,
  };
}

export function playContextLabel(context?: PlayContext): string {
  const normalized = normalizePlayContext(context);
  return normalized.field === "pat" ? `${normalized.patPoints ?? 1}PT` : "Normal";
}

const PLAYER_DEFINITIONS: Array<
  Pick<Player, "id" | "color" | "fill" | "locked"> & { position: Point }
> = [
  {
    id: "X",
    color: "#e83d43",
    fill: "#ffe8e8",
    position: { x: 80, y: LINE_OF_SCRIMMAGE },
    locked: false,
  },
  {
    id: "Y",
    color: "#5c9f31",
    fill: "#edf8e6",
    position: { x: 280, y: LINE_OF_SCRIMMAGE },
    locked: false,
  },
  {
    id: "C",
    color: "#ef7b28",
    fill: "#fff0e5",
    position: { x: 500, y: LINE_OF_SCRIMMAGE },
    locked: true,
  },
  {
    id: "Z",
    color: "#336f9f",
    fill: "#e8f2f9",
    position: { x: 920, y: LINE_OF_SCRIMMAGE },
    locked: false,
  },
  {
    id: "Q",
    color: "#41464d",
    fill: "#f0f1f2",
    position: { x: 500, y: 930 },
    locked: false,
  },
];

export function createInitialPlayers(
  context: PlayContext = DEFAULT_PLAY_CONTEXT,
): Record<PlayerId, Player> {
  const layout = fieldLayoutForContext(context);
  const normalQbDepth =
    PLAYER_DEFINITIONS.find((definition) => definition.id === "Q")!.position.y -
    LINE_OF_SCRIMMAGE;
  const quarterbackY =
    layout.lineOfScrimmage +
    (normalQbDepth / GRID_STEP_Y) * layout.gridStepY;
  return Object.fromEntries(
    PLAYER_DEFINITIONS.map((definition) => {
      const position =
        definition.id === "Q"
          ? { ...definition.position, y: quarterbackY }
          : { ...definition.position, y: layout.lineOfScrimmage };
      return [
        definition.id,
        {
          ...definition,
          label: definition.id,
          position,
        },
      ];
    }),
  ) as Record<PlayerId, Player>;
}

export function createInitialState(
  context: PlayContext = DEFAULT_PLAY_CONTEXT,
): EditorState {
  const normalizedContext = normalizePlayContext(context);
  return {
    context: normalizedContext,
    players: createInitialPlayers(normalizedContext),
    routes: {},
    draft: null,
    setup: {
      snapRecipient: "Q",
      immediatePitchTarget: null,
      alternateQbs: [],
      motions: {},
      twoPlusQbStrategy: "single-blitzer",
    },
  };
}

export function clampPoint(point: Point, padding = PLAYER_RADIUS): Point {
  return {
    x: Math.min(FIELD_SIZE - padding, Math.max(padding, point.x)),
    y: Math.min(FIELD_SIZE - padding, Math.max(padding, point.y)),
  };
}

export function clampOffensivePlayerPosition(
  point: Point,
  context?: PlayContext,
): Point {
  const clamped = clampPoint(point);
  return {
    ...clamped,
    y: Math.max(fieldLayoutForContext(context).lineOfScrimmage, clamped.y),
  };
}

export function getGridPoints(origin: Point, gridStepY = GRID_STEP_Y): Point[] {
  const points: Point[] = [];

  for (
    let x = origin.x % GRID_STEP_X;
    x <= FIELD_SIZE;
    x += GRID_STEP_X
  ) {
    if (x < 0) continue;
    for (let y = origin.y - gridStepY; y >= 0; y -= gridStepY) {
      points.push({ x, y });
    }
    for (let y = origin.y + gridStepY; y <= FIELD_SIZE; y += gridStepY) {
      points.push({ x, y });
    }
  }

  return points;
}

export function snapToGrid(
  point: Point,
  gridPoints: Point[],
  radius = SNAP_RADIUS,
): Point {
  let closest = point;
  let closestDistance = radius;

  for (const candidate of gridPoints) {
    const distance = Math.hypot(
      candidate.x - point.x,
      candidate.y - point.y,
    );
    if (distance <= closestDistance) {
      closest = candidate;
      closestDistance = distance;
    }
  }

  return { ...closest };
}

export function lockPointToRouteAngle(start: Point, target: Point): Point {
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return { ...target };

  const angle = Math.atan2(dy, dx);
  const lockedAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: start.x + Math.cos(lockedAngle) * distance,
    y: start.y + Math.sin(lockedAngle) * distance,
  };
}

export function lockPointToRouteAngleWithinTolerance(
  start: Point,
  target: Point,
  toleranceDegrees: number,
): Point {
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  if (Math.hypot(dx, dy) === 0) return { ...target };

  const step = Math.PI / 4;
  const angle = Math.atan2(dy, dx);
  const lockedAngle = Math.round(angle / step) * step;
  const difference = Math.abs(Math.atan2(
    Math.sin(angle - lockedAngle),
    Math.cos(angle - lockedAngle),
  ));
  return difference <= (toleranceDegrees * Math.PI) / 180
    ? lockPointToRouteAngle(start, target)
    : { ...target };
}

export function routeToPath(segments: RouteSegment[]): string {
  if (segments.length === 0) return "";

  return segments
    .map((segment, index) => {
      const prefix =
        index === 0 ? `M ${segment.start.x} ${segment.start.y} ` : "";
      if (segment.control) {
        return `${prefix}Q ${segment.control.x} ${segment.control.y} ${segment.end.x} ${segment.end.y}`;
      }
      return `${prefix}L ${segment.end.x} ${segment.end.y}`;
    })
    .join(" ");
}

export function playerSnapPosition(
  editor: EditorState,
  playerId: PlayerId,
): Point {
  if (playerId === "C") return editor.players.C.position;
  return editor.setup.motions[playerId as MotionPlayerId] ?? editor.players[playerId].position;
}

export function snapLineEnd(editor: EditorState): Point {
  return playerSnapPosition(editor, editor.setup.snapRecipient);
}

export function pitchLineStart(editor: EditorState): Point {
  return playerSnapPosition(editor, editor.setup.snapRecipient);
}

export function pitchLineEnd(editor: EditorState): Point | null {
  return editor.setup.immediatePitchTarget
    ? playerSnapPosition(editor, editor.setup.immediatePitchTarget)
    : null;
}

export function motionPath(start: Point, end: Point): string {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return `M ${start.x} ${start.y} L ${end.x} ${end.y}`;

  const ux = dx / length;
  const uy = dy / length;
  const px = -uy;
  const py = ux;
  const points: Point[] = [{ ...start }];
  const step = MOTION_ZIG_ZAG_STEP;
  const amplitude = MOTION_ZIG_ZAG_WIDTH / 2;
  const inset = Math.min(step / 2, length / 2);
  let distance = inset;
  let direction = 1;
  let lastOffsetDistance: number | null = null;
  const offsetAt = (at: number, side: number): Point => {
    return {
      x: start.x + ux * at + px * amplitude * side,
      y: start.y + uy * at + py * amplitude * side,
    };
  };

  while (distance < length - inset) {
    points.push(offsetAt(distance, direction));
    lastOffsetDistance = distance;
    direction *= -1;
    distance += step;
  }

  const finalOffsetDistance = length - inset;
  if (
    inset < length / 2 &&
    (lastOffsetDistance === null || finalOffsetDistance - lastOffsetDistance > 1)
  ) {
    points.push(offsetAt(finalOffsetDistance, direction));
  }

  points.push({ ...end });
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");
}

export function isTwoPlusQbActive(editor: EditorState): boolean {
  return (
    editor.setup.snapRecipient !== "Q" ||
    Boolean(editor.setup.immediatePitchTarget) ||
    editor.setup.alternateQbs.length > 0
  );
}

export function routeStartForPlayer(
  editor: EditorState,
  playerId: PlayerId,
): Point {
  return playerSnapPosition(editor, playerId);
}

export function getRouteArrowheadPoints(
  segments: RouteSegment[],
  strokeWidth: number,
): [Point, Point, Point] | null {
  const finalSegment = segments[segments.length - 1];
  if (!finalSegment) return null;

  const tangentStart = finalSegment.control ?? finalSegment.start;
  const dx = finalSegment.end.x - tangentStart.x;
  const dy = finalSegment.end.y - tangentStart.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.001) return null;

  const ux = dx / length;
  const uy = dy / length;
  const px = uy;
  const py = -ux;
  const arrowLength = strokeWidth * 4;
  const arrowHalfWidth = strokeWidth * 2;
  const tip = {
    x: finalSegment.end.x + ux * arrowLength,
    y: finalSegment.end.y + uy * arrowLength,
  };

  return [
    tip,
    {
      x: finalSegment.end.x + px * arrowHalfWidth,
      y: finalSegment.end.y + py * arrowHalfWidth,
    },
    {
      x: finalSegment.end.x - px * arrowHalfWidth,
      y: finalSegment.end.y - py * arrowHalfWidth,
    },
  ];
}

export function pointsToSvgPolygon(points: Point[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

export function translateRoute(
  route: PlayerRoute,
  delta: Point,
): PlayerRoute {
  const translate = (point: Point): Point => ({
    x: point.x + delta.x,
    y: point.y + delta.y,
  });

  return {
    ...route,
    delayedStart: route.delayedStart,
    segments: route.segments.map((segment) => ({
      start: translate(segment.start),
      end: translate(segment.end),
      control: segment.control ? translate(segment.control) : undefined,
    })),
    audible: route.audible
      ? {
          anchorSegmentIndex: route.audible.anchorSegmentIndex,
          anchorT: route.audible.anchorT,
          anchorPoint: translate(route.audible.anchorPoint),
          segments: route.audible.segments.map((segment) => ({
            start: translate(segment.start),
            end: translate(segment.end),
            control: segment.control ? translate(segment.control) : undefined,
        })),
      }
      : undefined,
    secondary: route.secondary
      ? {
          holdYards: route.secondary.holdYards,
          segments: route.secondary.segments.map((segment) => ({
            start: translate(segment.start),
            end: translate(segment.end),
            control: segment.control ? translate(segment.control) : undefined,
          })),
        }
      : undefined,
  };
}

export function segmentMidpoint(segment: RouteSegment): Point {
  return {
    x: (segment.start.x + segment.end.x) / 2,
    y: (segment.start.y + segment.end.y) / 2,
  };
}

export function cloneRoute(route: PlayerRoute): PlayerRoute {
  return {
    ...route,
    delayedStart: route.delayedStart,
    segments: route.segments.map((segment) => ({
      start: { ...segment.start },
      end: { ...segment.end },
      control: segment.control ? { ...segment.control } : undefined,
    })),
    audible: route.audible
      ? {
          anchorSegmentIndex: route.audible.anchorSegmentIndex,
          anchorT: route.audible.anchorT,
          anchorPoint: { ...route.audible.anchorPoint },
          segments: route.audible.segments.map((segment) => ({
            start: { ...segment.start },
            end: { ...segment.end },
            control: segment.control ? { ...segment.control } : undefined,
        })),
      }
      : undefined,
    secondary: route.secondary
      ? {
          holdYards: route.secondary.holdYards,
          segments: route.secondary.segments.map((segment) => ({
            start: { ...segment.start },
            end: { ...segment.end },
            control: segment.control ? { ...segment.control } : undefined,
          })),
        }
      : undefined,
  };
}

function distanceBetween(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function pointOnRouteSegment(segment: RouteSegment, t: number): Point {
  if (!segment.control) {
    return {
      x: segment.start.x + (segment.end.x - segment.start.x) * t,
      y: segment.start.y + (segment.end.y - segment.start.y) * t,
    };
  }

  const inverse = 1 - t;
  return {
    x:
      inverse * inverse * segment.start.x +
      2 * inverse * t * segment.control.x +
      t * t * segment.end.x,
    y:
      inverse * inverse * segment.start.y +
      2 * inverse * t * segment.control.y +
      t * t * segment.end.y,
  };
}

export function audibleAnchorForSegmentClick(
  segment: RouteSegment,
  segmentIndex: number,
  clickPoint: Point,
  snapDistance: number,
): Omit<AudibleRoute, "segments"> {
  let bestT = 0;
  let bestPoint = { ...segment.start };
  let bestDistance = Number.POSITIVE_INFINITY;

  if (!segment.control) {
    const dx = segment.end.x - segment.start.x;
    const dy = segment.end.y - segment.start.y;
    const lengthSquared = dx * dx + dy * dy;
    bestT =
      lengthSquared === 0
        ? 0
        : Math.max(
            0,
            Math.min(
              1,
              ((clickPoint.x - segment.start.x) * dx +
                (clickPoint.y - segment.start.y) * dy) /
                lengthSquared,
            ),
          );
    bestPoint = pointOnRouteSegment(segment, bestT);
  } else {
    for (let index = 0; index <= 48; index += 1) {
      const t = index / 48;
      const point = pointOnRouteSegment(segment, t);
      const distance = distanceBetween(point, clickPoint);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestT = t;
        bestPoint = point;
      }
    }
  }

  if (distanceBetween(clickPoint, segment.start) <= snapDistance) {
    bestT = 0;
    bestPoint = { ...segment.start };
  } else if (distanceBetween(clickPoint, segment.end) <= snapDistance) {
    bestT = 1;
    bestPoint = { ...segment.end };
  }

  return {
    anchorSegmentIndex: segmentIndex,
    anchorT: bestT,
    anchorPoint: bestPoint,
  };
}

function splitSegmentAt(segment: RouteSegment, t: number): RouteSegment | null {
  if (t <= 0) return null;
  if (t >= 1) {
    return {
      start: { ...segment.start },
      end: { ...segment.end },
      control: segment.control ? { ...segment.control } : undefined,
    };
  }

  if (!segment.control) {
    return {
      start: { ...segment.start },
      end: pointOnRouteSegment(segment, t),
    };
  }

  const startControl = pointOnRouteSegment(
    { start: segment.start, end: segment.control },
    t,
  );
  const controlEnd = pointOnRouteSegment(
    { start: segment.control, end: segment.end },
    t,
  );
  return {
    start: { ...segment.start },
    control: startControl,
    end: pointOnRouteSegment({ start: startControl, end: controlEnd }, t),
  };
}

export function composeAudibleRoute(route: PlayerRoute): PlayerRoute {
  if (!route.audible || route.audible.segments.length === 0) return cloneRoute(route);

  const anchorIndex = Math.max(
    0,
    Math.min(route.audible.anchorSegmentIndex, route.segments.length - 1),
  );
  const segments: RouteSegment[] = route.segments
    .slice(0, anchorIndex)
    .map((segment) => ({
      start: { ...segment.start },
      end: { ...segment.end },
      control: segment.control ? { ...segment.control } : undefined,
    }));
  const partial = splitSegmentAt(
    route.segments[anchorIndex],
    route.audible.anchorT,
  );
  if (partial) segments.push(partial);
  segments.push(
    ...route.audible.segments.map((segment) => ({
      start: { ...segment.start },
      end: { ...segment.end },
      control: segment.control ? { ...segment.control } : undefined,
    })),
  );

  return { playerId: route.playerId, segments };
}
