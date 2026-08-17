import {
  FIELD_SIZE,
  GRID_STEP_Y,
  LINE_OF_SCRIMMAGE,
  PAT_GOAL_LINE,
  PAT_GRID_STEP_Y,
  PLAYER_RADIUS,
  SECONDARY_ROUTE_HOLD_YARDS,
  clampPoint,
  fieldLayoutForContext,
} from "./editor";
import type {
  DefenderId,
  DefenderState,
  EditorState,
  MotionPlayerId,
  PlayerId,
  PlayerRoute,
  Point,
  SnapRecipientId,
  RouteSegment,
  SimulationFrame,
  ZoneBox,
} from "./types";

export const DEFENDER_IDS: DefenderId[] = ["LC", "RC", "LS", "RS", "B"];
export const SIMULATION_STEP_YARDS = 5;
export const SIMULATION_MAX_YARDS = 20;
export const PRE_SNAP_MOTION_YARDS = -5;
export const YARD_IN_PIXELS = GRID_STEP_Y / SIMULATION_STEP_YARDS;

const SIMULATION_FRAME_YARDS = 1;
const DELAY_START_YARDS = 3;
const FIELD_MIDDLE_X = 500;
const SHALLOW_HOME_DEPTH = 5;
const SAFETY_HOME_DEPTH = 10;
const BLITZER_START_DEPTH = 7;
const BLITZER_STEP_YARDS = 3.5;
const SAFETY_RELEASE_DEPTH_YARDS = 7;
const COVER2_INVERT_EARLY_SPLIT_DEPTH_YARDS = 5;
const COVERAGE_CUSHION_YARDS = 1.5;
const INSIDE_ALIGNMENT_YARDS = 1;
const CONFUSION_DISTANCE_YARDS = 2;
const DEFENDER_BASE_MOVEMENT_YARDS = 5;
const DEFENDER_CONFUSION_SLOWDOWN_YARDS = 2;
const CONFUSION_DETECTION_SAMPLE_POINTS = [
  0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1,
] as const;
const RELATIVE_MOTION_EPSILON = 1e-9;
const CURVE_SAMPLES = 64;
const MOVEMENT_EPSILON = 0.5;
const COMPACT_SPAN_THRESHOLD = 500;
const COMPACT_ALIGNMENT_PADDING_YARDS = 2;
const CORNER_LEVERAGE_CROSSOVER_X = FIELD_SIZE * 0.25;
const CORNER_INSIDE_LEVERAGE_MAX_YARDS = 2;
const CORNER_OUTSIDE_LEVERAGE_MAX_YARDS = 2;
const COVER2_CENTER_SHARE_HALF_WIDTH = FIELD_SIZE * 0.1;
const COVER1_ROBBER_DEPTH_YARDS = 5;
const COVER1_DEEP_SAFETY_DEPTH_YARDS = 13;
const COVER1_ZONE_CUTOFF_YARDS = 8;
const COVER3_CORNER_ZONE_WIDTH = 0.3;
const COVER3_CORNER_DRIFT_DEPTH_YARDS = 8;
const COVER3_SAFETY_ZONE_WIDTH = 0.4;
const COVER3_ZONE_BOUNDARY_YARDS = 10;
const ZONE_SOFT_MATCH_YARDS = 10;
const ZONE_MAN_LOCK_YARDS = 13;
const ZONE_EXCHANGE_MIN_CLAIM_DEPTH_YARDS = 5;
const ZONE_EXCHANGE_CONTINUITY_BONUS = 100;
const MAN_CUSHION_DEPTH_YARDS = 5;
const MAN_CORNER_SOFT_PHASE_YARDS = 10;
const MAN_SAFETY_CREEP_STEP_YARDS = 2.5;
const QB_RECEIVER_RELEASE_DEPTH_YARDS = 2;
const PAT_YARD_IN_PIXELS = PAT_GRID_STEP_Y / SIMULATION_STEP_YARDS;
const PAT_CORNER_DEPTH_BEFORE_GOAL_YARDS = 1;
const PAT_SHORT_ZONE_BEFORE_GOAL_YARDS = 2;
const PAT_SHORT_ZONE_END_ZONE_YARDS = 4;
const PAT_BACK_LINE_END_ZONE_YARDS = 10;
type Side = "left" | "right";
type ThreatId = PlayerId;
type ManCoverageDefenderId = "LC" | "LS" | "RS" | "RC";
type Cover2CoverageId =
  | "cover-2"
  | "cover-2-invert"
  | "cover-2-invert-strong"
  | "cover-2-invert-weak";
type CoverageId = Cover2CoverageId | "cover-1" | "cover-3";
type PatZoneCoverageId = CoverageId | "quarters";
const MAN_COVERAGE_DEFENDER_IDS: ManCoverageDefenderId[] = [
  "LC",
  "LS",
  "RS",
  "RC",
];
type Cover2SideMode = "normal" | "invert";

// Field-side terminology (defined canonically in types.ts):
// Strong Side = side with the most receivers before the play.
// Weak Side  = side with the fewest receivers before the play.
// Cover 2 Normal below is left/right symmetrical; future non-symmetrical
// coverages such as Cover 1 should use Strong Side / Weak Side to decide
// which safety drops down and which rotates to the middle.

interface Threat {
  id: ThreatId;
  position: Point;
}

interface ConfusingPair {
  first: ThreatId;
  second: ThreatId;
}

const THREAT_ORDER: ThreatId[] = ["X", "Y", "C", "Z", "Q"];

function distanceBetween(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function routeDistance(route: PlayerRoute, delayDistanceInPixels: number): number {
  const routeLength = route.segments.reduce((total, segment) => {
    const points = segmentPoints(segment);
    let length = 0;
    for (let index = 1; index < points.length; index += 1) {
      length += distanceBetween(points[index - 1], points[index]);
    }
    return total + length;
  }, 0);
  const secondaryLength = route.secondary
    ? SECONDARY_ROUTE_HOLD_YARDS * YARD_IN_PIXELS +
      route.secondary.segments.reduce((total, segment) => {
        const points = segmentPoints(segment);
        let length = 0;
        for (let index = 1; index < points.length; index += 1) {
          length += distanceBetween(points[index - 1], points[index]);
        }
        return total + length;
      }, 0)
    : 0;
  return routeLength + secondaryLength + (route.delayedStart ? delayDistanceInPixels : 0);
}

function simulationMaxYards(editor: EditorState): number {
  if (editor.context.field !== "pat") return SIMULATION_MAX_YARDS;
  const yardInPixels =
    fieldLayoutForContext(editor.context).gridStepY / SIMULATION_STEP_YARDS;
  const maxRouteYards = Object.values(editor.routes).reduce(
    (max, route) =>
      Math.max(
        max,
        routeDistance(route, route.delayedStart ? DELAY_START_YARDS * yardInPixels : 0) /
          yardInPixels,
      ),
    0,
  );
  return Math.ceil(maxRouteYards);
}

function pointOnSegment(segment: RouteSegment, t: number): Point {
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

function segmentPoints(segment: RouteSegment): Point[] {
  const samples = segment.control ? CURVE_SAMPLES : 1;
  return Array.from({ length: samples + 1 }, (_, index) =>
    pointOnSegment(segment, index / samples),
  );
}

export function sampleRouteAtDistance(
  route: PlayerRoute | undefined,
  distance: number,
  fallback: Point,
): Point {
  if (!route || route.segments.length === 0) return { ...fallback };

  let remaining = Math.max(0, distance);
  let lastPoint = route.segments[0].start;

  for (const segment of route.segments) {
    const points = segmentPoints(segment);
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      const length = distanceBetween(start, end);
      if (remaining <= length) {
        const ratio = length === 0 ? 0 : remaining / length;
        return {
          x: start.x + (end.x - start.x) * ratio,
          y: start.y + (end.y - start.y) * ratio,
        };
      }
      remaining -= length;
      lastPoint = end;
    }
  }

  if (route.secondary && route.secondary.segments.length > 0) {
    const holdDistance = SECONDARY_ROUTE_HOLD_YARDS * YARD_IN_PIXELS;
    if (remaining <= holdDistance) {
      return { ...lastPoint };
    }

    remaining -= holdDistance;
    lastPoint = route.secondary.segments[0].start;
    for (const segment of route.secondary.segments) {
      const points = segmentPoints(segment);
      for (let index = 1; index < points.length; index += 1) {
        const start = points[index - 1];
        const end = points[index];
        const length = distanceBetween(start, end);
        if (remaining <= length) {
          const ratio = length === 0 ? 0 : remaining / length;
          return {
            x: start.x + (end.x - start.x) * ratio,
            y: start.y + (end.y - start.y) * ratio,
          };
        }
        remaining -= length;
        lastPoint = end;
      }
    }
  }

  return { ...lastPoint };
}

function moveToward(
  current: Point,
  target: Point,
  maximum = DEFENDER_BASE_MOVEMENT_YARDS * YARD_IN_PIXELS,
): Point {
  const distance = distanceBetween(current, target);
  if (distance <= maximum) return clampPoint(target, PLAYER_RADIUS);

  const ratio = maximum / distance;
  return clampPoint(
    {
      x: current.x + (target.x - current.x) * ratio,
      y: current.y + (target.y - current.y) * ratio,
    },
    PLAYER_RADIUS,
  );
}

function movementPixelsForFrame(yardsPerStep: number, frameYards: number): number {
  return yardsPerStep * YARD_IN_PIXELS * (frameYards / SIMULATION_STEP_YARDS);
}

function sideFor(point: Point): Side {
  return point.x < FIELD_MIDDLE_X ? "left" : "right";
}

function oppositeSide(side: Side): Side {
  return side === "left" ? "right" : "left";
}

function sideHomeX(side: Side, role: "corner" | "safety"): number {
  if (role === "corner") return side === "left" ? 250 : 750;
  return side === "left" ? 375 : 625;
}

function depthToY(depth: number): number {
  return LINE_OF_SCRIMMAGE - depth * YARD_IN_PIXELS;
}

function hasPreSnapMotion(editor: EditorState): boolean {
  return Object.keys(editor.setup.motions).length > 0;
}

function addPreSnapMotionFrame(
  frames: SimulationFrame[],
  editor: EditorState,
  coverage: CoverageId | "man",
  zones: ZoneBox[],
): void {
  if (!hasPreSnapMotion(editor)) return;

  const offense = offensiveFrame(editor, PRE_SNAP_MOTION_YARDS);
  frames.push({
    step: PRE_SNAP_MOTION_YARDS / SIMULATION_STEP_YARDS,
    yards: PRE_SNAP_MOTION_YARDS,
    offense,
    defenders:
      coverage === "man"
        ? initialManDefenders(offense, editor)
        : initialDefenders(coverage, offense, editor),
    zones,
  });
}

function activeThreats(
  offense: Record<PlayerId, Point>,
  editor: EditorState,
  frameZero = false,
): Threat[] {
  const threats: Threat[] = (["X", "Y", "Z"] as const).map((id) => ({
    id,
    position: offense[id],
  }));
  if (
    frameZero ||
    distanceBetween(offense.C, editor.players.C.position) > MOVEMENT_EPSILON
  ) {
    threats.push({ id: "C", position: offense.C });
  }
  return threats;
}

function routeReachesReceiverRelease(
  route: PlayerRoute | undefined,
  editor: EditorState,
): boolean {
  if (!route || route.segments.length === 0) return false;

  const layout = fieldLayoutForContext(editor.context);
  const releaseY =
    layout.lineOfScrimmage +
    QB_RECEIVER_RELEASE_DEPTH_YARDS *
      (layout.gridStepY / SIMULATION_STEP_YARDS);
  const segments = [
    ...route.segments,
    ...(route.audible?.segments ?? []),
    ...(route.secondary?.segments ?? []),
  ];

  return segments.some((segment) =>
    segmentPoints(segment).some((point) => point.y <= releaseY),
  );
}

function coverageEligibleThreats(
  offense: Record<PlayerId, Point>,
  editor: EditorState,
  yards: number,
  frameZero = false,
): Threat[] {
  const currentBallCarrier = ballCarrierAtYards(editor, yards);
  const threats = activeThreats(offense, editor, frameZero).filter(
    (threat) => threat.id !== currentBallCarrier,
  );

  if (
    currentBallCarrier !== "Q" &&
    routeReachesReceiverRelease(editor.routes.Q, editor)
  ) {
    threats.push({ id: "Q", position: offense.Q });
  }

  return threats;
}

function sortedConfusingPair(a: ThreatId, b: ThreatId): ConfusingPair {
  return a < b ? { first: a, second: b } : { first: b, second: a };
}

function confusingPairKey(pair: ConfusingPair): string {
  return `${pair.first}:${pair.second}`;
}

function minimumDistanceBetweenMovingPoints(
  startA: Point,
  endA: Point,
  startB: Point,
  endB: Point,
): number {
  const relativeStartX = startA.x - startB.x;
  const relativeStartY = startA.y - startB.y;
  const relativeVelocityX = (endA.x - startA.x) - (endB.x - startB.x);
  const relativeVelocityY = (endA.y - startA.y) - (endB.y - startB.y);
  const a = relativeVelocityX ** 2 + relativeVelocityY ** 2;

  if (a <= RELATIVE_MOTION_EPSILON) {
    return distanceBetween(startA, startB);
  }

  const b = 2 * (
    relativeStartX * relativeVelocityX +
    relativeStartY * relativeVelocityY
  );
  const t = Math.max(0, Math.min(1, -b / (2 * a)));

  return distanceBetween(
    interpolatePoint(startA, endA, t),
    interpolatePoint(startB, endB, t),
  );
}

function confusingPairsDuringInterval(
  editor: EditorState,
  startYards: number,
  endYards: number,
): ConfusingPair[] {
  const threshold = CONFUSION_DISTANCE_YARDS * YARD_IN_PIXELS;
  const pairs = new Map<string, ConfusingPair>();

  for (let index = 1; index < CONFUSION_DETECTION_SAMPLE_POINTS.length; index += 1) {
    const startProgress = CONFUSION_DETECTION_SAMPLE_POINTS[index - 1];
    const endProgress = CONFUSION_DETECTION_SAMPLE_POINTS[index];
    const startOffense = offensiveFrame(
      editor,
      startYards + (endYards - startYards) * startProgress,
    );
    const endOffense = offensiveFrame(
      editor,
      startYards + (endYards - startYards) * endProgress,
    );
    const activeIds = new Set<ThreatId>([
      ...coverageEligibleThreats(
        startOffense,
        editor,
        startYards + (endYards - startYards) * startProgress,
      ).map((threat) => threat.id),
      ...coverageEligibleThreats(
        endOffense,
        editor,
        startYards + (endYards - startYards) * endProgress,
      ).map((threat) => threat.id),
    ]);
    const ids = [...activeIds];

    for (let outer = 0; outer < ids.length; outer += 1) {
      for (let inner = outer + 1; inner < ids.length; inner += 1) {
        if (
          minimumDistanceBetweenMovingPoints(
            startOffense[ids[outer]],
            endOffense[ids[outer]],
            startOffense[ids[inner]],
            endOffense[ids[inner]],
          ) > threshold
        ) {
          continue;
        }

        const pair = sortedConfusingPair(ids[outer], ids[inner]);
        pairs.set(confusingPairKey(pair), pair);
      }
    }
  }

  return [...pairs.values()];
}

function defenderAffectedByConfusion(
  previousAssignment: PlayerId[],
  nextAssignment: PlayerId[],
  confusingPairs: ConfusingPair[],
): boolean {
  if (confusingPairs.length === 0) return false;

  const assignment = new Set<PlayerId>([
    ...previousAssignment,
    ...nextAssignment,
  ]);
  return confusingPairs.some(
    (pair) => assignment.has(pair.first) && assignment.has(pair.second),
  );
}

function defenderMovementMaximum(
  previousAssignment: PlayerId[],
  nextAssignment: PlayerId[],
  confusingPairs: ConfusingPair[],
  frameYards: number,
): number {
  const yards = defenderAffectedByConfusion(
    previousAssignment,
    nextAssignment,
    confusingPairs,
  )
    ? DEFENDER_BASE_MOVEMENT_YARDS - DEFENDER_CONFUSION_SLOWDOWN_YARDS
    : DEFENDER_BASE_MOVEMENT_YARDS;
  return movementPixelsForFrame(yards, frameYards);
}

function defenderMoveToward(
  previous: DefenderState,
  target: Point,
  nextAssignment: PlayerId[],
  confusingPairs: ConfusingPair[],
  frameYards: number,
  maximumYards = DEFENDER_BASE_MOVEMENT_YARDS,
): Point {
  return moveToward(
    previous.position,
    target,
    Math.min(
      movementPixelsForFrame(maximumYards, frameYards),
      defenderMovementMaximum(
        previous.assignment,
        nextAssignment,
        confusingPairs,
        frameYards,
      ),
    ),
  );
}

function threatsOnSide(threats: Threat[], side: Side): Threat[] {
  return threats.filter((threat) => sideFor(threat.position) === side);
}

function threatDepth(threat: Threat): number {
  return (LINE_OF_SCRIMMAGE - threat.position.y) / YARD_IN_PIXELS;
}

function shallowestThreats(threats: Threat[]): Threat[] {
  if (threats.length === 0) return [];

  const shallowestY = Math.max(
    ...threats.map((threat) => threat.position.y),
  );
  return threats.filter(
    (threat) =>
      Math.abs(threat.position.y - shallowestY) <= MOVEMENT_EPSILON,
  );
}

function coverageThreats(
  threats: Threat[],
  side: Side,
): { corner: Threat[]; safety: Threat | null } {
  const candidates = threatsOnSide(threats, side);
  if (candidates.length <= 1) {
    return { corner: candidates, safety: null };
  }

  const shallow = candidates.filter(
    (threat) => threatDepth(threat) <= SAFETY_RELEASE_DEPTH_YARDS,
  );
  const corner =
    shallow.length > 0 ? shallow : shallowestThreats(candidates);
  const released = candidates.filter(
    (threat) => !corner.some((covered) => covered.id === threat.id),
  );

  return {
    corner,
    safety: chooseSafetyThreat(released, side),
  };
}

function cover2OutsideThreats(threats: Threat[], side: Side): Threat[] {
  const boundary =
    side === "left" ? FIELD_SIZE / 3 : (FIELD_SIZE * 2) / 3;
  return threats.filter((threat) =>
    side === "left"
      ? threat.position.x <= boundary
      : threat.position.x >= boundary,
  );
}

function cover2SameHalfThreats(threats: Threat[], side: Side): Threat[] {
  return threatsOnSide(threats, side);
}

function cover2DeepThreats(threats: Threat[], side: Side): Threat[] {
  return threats.filter((threat) =>
    side === "left"
      ? threat.position.x <= FIELD_MIDDLE_X + COVER2_CENTER_SHARE_HALF_WIDTH
      : threat.position.x >= FIELD_MIDDLE_X - COVER2_CENTER_SHARE_HALF_WIDTH,
  );
}

function cover2CoverageThreats(
  threats: Threat[],
  side: Side,
): { corner: Threat[]; safety: Threat[] } {
  const outside = cover2OutsideThreats(threats, side);
  const sameHalf = cover2SameHalfThreats(threats, side);
  const shallow = sameHalf.filter(
    (threat) => threatDepth(threat) <= SAFETY_RELEASE_DEPTH_YARDS,
  );
  const corner =
    shallow.length > 0
      ? shallow
      : outside.length > 1
        ? shallowestThreats(outside)
        : [];
  const released = cover2DeepThreats(threats, side).filter(
    (threat) => !corner.some((covered) => covered.id === threat.id),
  );

  return {
    corner,
    safety: released.filter(
      (threat) => threatDepth(threat) > SAFETY_RELEASE_DEPTH_YARDS,
    ),
  };
}

function isCover2Coverage(coverage: CoverageId): coverage is Cover2CoverageId {
  return (
    coverage === "cover-2" ||
    coverage === "cover-2-invert" ||
    coverage === "cover-2-invert-strong" ||
    coverage === "cover-2-invert-weak"
  );
}

function cover2SideMode(
  coverage: Cover2CoverageId,
  side: Side,
  offense?: Record<PlayerId, Point>,
): Cover2SideMode {
  if (coverage === "cover-2") return "normal";
  if (coverage === "cover-2-invert") return "invert";

  const weakSide = offense ? determineWeakSide(offense) : "right";
  const invertSide =
    coverage === "cover-2-invert-weak" ? weakSide : oppositeSide(weakSide);
  return side === invertSide ? "invert" : "normal";
}

function cover2ModeCoverageThreats(
  mode: Cover2SideMode,
  threats: Threat[],
  side: Side,
): { corner: Threat[]; safety: Threat[] } {
  return mode === "invert"
    ? cover2InvertCoverageThreats(threats, side)
    : cover2CoverageThreats(threats, side);
}

function cover2CornerShadowThreats(threats: Threat[], side: Side): Threat[] {
  return cover2SameHalfThreats(threats, side).filter(
    (threat) => threatDepth(threat) > SAFETY_RELEASE_DEPTH_YARDS,
  );
}

function cover2CornerMatchThreats(threats: Threat[], side: Side): Threat[] {
  const coverage = cover2CoverageThreats(threats, side);
  if (coverage.corner.length > 0) return coverage.corner;
  return shallowestThreats(cover2CornerShadowThreats(threats, side));
}

function cover2InvertDeepThreats(threats: Threat[], side: Side): Threat[] {
  return threats.filter((threat) =>
    side === "left"
      ? threat.position.x <= FIELD_MIDDLE_X + COVER2_CENTER_SHARE_HALF_WIDTH
      : threat.position.x >= FIELD_MIDDLE_X - COVER2_CENTER_SHARE_HALF_WIDTH,
  );
}

function cover2InvertMiddleShallowThreats(
  threats: Threat[],
  side: Side,
): Threat[] {
  const leftEdge = side === "left" ? FIELD_SIZE / 6 : FIELD_MIDDLE_X;
  const rightEdge = side === "left" ? FIELD_MIDDLE_X : (FIELD_SIZE * 5) / 6;
  return threats.filter(
    (threat) =>
      threat.position.x >= leftEdge &&
      threat.position.x <= rightEdge &&
      threatDepth(threat) <= SAFETY_RELEASE_DEPTH_YARDS,
  );
}

function cover2InvertFallbackShallowThreats(
  threats: Threat[],
  side: Side,
): Threat[] {
  return threatsOnSide(threats, side).filter(
    (threat) => threatDepth(threat) <= SAFETY_RELEASE_DEPTH_YARDS,
  );
}

function cover2InvertCornerHedgeThreats(
  threats: Threat[],
  side: Side,
): Threat[] {
  return cover2InvertFallbackShallowThreats(threats, side);
}

function cover2InvertSafetyThreats(threats: Threat[], side: Side): Threat[] {
  const fallback = cover2InvertFallbackShallowThreats(threats, side);
  if (
    fallback.length > 1 &&
    fallback.every(
      (threat) => threatDepth(threat) <= COVER2_INVERT_EARLY_SPLIT_DEPTH_YARDS,
    )
  ) {
    return fallback;
  }
  const preferred = cover2InvertMiddleShallowThreats(threats, side);
  if (preferred.length > 0) return shallowestThreats(preferred);
  return shallowestThreats(fallback);
}

function cover2InvertCoverageThreats(
  threats: Threat[],
  side: Side,
): { corner: Threat[]; safety: Threat[] } {
  const safety = cover2InvertSafetyThreats(threats, side);
  const safetyIds = new Set(safety.map((threat) => threat.id));
  return {
    corner: cover2InvertDeepThreats(threats, side).filter(
      (threat) =>
        threatDepth(threat) > SAFETY_RELEASE_DEPTH_YARDS &&
        !safetyIds.has(threat.id),
    ),
    safety,
  };
}

function cover2InvertCornerThreats(threats: Threat[], side: Side): Threat[] {
  return cover2InvertCoverageThreats(threats, side).corner;
}

function cover2InvertCornerRecoveryThreats(
  threats: Threat[],
  side: Side,
): Threat[] {
  const safetyIds = new Set(
    cover2InvertSafetyThreats(threats, side).map((threat) => threat.id),
  );
  return cover2InvertDeepThreats(threats, side).filter(
    (threat) => !safetyIds.has(threat.id),
  );
}

function cover2InvertSafetyRecoveryThreats(
  threats: Threat[],
  side: Side,
): Threat[] {
  return threatsOnSide(threats, side).filter(
    (threat) => threatDepth(threat) > SAFETY_RELEASE_DEPTH_YARDS,
  );
}

function threatsForAssignment(
  threats: Threat[],
  assignment: PlayerId[],
): Threat[] {
  const assigned = new Set<PlayerId>(assignment);
  return threats.filter((threat) => assigned.has(threat.id));
}

function bestMatchThreat(
  defender: DefenderState,
  threats: Threat[],
): Threat | null {
  if (threats.length === 0) return null;

  return [...threats].sort((a, b) => {
    const depthDifference = a.position.y - b.position.y;
    if (Math.abs(depthDifference) > MOVEMENT_EPSILON) {
      return depthDifference;
    }
    return (
      distanceBetween(defender.position, a.position) -
      distanceBetween(defender.position, b.position)
    );
  })[0];
}

function zonePhaseAssignment(
  previous: DefenderState,
  candidates: Threat[],
  currentThreats: Threat[],
  previousYards: number,
  yards: number,
): ThreatId[] | null {
  if (yards <= ZONE_SOFT_MATCH_YARDS) return null;

  const previousCurrent = threatsForAssignment(
    currentThreats,
    previous.assignment,
  );

  if (previousYards >= ZONE_MAN_LOCK_YARDS) {
    if (previousCurrent.length > 0) return [previousCurrent[0].id];
    const fallback = bestMatchThreat(previous, candidates);
    return fallback ? [fallback.id] : [];
  }

  const previousCandidates = candidates.filter((threat) =>
    previous.assignment.includes(threat.id),
  );
  if (previousCandidates.length > 0) {
    const selected = bestMatchThreat(previous, previousCandidates);
    return selected ? [selected.id] : [];
  }

  if (yards >= ZONE_MAN_LOCK_YARDS) {
    const selected = bestMatchThreat(previous, candidates);
    return selected ? [selected.id] : [];
  }

  return null;
}

function zonePhaseThreats(
  previous: DefenderState,
  currentThreats: Threat[],
  matchThreats: Threat[],
  previousYards: number,
  yards: number,
  candidatesFor: (threats: Threat[]) => Threat[],
): Threat[] | undefined {
  const assignment = zonePhaseAssignment(
    previous,
    candidatesFor(matchThreats),
    currentThreats,
    previousYards,
    yards,
  );

  return assignment ? threatsForAssignment(currentThreats, assignment) : undefined;
}

function insideOffset(side: Side): number {
  const pixels = INSIDE_ALIGNMENT_YARDS * YARD_IN_PIXELS;
  return side === "left" ? pixels : -pixels;
}

function frame0SideReceivers(
  offense: Record<PlayerId, Point>,
  side: Side,
): Point[] {
  return (["X", "Y", "Z"] as const)
    .map((id) => offense[id])
    .filter((point) => sideFor(point) === side)
    .sort((a, b) => a.x - b.x);
}

function isFrame0Bunched(offense: Record<PlayerId, Point>): boolean {
  const receiverXs = (["X", "Y", "Z"] as const).map((id) => offense[id].x);
  return Math.max(...receiverXs) - Math.min(...receiverXs) <= COMPACT_SPAN_THRESHOLD;
}

function interpolate(start: number, end: number, ratio: number): number {
  return start + (end - start) * ratio;
}

function cover2CornerLeverageOffset(x: number, side: Side): number {
  const mirroredX = side === "left" ? x : FIELD_SIZE - x;
  const direction = side === "left" ? 1 : -1;

  if (mirroredX <= CORNER_LEVERAGE_CROSSOVER_X) {
    const ratio = mirroredX / CORNER_LEVERAGE_CROSSOVER_X;
    return (
      direction *
      interpolate(
        CORNER_INSIDE_LEVERAGE_MAX_YARDS * YARD_IN_PIXELS,
        0,
        ratio,
      )
    );
  }

  const ratio =
    (mirroredX - CORNER_LEVERAGE_CROSSOVER_X) /
    (FIELD_MIDDLE_X - CORNER_LEVERAGE_CROSSOVER_X);
  return (
    direction *
    interpolate(
      0,
      -CORNER_OUTSIDE_LEVERAGE_MAX_YARDS * YARD_IN_PIXELS,
      ratio,
    )
  );
}

function cover2Frame0CornerX(
  offense: Record<PlayerId, Point>,
  side: Side,
): number {
  const receivers = frame0SideReceivers(offense, side);
  if (receivers.length === 0) return sideHomeX(side, "corner");

  if (receivers.length === 2) {
    return (receivers[0].x + receivers[1].x) / 2;
  }

  const anchor = side === "left" ? receivers[0] : receivers[receivers.length - 1];
  return anchor.x + cover2CornerLeverageOffset(anchor.x, side);
}

function chooseSafetyThreat(candidates: Threat[], side: Side): Threat | null {
  if (candidates.length === 0) return null;

  return [...candidates].sort((a, b) => {
    const depthDifference = a.position.y - b.position.y;
    if (Math.abs(depthDifference) > MOVEMENT_EPSILON) return depthDifference;
    return side === "left"
      ? b.position.x - a.position.x
      : a.position.x - b.position.x;
  })[0];
}

function threatOrderIndex(id: ThreatId): number {
  return THREAT_ORDER.indexOf(id);
}

function sortThreatsBySnapAlignment(threats: Threat[]): Threat[] {
  return [...threats].sort((a, b) => {
    const xDifference = a.position.x - b.position.x;
    if (Math.abs(xDifference) > MOVEMENT_EPSILON) return xDifference;
    return threatOrderIndex(a.id) - threatOrderIndex(b.id);
  });
}

function baseFrame0Alignment(
  offense: Record<PlayerId, Point>,
): Record<DefenderId, DefenderState> {
  const cornerY = depthToY(SHALLOW_HOME_DEPTH);
  const safetyY = depthToY(SAFETY_HOME_DEPTH);
  const blitzerY = depthToY(BLITZER_START_DEPTH);

  return {
    LC: makeCorner("LC", sideHomeX("left", "corner"), cornerY, []),
    RC: makeCorner("RC", sideHomeX("right", "corner"), cornerY, []),
    LS: makeSafety("LS", sideHomeX("left", "safety"), safetyY, []),
    RS: makeSafety("RS", sideHomeX("right", "safety"), safetyY, []),
    B: makeBlitzer(offense.C.x, blitzerY),
  };
}
// When the receivers occupy no more than half the field width, slide the whole
// Cover 2 shell so the corners bookend the receiver group and the safeties/blitzer
// fill the middle. Each corner stays 5 yards outside the outermost receiver and is
// clamped to its own half of the field so the defense cannot completely abandon one
// side before the snap.
function compactFrame0Alignment(
  offense: Record<PlayerId, Point>,
): Record<DefenderId, DefenderState> {
  const receiverXs = (["X", "Y", "Z", "C"] as const).map((id) => offense[id].x);
  const minX = Math.min(...receiverXs);
  const maxX = Math.max(...receiverXs);
  const padding = PLAYER_RADIUS;

  const cornerY = depthToY(SHALLOW_HOME_DEPTH);
  const safetyY = depthToY(SAFETY_HOME_DEPTH);
  const blitzerY = depthToY(BLITZER_START_DEPTH);

  const leftX = clampPoint({
    x: minX - COMPACT_ALIGNMENT_PADDING_YARDS * YARD_IN_PIXELS,
    y: cornerY,
  }).x;
  const rightX = clampPoint({
    x: maxX + COMPACT_ALIGNMENT_PADDING_YARDS * YARD_IN_PIXELS,
    y: cornerY,
  }).x;
  const clampedLeftX = Math.min(Math.max(leftX, padding), FIELD_MIDDLE_X);
  const clampedRightX = Math.max(
    Math.min(rightX, FIELD_SIZE - padding),
    FIELD_MIDDLE_X,
  );

  const width = clampedRightX - clampedLeftX;
  return {
    LC: makeCorner("LC", clampedLeftX, cornerY, []),
    RC: makeCorner("RC", clampedRightX, cornerY, []),
    LS: makeSafety("LS", clampedLeftX + width / 3, safetyY, []),
    RS: makeSafety("RS", clampedLeftX + (2 * width) / 3, safetyY, []),
    B: makeBlitzer((clampedLeftX + clampedRightX) / 2, blitzerY),
  };
}

function initialZoneAlignment(
  coverage: "cover-2" | "cover-1" | "cover-3",
  offense: Record<PlayerId, Point>,
): Record<DefenderId, DefenderState> {
  const base = baseFrame0Alignment(offense);
  const compact = compactFrame0Alignment(offense);
  const bunched = isFrame0Bunched(offense);

  if (bunched) {
    if (coverage === "cover-2") return compact;
    return {
      ...base,
      LC: compact.LC,
      RC: compact.RC,
      LS: compact.LS,
      RS: compact.RS,
    };
  }

  return {
    ...base,
    LC: makeCorner(
      "LC",
      cover2Frame0CornerX(offense, "left"),
      base.LC.position.y,
      [],
    ),
    RC: makeCorner(
      "RC",
      cover2Frame0CornerX(offense, "right"),
      base.RC.position.y,
      [],
    ),
  };
}

function makeCorner(
  id: "LC" | "RC",
  x: number,
  y: number,
  assignment: PlayerId[],
): DefenderState {
  return {
    id,
    position: clampPoint({ x, y }, PLAYER_RADIUS),
    assignment,
    hasQuarterbackContact: false,
  };
}

function makeSafety(
  id: "LS" | "RS",
  x: number,
  y: number,
  assignment: PlayerId[],
): DefenderState {
  return {
    id,
    position: { x, y },
    assignment,
    hasQuarterbackContact: false,
  };
}

function makeBlitzer(x: number, y: number): DefenderState {
  return {
    id: "B",
    position: { x, y },
    assignment: ["Q"],
    hasQuarterbackContact: false,
  };
}

const ZONE_BOX_MARGIN_PIXELS = 10;
const ZONE_BOX_GAP_PIXELS = 8;
const SHALLOW_DEEP_BOUNDARY_YARDS = 8;
const COVER2_SAFETY_SIDELINE_DEPTH_YARDS = 13;
const COVER1_SAFETY_SIDELINE_DEPTH_YARDS = 15;

type ZoneKind = "shallow" | "deep";
type ZoneSpan =
  | { type: "lane"; lane: "left" | "middle" | "right" }
  | { type: "half"; half: "left" | "right" }
  | { type: "invert-shallow"; side: Side }
  | { type: "percent"; start: number; width: number }
  | { type: "full" };

interface ZoneResponsibility {
  id: DefenderId;
  kind: ZoneKind;
  span: ZoneSpan;
  fullDepth?: boolean;
}

function coverageZoneResponsibilities(
  coverage: CoverageId,
  offense?: Record<PlayerId, Point>,
): ZoneResponsibility[] {
  const shallowRow: ZoneResponsibility[] = [
    { id: "LC", kind: "shallow", span: { type: "lane", lane: "left" } },
    { id: "B", kind: "shallow", span: { type: "lane", lane: "middle" } },
    { id: "RC", kind: "shallow", span: { type: "lane", lane: "right" } },
  ];

  if (isCover2Coverage(coverage)) {
    const leftMode = cover2SideMode(coverage, "left", offense);
    const rightMode = cover2SideMode(coverage, "right", offense);
    return [
      leftMode === "invert"
        ? { id: "LC", kind: "deep", span: { type: "half", half: "left" } }
        : { id: "LC", kind: "shallow", span: { type: "lane", lane: "left" } },
      rightMode === "invert"
        ? { id: "RC", kind: "deep", span: { type: "half", half: "right" } }
        : { id: "RC", kind: "shallow", span: { type: "lane", lane: "right" } },
      leftMode === "invert"
        ? { id: "LS", kind: "shallow", span: { type: "invert-shallow", side: "left" } }
        : { id: "LS", kind: "deep", span: { type: "half", half: "left" } },
      rightMode === "invert"
        ? { id: "RS", kind: "shallow", span: { type: "invert-shallow", side: "right" } }
        : { id: "RS", kind: "deep", span: { type: "half", half: "right" } },
    ];
  }

  if (coverage === "cover-3") {
    return [
      {
        id: "LC",
        kind: "deep",
        span: { type: "percent", start: 0, width: COVER3_CORNER_ZONE_WIDTH },
        fullDepth: true,
      },
      {
        id: "RC",
        kind: "deep",
        span: {
          type: "percent",
          start: 1 - COVER3_CORNER_ZONE_WIDTH,
          width: COVER3_CORNER_ZONE_WIDTH,
        },
        fullDepth: true,
      },
      {
        id: "LS",
        kind: "deep",
        span: {
          type: "percent",
          start: COVER3_CORNER_ZONE_WIDTH,
          width: COVER3_SAFETY_ZONE_WIDTH,
        },
      },
      {
        id: "RS",
        kind: "shallow",
        span: {
          type: "percent",
          start: COVER3_CORNER_ZONE_WIDTH,
          width: COVER3_SAFETY_ZONE_WIDTH,
        },
      },
    ];
  }

  if (coverage === "cover-1" && offense) {
    const weakSafetyId: "LS" | "RS" =
      determineWeakSide(offense) === "left" ? "LS" : "RS";
    const deepSafetyId: "LS" | "RS" = weakSafetyId === "LS" ? "RS" : "LS";
    return [
      { id: "LC", kind: "shallow", span: { type: "lane", lane: "left" } },
      { id: weakSafetyId, kind: "shallow", span: { type: "lane", lane: "middle" } },
      { id: "RC", kind: "shallow", span: { type: "lane", lane: "right" } },
      { id: deepSafetyId, kind: "deep", span: { type: "full" } },
    ];
  }

  return [
    ...shallowRow,
    { id: "LS", kind: "deep", span: { type: "full" } },
  ];
}

function horizontalSpanPixels(span: ZoneSpan): { x: number; width: number } {
  const margin = ZONE_BOX_MARGIN_PIXELS;
  const gap = ZONE_BOX_GAP_PIXELS;
  const leftThird = FIELD_SIZE / 3;
  const rightThird = (2 * FIELD_SIZE) / 3;

  switch (span.type) {
    case "lane": {
      if (span.lane === "left") {
        return { x: margin, width: leftThird - margin - gap / 2 };
      }
      if (span.lane === "middle") {
        return {
          x: leftThird + gap / 2,
          width: rightThird - leftThird - gap,
        };
      }
      return {
        x: rightThird + gap / 2,
        width: FIELD_SIZE - margin - rightThird - gap / 2,
      };
    }
    case "half": {
      if (span.half === "left") {
        return { x: margin, width: FIELD_MIDDLE_X - margin - gap / 2 };
      }
      return {
        x: FIELD_MIDDLE_X + gap / 2,
        width: FIELD_SIZE - FIELD_MIDDLE_X - margin - gap / 2,
      };
    }
    case "invert-shallow": {
      if (span.side === "left") {
        const x = FIELD_SIZE / 6;
        return {
          x,
          width: FIELD_MIDDLE_X - x - gap / 2,
        };
      }
      return {
        x: FIELD_MIDDLE_X + gap / 2,
        width: (FIELD_SIZE * 5) / 6 - FIELD_MIDDLE_X - gap / 2,
      };
    }
    case "percent": {
      return {
        x: FIELD_SIZE * span.start + margin,
        width: FIELD_SIZE * span.width - margin * 2,
      };
    }
    case "full":
    default: {
      return { x: margin, width: FIELD_SIZE - margin * 2 };
    }
  }
}

function deepHalfZoneBox(id: DefenderId, half: "left" | "right"): ZoneBox {
  const margin = ZONE_BOX_MARGIN_PIXELS;
  const gap = ZONE_BOX_GAP_PIXELS;
  const shallowTop = depthToY(SHALLOW_DEEP_BOUNDARY_YARDS);
  const sidelineY = depthToY(COVER2_SAFETY_SIDELINE_DEPTH_YARDS);
  const deepBottom = shallowTop - gap;

  if (half === "left") {
    const centerX = FIELD_MIDDLE_X - gap / 2;
    const points = [
      { x: margin, y: margin },
      { x: centerX, y: margin },
      { x: centerX, y: deepBottom },
      { x: FIELD_SIZE / 6, y: deepBottom },
      { x: margin, y: sidelineY },
    ];

    return {
      id,
      x: margin,
      y: margin,
      width: centerX - margin,
      height: deepBottom - margin,
      kind: "deep",
      points,
    };
  }

  const sidelineX = FIELD_SIZE - margin;
  const centerX = FIELD_MIDDLE_X + gap / 2;
  const points = [
    { x: centerX, y: margin },
    { x: sidelineX, y: margin },
    { x: sidelineX, y: sidelineY },
    { x: (FIELD_SIZE * 5) / 6, y: deepBottom },
    { x: centerX, y: deepBottom },
  ];

  return {
    id,
    x: centerX,
    y: margin,
    width: sidelineX - centerX,
    height: deepBottom - margin,
    kind: "deep",
    points,
  };
}

function invertDeepHalfZoneBox(id: DefenderId, half: "left" | "right"): ZoneBox {
  const margin = ZONE_BOX_MARGIN_PIXELS;
  const gap = ZONE_BOX_GAP_PIXELS;
  const shallowTop = depthToY(SHALLOW_DEEP_BOUNDARY_YARDS);
  const seamY = depthToY(COVER2_SAFETY_SIDELINE_DEPTH_YARDS);
  const deepBottom = shallowTop - gap;

  if (half === "left") {
    const centerX = FIELD_MIDDLE_X - gap / 2;
    const points = [
      { x: margin, y: margin },
      { x: centerX, y: margin },
      { x: centerX, y: seamY },
      { x: FIELD_SIZE / 3, y: deepBottom },
      { x: margin, y: deepBottom },
    ];

    return {
      id,
      x: margin,
      y: margin,
      width: centerX - margin,
      height: deepBottom - margin,
      kind: "deep",
      points,
    };
  }

  const sidelineX = FIELD_SIZE - margin;
  const centerX = FIELD_MIDDLE_X + gap / 2;
  const points = [
    { x: centerX, y: margin },
    { x: sidelineX, y: margin },
    { x: sidelineX, y: deepBottom },
    { x: (FIELD_SIZE * 2) / 3, y: deepBottom },
    { x: centerX, y: seamY },
  ];

  return {
    id,
    x: centerX,
    y: margin,
    width: sidelineX - centerX,
    height: deepBottom - margin,
    kind: "deep",
    points,
  };
}

function zoneBoxForResponsibility(
  responsibility: ZoneResponsibility,
): ZoneBox {
  const { x, width } = horizontalSpanPixels(responsibility.span);
  const margin = ZONE_BOX_MARGIN_PIXELS;
  const gap = ZONE_BOX_GAP_PIXELS;
  const shallowTop = depthToY(
    responsibility.span.type === "percent"
      ? COVER3_ZONE_BOUNDARY_YARDS
      : SHALLOW_DEEP_BOUNDARY_YARDS,
  );
  const shallowBottom = LINE_OF_SCRIMMAGE - gap;

  if (responsibility.kind === "shallow") {
    return {
      id: responsibility.id,
      x,
      y: shallowTop,
      width,
      height: Math.max(0, shallowBottom - shallowTop),
      kind: "shallow",
    };
  }

  if (
    responsibility.span.type === "half" &&
    responsibility.span.half === "left"
  ) {
    if (responsibility.id === "LC") {
      return invertDeepHalfZoneBox(responsibility.id, "left");
    }
    return deepHalfZoneBox(responsibility.id, "left");
  }

  if (
    responsibility.span.type === "half" &&
    responsibility.span.half === "right"
  ) {
    if (responsibility.id === "RC") {
      return invertDeepHalfZoneBox(responsibility.id, "right");
    }
    return deepHalfZoneBox(responsibility.id, "right");
  }

  if (responsibility.kind === "deep" && responsibility.span.type === "full") {
    const sidelineY = depthToY(COVER1_SAFETY_SIDELINE_DEPTH_YARDS);
    const deepBottom = shallowTop - gap;
    const points = [
      { x: margin, y: margin },
      { x: FIELD_SIZE - margin, y: margin },
      { x: FIELD_SIZE - margin, y: sidelineY },
      { x: FIELD_SIZE * 0.75, y: deepBottom },
      { x: FIELD_SIZE * 0.25, y: deepBottom },
      { x: margin, y: sidelineY },
    ];

    return {
      id: responsibility.id,
      x: margin,
      y: margin,
      width: FIELD_SIZE - margin * 2,
      height: deepBottom - margin,
      kind: "deep",
      points,
    };
  }

  return {
    id: responsibility.id,
    x,
    y: margin,
    width,
    height: Math.max(
      0,
      (responsibility.fullDepth ? LINE_OF_SCRIMMAGE : shallowTop) -
        gap -
        margin,
    ),
    kind: "deep",
  };
}

function computeCoverageZoneBoxes(
  coverage: CoverageId,
  offense?: Record<PlayerId, Point>,
): ZoneBox[] {
  return coverageZoneResponsibilities(coverage, offense).map(zoneBoxForResponsibility);
}

function initialDefenders(
  coverage: CoverageId,
  offense: Record<PlayerId, Point>,
  editor: EditorState,
): Record<DefenderId, DefenderState> {
  const threats = coverageEligibleThreats(offense, editor, 0, true);
  const snapOffense = offensiveFrame(editor, 0);
  const alignment = initialZoneAlignment(
    isCover2Coverage(coverage) ? "cover-2" : coverage,
    offense,
  );

  const left = isCover2Coverage(coverage)
    ? cover2ModeCoverageThreats(
        cover2SideMode(coverage, "left", snapOffense),
        threats,
        "left",
      )
    : coverageThreats(threats, "left");
  const right = isCover2Coverage(coverage)
    ? cover2ModeCoverageThreats(
        cover2SideMode(coverage, "right", snapOffense),
        threats,
        "right",
      )
    : coverageThreats(threats, "right");

  return {
    LC: { ...alignment.LC, assignment: left.corner.map((threat) => threat.id) },
    RC: {
      ...alignment.RC,
      assignment: right.corner.map((threat) => threat.id),
    },
    LS: {
      ...alignment.LS,
      assignment: Array.isArray(left.safety)
        ? left.safety.map((threat) => threat.id)
        : left.safety
          ? [left.safety.id]
          : [],
    },
    RS: {
      ...alignment.RS,
      assignment: Array.isArray(right.safety)
        ? right.safety.map((threat) => threat.id)
        : right.safety
          ? [right.safety.id]
          : [],
    },
    B: { ...alignment.B, assignment: [primaryBlitzerTargetId(editor, 0)] },
  };
}

function initialManDefenders(
  offense: Record<PlayerId, Point>,
  editor?: EditorState,
): Record<DefenderId, DefenderState> {
  const alignment = initialZoneAlignment("cover-2", offense);
  const threats = editor
    ? sortThreatsBySnapAlignment(
        coverageEligibleThreats(offense, editor, 0, true),
      )
    : sortThreatsBySnapAlignment(
        (["X", "Y", "C", "Z"] as const).map((id) => ({
          id,
          position: offense[id],
        })),
      );

  return {
    LC: { ...alignment.LC, assignment: threats[0] ? [threats[0].id] : [] },
    LS: { ...alignment.LS, assignment: threats[1] ? [threats[1].id] : [] },
    RS: { ...alignment.RS, assignment: threats[2] ? [threats[2].id] : [] },
    RC: { ...alignment.RC, assignment: threats[3] ? [threats[3].id] : [] },
    B: {
      ...alignment.B,
      assignment: [editor ? primaryBlitzerTargetId(editor, 0) : "Q"],
    },
  };
}

function reassignIneligibleManTargets(
  defenders: Record<DefenderId, DefenderState>,
  eligibleThreats: Threat[],
): Record<DefenderId, DefenderState> {
  const eligibleIds = eligibleThreats.map((threat) => threat.id);
  const eligible = new Set<ThreatId>(eligibleIds);
  const next = { ...defenders };
  const used = new Set<ThreatId>();

  for (const defenderId of MAN_COVERAGE_DEFENDER_IDS) {
    const assigned = next[defenderId].assignment[0] as ThreatId | undefined;
    if (assigned && eligible.has(assigned)) {
      used.add(assigned);
      continue;
    }
    next[defenderId] = { ...next[defenderId], assignment: [] };
  }

  const unassigned = eligibleIds.filter((id) => !used.has(id));
  for (const defenderId of MAN_COVERAGE_DEFENDER_IDS) {
    if (next[defenderId].assignment.length > 0) continue;
    const targetId = unassigned.shift();
    if (!targetId) break;
    next[defenderId] = { ...next[defenderId], assignment: [targetId] };
  }

  return next;
}

function isTwoPlusDoubleBlitz(editor: EditorState): boolean {
  return (
    (editor.setup.snapRecipient !== "Q" ||
      Boolean(editor.setup.immediatePitchTarget) ||
      editor.setup.alternateQbs.length > 0) &&
    editor.setup.twoPlusQbStrategy !== "single-blitzer"
  );
}

function qbThreatIds(editor: EditorState): PlayerId[] {
  const ids: PlayerId[] = ["Q"];
  if (editor.setup.snapRecipient !== "Q") ids.push(editor.setup.snapRecipient);
  if (
    editor.setup.immediatePitchTarget &&
    !ids.includes(editor.setup.immediatePitchTarget)
  ) {
    ids.push(editor.setup.immediatePitchTarget);
  }
  for (const id of editor.setup.alternateQbs) {
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

function sideRushers(side: Side): DefenderId[] {
  return side === "left" ? ["LC", "LS"] : ["RC", "RS"];
}

function extraBlitzTargets(
  editor: EditorState,
  primaryTarget: PlayerId,
): PlayerId[] {
  const threats = qbThreatIds(editor).filter((id) => id !== primaryTarget);
  const original = editor.setup.snapRecipient;
  return [...threats].sort((a, b) => {
    if (a === original) return -1;
    if (b === original) return 1;
    if (a === "Q") return -1;
    if (b === "Q") return 1;
    return a.localeCompare(b);
  });
}

function extraBlitzAssignments(
  editor: EditorState,
  offense: Record<PlayerId, Point>,
  primaryTarget: PlayerId,
): Partial<Record<DefenderId, PlayerId>> {
  const assignments: Partial<Record<DefenderId, PlayerId>> = {};
  const used = new Set<DefenderId>(["B"]);
  for (const targetId of extraBlitzTargets(editor, primaryTarget)) {
    const side = sideFor(offense[targetId]);
    const rusher = sideRushers(side).find((id) => !used.has(id));
    if (!rusher) continue;
    assignments[rusher] = targetId;
    used.add(rusher);
  }
  return assignments;
}

function nextExtraRusher(
  id: DefenderId,
  previous: DefenderState,
  targetId: PlayerId,
  target: Point,
  canCrossLine: boolean,
  frameYards: number,
): DefenderState {
  const legalTarget = canCrossLine
    ? target
    : { x: target.x, y: Math.min(target.y, LINE_OF_SCRIMMAGE) };
  const distance = distanceBetween(previous.position, legalTarget);
  const maximum = movementPixelsForFrame(BLITZER_STEP_YARDS, frameYards);
  const reachesTarget = canCrossLine && (previous.hasQuarterbackContact || distance <= maximum);
  return {
    id,
    position: reachesTarget
      ? clampPoint(target, PLAYER_RADIUS)
      : moveToward(previous.position, legalTarget, maximum),
    assignment: [targetId],
    hasQuarterbackContact: reachesTarget,
  };
}

function twoPlusZoneBoxes(coverageIds: DefenderId[]): ZoneBox[] {
  if (coverageIds.length <= 2) {
    return coverageIds.map((id, index) => ({
      id,
      x: index === 0 ? ZONE_BOX_MARGIN_PIXELS : FIELD_SIZE / 2 + ZONE_BOX_GAP_PIXELS / 2,
      y: ZONE_BOX_MARGIN_PIXELS,
      width: FIELD_SIZE / 2 - ZONE_BOX_MARGIN_PIXELS - ZONE_BOX_GAP_PIXELS / 2,
      height: LINE_OF_SCRIMMAGE - ZONE_BOX_MARGIN_PIXELS * 2,
      kind: "shallow",
    }));
  }

  return coverageIds.slice(0, 3).map((id, index) => ({
    id,
    x: index * (FIELD_SIZE / 3) + ZONE_BOX_MARGIN_PIXELS,
    y: ZONE_BOX_MARGIN_PIXELS,
    width: FIELD_SIZE / 3 - ZONE_BOX_MARGIN_PIXELS * 2,
    height: LINE_OF_SCRIMMAGE - ZONE_BOX_MARGIN_PIXELS * 2,
    kind: "shallow",
  }));
}

function nextTwoPlusZoneCoverage(
  id: DefenderId,
  previous: DefenderState,
  laneIndex: number,
  laneCount: number,
  threats: Threat[],
  confusingPairs: ConfusingPair[],
  frameYards: number,
): DefenderState {
  const laneLeft = (FIELD_SIZE / laneCount) * laneIndex;
  const laneRight = (FIELD_SIZE / laneCount) * (laneIndex + 1);
  const candidates = threats.filter(
    (threat) => threat.position.x >= laneLeft && threat.position.x < laneRight,
  );
  const targetThreat = candidates.sort((a, b) => b.position.y - a.position.y)[0];
  const assignment = targetThreat ? [targetThreat.id] : [];
  const target = targetThreat
    ? {
        x: targetThreat.position.x,
        y: Math.min(
          targetThreat.position.y - COVERAGE_CUSHION_YARDS * YARD_IN_PIXELS,
          LINE_OF_SCRIMMAGE - COVERAGE_CUSHION_YARDS * YARD_IN_PIXELS,
        ),
      }
    : {
        x: (laneLeft + laneRight) / 2,
        y: depthToY(SHALLOW_HOME_DEPTH),
      };
  return {
    id,
    position: defenderMoveToward(
      previous,
      target,
      assignment,
      confusingPairs,
      frameYards,
    ),
    assignment,
    hasQuarterbackContact: false,
  };
}

function twoPlusManTargets(
  editor: EditorState,
  offense: Record<PlayerId, Point>,
): Threat[] {
  const qbs = new Set(qbThreatIds(editor));
  return sortThreatsBySnapAlignment(
    (["X", "Y", "C", "Z"] as const)
      .filter((id) => !qbs.has(id))
      .map((id) => ({ id, position: offense[id] })),
  );
}

function nextTwoPlusManCoverage(
  id: DefenderId,
  previous: DefenderState,
  targetThreat: Threat | undefined,
  confusingPairs: ConfusingPair[],
  frameYards: number,
): DefenderState {
  if (!targetThreat) {
    return {
      ...previous,
      hasQuarterbackContact: false,
    };
  }
  return {
    id,
    position: defenderMoveToward(
      previous,
      targetThreat.position,
      [targetThreat.id],
      confusingPairs,
      frameYards,
    ),
    assignment: [targetThreat.id],
    hasQuarterbackContact: false,
  };
}

function generateTwoPlusQbFrames(
  editor: EditorState,
  coverage: CoverageId | "man",
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  const frames: SimulationFrame[] = [];
  const snapOffense = offensiveFrame(editor, 0);
  const snapPrimaryTarget = primaryBlitzerTargetId(editor, 0);
  const snapExtraAssignments = extraBlitzAssignments(editor, snapOffense, snapPrimaryTarget);
  const snapRusherIds = new Set<DefenderId>(["B", ...Object.keys(snapExtraAssignments) as DefenderId[]]);
  const snapCoverageIds = DEFENDER_IDS.filter((id) => !snapRusherIds.has(id));
  addPreSnapMotionFrame(
    frames,
    editor,
    coverage,
    coverage === "man" ? [] : twoPlusZoneBoxes(snapCoverageIds),
  );

  for (
    let yards = 0;
    yards <= maxYards;
    yards += SIMULATION_FRAME_YARDS
  ) {
    const step = yards / SIMULATION_STEP_YARDS;
    const offense = offensiveFrame(editor, yards);
    const primaryTarget = primaryBlitzerTargetId(editor, yards);
    const extraAssignments = extraBlitzAssignments(editor, offense, primaryTarget);
    const rusherIds = new Set<DefenderId>(["B", ...Object.keys(extraAssignments) as DefenderId[]]);
    const coverageIds = DEFENDER_IDS.filter((id) => !rusherIds.has(id));
    const zones = coverage === "man" ? [] : twoPlusZoneBoxes(coverageIds);

    if (step === 0) {
      const defenders =
        coverage === "man"
          ? initialManDefenders(offense, editor)
          : initialDefenders(coverage, offense, editor);
      defenders.B = { ...defenders.B, assignment: [primaryTarget] };
      for (const [defenderId, targetId] of Object.entries(extraAssignments) as Array<[DefenderId, PlayerId]>) {
        defenders[defenderId] = {
          ...defenders[defenderId],
          assignment: [targetId],
        };
      }
      frames.push({ step, yards, offense, defenders, zones });
      continue;
    }

    const previousFrame = frames[frames.length - 1];
    const frameYards = yards - previousFrame.yards;
    const confusingPairs = confusingPairsDuringInterval(
      editor,
      previousFrame.yards,
      yards,
    );
    const canExtraRushersCross = Boolean(editor.setup.immediatePitchTarget && yards > 0);
    const defenders: Record<DefenderId, DefenderState> = { ...previousFrame.defenders };
    defenders.B = nextPrimaryBlitzer(
      previousFrame.defenders.B,
      editor,
      offense,
      yards,
      frameYards,
    );

    for (const [defenderId, targetId] of Object.entries(extraAssignments) as Array<[DefenderId, PlayerId]>) {
      defenders[defenderId] = nextExtraRusher(
        defenderId,
        previousFrame.defenders[defenderId],
        targetId,
        offense[targetId],
        canExtraRushersCross,
        frameYards,
      );
    }

    if (coverage === "man") {
      const manTargets = twoPlusManTargets(editor, offense);
      coverageIds.forEach((defenderId, index) => {
        defenders[defenderId] = nextTwoPlusManCoverage(
          defenderId,
          previousFrame.defenders[defenderId],
          manTargets[index],
          confusingPairs,
          frameYards,
        );
      });
    } else {
      coverageIds.forEach((defenderId, index) => {
        defenders[defenderId] = nextTwoPlusZoneCoverage(
          defenderId,
          previousFrame.defenders[defenderId],
          index,
          coverageIds.length,
          coverageEligibleThreats(offense, editor, yards).filter(
            (threat) => !qbThreatIds(editor).includes(threat.id),
          ),
          confusingPairs,
          frameYards,
        );
      });
    }

    frames.push({ step, yards, offense, defenders, zones });
  }

  return frames;
}
function nextCorner(
  id: "LC" | "RC",
  previous: DefenderState,
  threats: Threat[],
  previousOffense: Record<PlayerId, Point>,
  confusingPairs: ConfusingPair[],
  frameYards: number,
  forcedThreats?: Threat[],
): DefenderState {
  const side: Side = id === "LC" ? "left" : "right";
  const coverage = cover2CoverageThreats(threats, side);
  const candidates = forcedThreats ?? coverage.corner;
  const assignment = candidates.map((threat) => threat.id);
  let target: Point = {
    x: sideHomeX(side, "corner"),
    y: depthToY(SHALLOW_HOME_DEPTH),
  };

  if (candidates.length > 0) {
    const x =
      candidates.length === 1
        ? candidates[0].position.x + insideOffset(side)
        : candidates.reduce((sum, threat) => sum + threat.position.x, 0) /
          candidates.length;
    const shallowestY = Math.max(
      ...candidates.map((threat) => threat.position.y),
    );
    let y =
      shallowestY - COVERAGE_CUSHION_YARDS * YARD_IN_PIXELS;
    const assignedReceiverStillVertical = candidates.some(
      (threat) =>
        previousOffense[threat.id].y - threat.position.y >
        MOVEMENT_EPSILON,
    );
    if (assignedReceiverStillVertical && y > previous.position.y) {
      y = previous.position.y;
    }
    target = { x, y };
  } else if (!forcedThreats) {
    const shadow = shallowestThreats(cover2CornerShadowThreats(threats, side));
    if (shadow.length > 0) {
      const x =
        shadow.length === 1
          ? shadow[0].position.x + insideOffset(side)
          : shadow.reduce((sum, threat) => sum + threat.position.x, 0) /
            shadow.length;
      const y = Math.max(
        depthToY(SHALLOW_DEEP_BOUNDARY_YARDS),
        Math.max(...shadow.map((threat) => threat.position.y)) +
          COVERAGE_CUSHION_YARDS * YARD_IN_PIXELS,
      );
      target = { x, y };
    }
  }

  return {
    id,
    position: defenderMoveToward(
      previous,
      target,
      assignment,
      confusingPairs,
      frameYards,
    ),
    assignment,
    hasQuarterbackContact: false,
  };
}

function nextSafety(
  id: "LS" | "RS",
  previous: DefenderState,
  threats: Threat[],
  confusingPairs: ConfusingPair[],
  frameYards: number,
  forcedThreats?: Threat[],
): DefenderState {
  const side: Side = id === "LS" ? "left" : "right";
  const selected = forcedThreats ?? cover2CoverageThreats(threats, side).safety;
  const assignment = selected.map((threat) => threat.id);
  let target = selected.length > 0
    ? {
        x:
          selected.reduce((sum, threat) => sum + threat.position.x, 0) /
          selected.length,
        y: Math.min(
          depthToY(SAFETY_HOME_DEPTH),
          Math.min(...selected.map((threat) => threat.position.y)) -
            COVERAGE_CUSHION_YARDS * YARD_IN_PIXELS,
        ),
      }
    : {
        x: sideHomeX(side, "safety"),
        y: depthToY(SAFETY_HOME_DEPTH),
      };

  if (selected.length === 0 && !forcedThreats) {
    const shallow = cover2SameHalfThreats(threats, side).filter(
      (threat) => threatDepth(threat) <= SAFETY_RELEASE_DEPTH_YARDS,
    );
    if (shallow.length > 0) {
      target = {
        x:
          shallow.reduce((sum, threat) => sum + threat.position.x, 0) /
          shallow.length,
        y: depthToY(SAFETY_HOME_DEPTH),
      };
    }
  }

  return {
    id,
    position: defenderMoveToward(
      previous,
      target,
      assignment,
      confusingPairs,
      frameYards,
    ),
    assignment,
    hasQuarterbackContact: false,
  };
}

function nextBlitzer(
  previous: DefenderState,
  targetId: PlayerId,
  target: Point,
  frameYards: number,
): DefenderState {
  const distance = distanceBetween(previous.position, target);
  const maximum = movementPixelsForFrame(BLITZER_STEP_YARDS, frameYards);
  const reachesQuarterback =
    previous.hasQuarterbackContact || distance <= maximum;
  return {
    id: "B",
    position: reachesQuarterback
      ? clampPoint(target, PLAYER_RADIUS)
      : moveToward(previous.position, target, maximum),
    assignment: [targetId],
    hasQuarterbackContact: reachesQuarterback,
  };
}

function ballCarrierAtYards(editor: EditorState, yards: number): SnapRecipientId {
  return editor.setup.immediatePitchTarget && yards > 0
    ? editor.setup.immediatePitchTarget
    : editor.setup.snapRecipient;
}

function primaryBlitzerTargetId(editor: EditorState, yards: number): PlayerId {
  if (editor.setup.twoPlusQbStrategy === "blitz-main-qb") return "Q";
  if (editor.setup.twoPlusQbStrategy === "blitz-original-qb") {
    return yards <= 5 ? ballCarrierAtYards(editor, yards) : ballCarrierAtYards(editor, 5);
  }
  return ballCarrierAtYards(editor, yards);
}

function nextPrimaryBlitzer(
  previous: DefenderState,
  editor: EditorState,
  offense: Record<PlayerId, Point>,
  yards: number,
  frameYards: number,
): DefenderState {
  const targetId = primaryBlitzerTargetId(editor, yards);
  return nextBlitzer(previous, targetId, offense[targetId], frameYards);
}

function manTarget(
  offense: Record<PlayerId, Point>,
  previous: DefenderState,
): ThreatId | null {
  const assigned = previous.assignment[0];
  if (!assigned) return null;
  if (!(assigned in offense)) {
    throw new Error(`Unknown man coverage target: ${assigned}`);
  }
  return assigned as ThreatId;
}

function shouldLockManReceiver(yards: number, target: Threat): boolean {
  return yards > MAN_CORNER_SOFT_PHASE_YARDS || threatDepth(target) > MAN_CUSHION_DEPTH_YARDS;
}

function nextManCorner(
  id: "LC" | "RC",
  previous: DefenderState,
  offense: Record<PlayerId, Point>,
  yards: number,
  confusingPairs: ConfusingPair[],
  frameYards: number,
): DefenderState {
  const targetId = manTarget(offense, previous);
  if (!targetId) return { ...previous, id, hasQuarterbackContact: false };

  const targetThreat: Threat = { id: targetId, position: offense[targetId] };
  const target = shouldLockManReceiver(yards, targetThreat)
    ? targetThreat.position
    : {
        x: targetThreat.position.x,
        y: depthToY(MAN_CUSHION_DEPTH_YARDS),
      };

  return {
    id,
    position: defenderMoveToward(
      previous,
      target,
      [targetId],
      confusingPairs,
      frameYards,
    ),
    assignment: [targetId],
    hasQuarterbackContact: false,
  };
}

function nextManSafety(
  id: "LS" | "RS",
  previous: DefenderState,
  offense: Record<PlayerId, Point>,
  confusingPairs: ConfusingPair[],
  frameYards: number,
): DefenderState {
  const targetId = manTarget(offense, previous);
  if (!targetId) return { ...previous, id, hasQuarterbackContact: false };

  const targetThreat: Threat = { id: targetId, position: offense[targetId] };
  const locked = threatDepth(targetThreat) > MAN_CUSHION_DEPTH_YARDS;
  const target = locked
    ? targetThreat.position
    : {
        x: targetThreat.position.x,
        y: depthToY(MAN_CUSHION_DEPTH_YARDS),
      };

  return {
    id,
    position: defenderMoveToward(
      previous,
      target,
      [targetId],
      confusingPairs,
      frameYards,
      locked ? DEFENDER_BASE_MOVEMENT_YARDS : MAN_SAFETY_CREEP_STEP_YARDS,
    ),
    assignment: [targetId],
    hasQuarterbackContact: false,
  };
}

function offensiveFrame(
  editor: EditorState,
  yards: number,
): Record<PlayerId, Point> {
  if (yards < 0) {
    const progress = Math.max(
      0,
      Math.min(1, (yards - PRE_SNAP_MOTION_YARDS) / -PRE_SNAP_MOTION_YARDS),
    );
    return Object.fromEntries(
      (["X", "Y", "C", "Z", "Q"] as PlayerId[]).map((id) => {
        const start = editor.players[id].position;
        const end = playerSnapPosition(editor, id);
        return [id, interpolatePoint(start, end, progress)];
      }),
    ) as Record<PlayerId, Point>;
  }

  const yardInPixels =
    fieldLayoutForContext(editor.context).gridStepY / SIMULATION_STEP_YARDS;
  const distance = yards * yardInPixels;
  return Object.fromEntries(
    (["X", "Y", "C", "Z", "Q"] as PlayerId[]).map((id) => [
      id,
      sampleRouteAtDistance(
        editor.routes[id],
        distance -
          (editor.routes[id]?.delayedStart ? DELAY_START_YARDS * yardInPixels : 0),
        playerSnapPosition(editor, id),
      ),
    ]),
  ) as Record<PlayerId, Point>;
}

function playerSnapPosition(editor: EditorState, playerId: PlayerId): Point {
  if (playerId === "C") return editor.players.C.position;
  return (
    editor.setup.motions[playerId as MotionPlayerId] ??
    editor.players[playerId].position
  );
}

function interpolatePoint(start: Point, end: Point, progress: number): Point {
  return {
    x: start.x + (end.x - start.x) * progress,
    y: start.y + (end.y - start.y) * progress,
  };
}

export function getSimulationFrameAtYards(
  editor: EditorState,
  frames: SimulationFrame[],
  requestedYards: number,
): SimulationFrame {
  if (frames.length === 0) {
    throw new Error("At least one simulation frame is required.");
  }

  const yards = Math.max(
    frames[0].yards,
    Math.min(requestedYards, frames[frames.length - 1].yards),
  );
  let lowerIndex = 0;
  for (let index = 0; index < frames.length; index += 1) {
    if (frames[index].yards <= yards) lowerIndex = index;
  }
  const upperIndex = Math.min(lowerIndex + 1, frames.length - 1);
  const lower = frames[lowerIndex];
  const upper = frames[upperIndex];
  const progress =
    lowerIndex === upperIndex
      ? 0
      : (yards - lower.yards) / (upper.yards - lower.yards);
  const offense = offensiveFrame(editor, yards);

  const defenders = Object.fromEntries(
    DEFENDER_IDS.map((id) => {
      const lowerDefender = lower.defenders[id];
      const upperDefender = upper.defenders[id];
      const hasQuarterbackContact =
        lowerDefender.hasQuarterbackContact ||
        (progress >= 1 && upperDefender.hasQuarterbackContact);
      const contactTarget = lowerDefender.assignment[0] ?? "Q";

      return [
        id,
        {
          id,
          position:
            id === "B" && lowerDefender.hasQuarterbackContact
              ? { ...offense[contactTarget] }
              : interpolatePoint(
                  lowerDefender.position,
                  upperDefender.position,
                  progress,
                ),
          assignment:
            progress < 0.5
              ? [...lowerDefender.assignment]
              : [...upperDefender.assignment],
          hasQuarterbackContact,
        },
      ];
    }),
  ) as Record<DefenderId, DefenderState>;

  return {
    step: yards / SIMULATION_STEP_YARDS,
    yards,
    offense,
    defenders,
    zones: lower.zones,
  };
}

type ZonePhase = "read" | "handoff" | "match" | "lock";
type ZoneRoleKind = "deep" | "shallow";
type ZoneRegion =
  | { type: "half"; side: Side }
  | { type: "band"; left: number; right: number }
  | { type: "third"; third: 0 | 1 | 2 }
  | { type: "middle" }
  | { type: "full" };
type ZoneDecisionMode = "landmark" | "hedge" | "cushion" | "lock" | "recovery";

interface ZoneRoleConfig {
  id: "LC" | "RC" | "LS" | "RS";
  kind: ZoneRoleKind;
  region: ZoneRegion;
  landmark: Point;
}

interface ZoneThreat extends Threat {
  previousPosition: Point;
  delta: Point;
  depth: number;
  stopped: boolean;
}

interface ScoredZoneThreat {
  threat: ZoneThreat;
  score: number;
}

interface ZoneDecision {
  defenderId: "LC" | "RC" | "LS" | "RS";
  assignment: ThreatId[];
  target: Point;
  mode: ZoneDecisionMode;
  scores: ScoredZoneThreat[];
}

function zonePhase(yards: number): ZonePhase {
  if (yards < SAFETY_RELEASE_DEPTH_YARDS) return "read";
  if (yards < ZONE_SOFT_MATCH_YARDS) return "handoff";
  if (yards < ZONE_MAN_LOCK_YARDS) return "match";
  return "lock";
}

function zoneThreats(
  offense: Record<PlayerId, Point>,
  previousOffense: Record<PlayerId, Point>,
  eligibleThreats: Threat[],
): ZoneThreat[] {
  return eligibleThreats
    .map((threat) => {
      const id = threat.id;
      const position = offense[id];
      const previousPosition = previousOffense[id];
      const depth = (LINE_OF_SCRIMMAGE - position.y) / YARD_IN_PIXELS;
      const delta = {
        x: position.x - previousPosition.x,
        y: position.y - previousPosition.y,
      };
      return {
        id,
        position,
        previousPosition,
        delta,
        depth,
        stopped: distanceBetween(position, previousPosition) <= MOVEMENT_EPSILON,
      };
    })
    .filter((threat) => threat.depth >= -2);
}

function regionCenterX(region: ZoneRegion): number {
  switch (region.type) {
    case "half":
      return sideHomeX(region.side, "safety");
    case "band":
      return (region.left + region.right) / 2;
    case "third":
      return thirdCenterX(region.third);
    case "middle":
    case "full":
      return FIELD_MIDDLE_X;
  }
}

function zoneRegionFit(threat: ZoneThreat, region: ZoneRegion): number {
  const soft = FIELD_SIZE * 0.1;
  switch (region.type) {
    case "half": {
      const edge = FIELD_MIDDLE_X;
      if (region.side === "left") {
        if (threat.position.x <= edge) return 1;
        return Math.max(0, 1 - (threat.position.x - edge) / soft);
      }
      if (threat.position.x >= edge) return 1;
      return Math.max(0, 1 - (edge - threat.position.x) / soft);
    }
    case "third": {
      const left = (FIELD_SIZE * region.third) / 3;
      const right = (FIELD_SIZE * (region.third + 1)) / 3;
      if (threat.position.x >= left && threat.position.x <= right) return 1;
      if (threat.position.x < left) {
        return Math.max(0, 1 - (left - threat.position.x) / soft);
      }
      return Math.max(0, 1 - (threat.position.x - right) / soft);
    }
    case "band":
      if (threat.position.x >= region.left && threat.position.x <= region.right) {
        return 1;
      }
      if (threat.position.x < region.left) {
        return Math.max(0, 1 - (region.left - threat.position.x) / soft);
      }
      return Math.max(0, 1 - (threat.position.x - region.right) / soft);
    case "middle": {
      const left = FIELD_SIZE / 3;
      const right = (FIELD_SIZE * 2) / 3;
      if (threat.position.x >= left && threat.position.x <= right) return 1;
      if (threat.position.x < left) {
        return Math.max(0, 1 - (left - threat.position.x) / soft);
      }
      return Math.max(0, 1 - (threat.position.x - right) / soft);
    }
    case "full":
      return 1;
  }
}

function zoneRegionEdges(region: ZoneRegion): { left: number; right: number } | null {
  switch (region.type) {
    case "half":
      return region.side === "left"
        ? { left: 0, right: FIELD_MIDDLE_X }
        : { left: FIELD_MIDDLE_X, right: FIELD_SIZE };
    case "third":
      return {
        left: (FIELD_SIZE * region.third) / 3,
        right: (FIELD_SIZE * (region.third + 1)) / 3,
      };
    case "band":
      return { left: region.left, right: region.right };
    case "middle":
      return { left: FIELD_SIZE / 3, right: (FIELD_SIZE * 2) / 3 };
    case "full":
      return null;
  }
}

function isEarlyDeepOutsideRole(
  role: ZoneRoleConfig,
  phase: ZonePhase,
): boolean {
  return (
    role.kind === "deep" &&
    (role.id === "LC" || role.id === "RC") &&
    (phase === "read" || phase === "handoff")
  );
}

function isEarlyShallowOutsideRole(
  role: ZoneRoleConfig,
  phase: ZonePhase,
): boolean {
  return (
    role.kind === "shallow" &&
    (role.id === "LC" || role.id === "RC") &&
    (phase === "read" || phase === "handoff")
  );
}

function earlyShallowOutsideEdges(
  role: ZoneRoleConfig,
): { left: number; right: number } | null {
  if (role.id === "LC") return { left: 0, right: FIELD_SIZE / 3 };
  if (role.id === "RC") return { left: (FIELD_SIZE * 2) / 3, right: FIELD_SIZE };
  return null;
}

function isLocalToEarlyDeepOutsideRole(
  role: ZoneRoleConfig,
  threat: ZoneThreat,
): boolean {
  const edges = zoneRegionEdges(role.region);
  if (!edges) return true;

  const soft = FIELD_SIZE * 0.1;
  const leftBoundary = edges.left - soft;
  const rightBoundary = edges.right + soft;
  if (threat.position.x >= leftBoundary && threat.position.x <= rightBoundary) {
    return true;
  }

  const enteredFromLeft =
    threat.previousPosition.x < leftBoundary && threat.position.x >= leftBoundary;
  const enteredFromRight =
    threat.previousPosition.x > rightBoundary && threat.position.x <= rightBoundary;
  return enteredFromLeft || enteredFromRight;
}

function isLocalToEarlyShallowOutsideRole(
  role: ZoneRoleConfig,
  threat: ZoneThreat,
): boolean {
  const edges = earlyShallowOutsideEdges(role);
  if (!edges) return true;

  const soft = FIELD_SIZE * 0.1;
  const leftBoundary = edges.left - soft;
  const rightBoundary = edges.right + soft;
  if (threat.position.x >= leftBoundary && threat.position.x <= rightBoundary) {
    return true;
  }

  const enteredFromLeft =
    threat.previousPosition.x < leftBoundary && threat.position.x >= leftBoundary;
  const enteredFromRight =
    threat.previousPosition.x > rightBoundary && threat.position.x <= rightBoundary;
  return enteredFromLeft || enteredFromRight;
}

function earlyDeepOutsideEdgeTarget(role: ZoneRoleConfig): Point | undefined {
  if (role.id !== "LC" && role.id !== "RC") return undefined;
  const edges = zoneRegionEdges(role.region);
  if (!edges) return undefined;
  return {
    x: role.id === "LC" ? edges.right : edges.left,
    y: role.landmark.y,
  };
}

function earlyShallowOutsideEdgeTarget(role: ZoneRoleConfig): Point | undefined {
  const edges = earlyShallowOutsideEdges(role);
  if (!edges) return undefined;
  return {
    x: role.id === "LC" ? edges.right : edges.left,
    y: role.landmark.y,
  };
}

function clampEarlyDeepOutsideTarget(
  role: ZoneRoleConfig,
  target: Point,
  phase: ZonePhase,
): Point {
  if (!isEarlyDeepOutsideRole(role, phase)) return target;
  const edges = zoneRegionEdges(role.region);
  if (!edges) return target;
  return {
    x:
      role.id === "LC"
        ? Math.min(target.x, edges.right)
        : Math.max(target.x, edges.left),
    y: target.y,
  };
}

function clampEarlyShallowOutsideTarget(
  role: ZoneRoleConfig,
  target: Point,
  phase: ZonePhase,
): Point {
  if (!isEarlyShallowOutsideRole(role, phase)) return target;
  const edges = earlyShallowOutsideEdges(role);
  if (!edges) return target;
  return {
    x:
      role.id === "LC"
        ? Math.min(target.x, edges.right)
        : Math.max(target.x, edges.left),
    y: target.y,
  };
}

function zoneApproachScore(threat: ZoneThreat, region: ZoneRegion): number {
  const center = regionCenterX(region);
  const previousDistance = Math.abs(threat.previousPosition.x - center);
  const currentDistance = Math.abs(threat.position.x - center);
  return Math.max(
    -1,
    Math.min(1, (previousDistance - currentDistance) / YARD_IN_PIXELS),
  );
}

function zoneReachabilityScore(defender: DefenderState, threat: ZoneThreat): number {
  const yardsAway =
    distanceBetween(defender.position, threat.position) / YARD_IN_PIXELS;
  if (yardsAway <= 3) return 1;
  if (yardsAway <= 7) return 0.75;
  if (yardsAway <= 10) return 0.35;
  return 0;
}

function zoneCushionY(kind: ZoneRoleKind, phase: ZonePhase): number {
  if (phase === "lock") return 0;
  if (phase === "match") return 0.5 * YARD_IN_PIXELS;
  if (phase === "handoff") return 1 * YARD_IN_PIXELS;
  return (kind === "deep" ? COVERAGE_CUSHION_YARDS : 1) * YARD_IN_PIXELS;
}

function zoneTargetForThreat(
  role: ZoneRoleConfig,
  threat: ZoneThreat,
  phase: ZonePhase,
): Point {
  const cushion = zoneCushionY(role.kind, phase);
  if (phase === "lock" || threat.stopped) {
    return clampEarlyShallowOutsideTarget(
      role,
      clampEarlyDeepOutsideTarget(role, threat.position, phase),
      phase,
    );
  }
  return clampEarlyShallowOutsideTarget(
    role,
    clampEarlyDeepOutsideTarget(role, {
      x: threat.position.x,
      y: threat.position.y - cushion,
    }, phase),
    phase,
  );
}

function deepObservationTarget(
  role: ZoneRoleConfig,
  target: Point,
  phase: ZonePhase,
): Point {
  if (role.kind !== "deep" || (phase !== "read" && phase !== "handoff")) {
    return target;
  }

  return {
    x: target.x,
    y: Math.min(target.y, depthToY(ZONE_SOFT_MATCH_YARDS)),
  };
}

function zoneMovementTarget(
  role: ZoneRoleConfig,
  previous: DefenderState,
  target: Point,
  phase: ZonePhase,
  yards: number,
): Point {
  if (role.kind === "shallow" && yards <= SHALLOW_HOME_DEPTH) {
    const shallowBreakDepth = depthToY(SHALLOW_HOME_DEPTH);
    if (previous.position.y < shallowBreakDepth) {
      return {
        x: previous.position.x + (target.x - previous.position.x) * 0.25,
        y: shallowBreakDepth,
      };
    }

    return {
      x: target.x,
      y: Math.min(target.y, shallowBreakDepth),
    };
  }

  return deepObservationTarget(role, target, phase);
}

function weightedTargetForThreats(
  role: ZoneRoleConfig,
  threats: ScoredZoneThreat[],
  phase: ZonePhase,
): Point {
  if (threats.length === 0) return role.landmark;
  const weighted = threats.slice(0, 2);
  const minScore = Math.min(...weighted.map((item) => item.score));
  const weights = weighted.map((item) => Math.max(1, item.score - minScore + 1));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const target = weighted.reduce(
    (target, item, index) => {
      const point = zoneTargetForThreat(role, item.threat, phase);
      return {
        x: target.x + (point.x * weights[index]) / total,
        y: target.y + (point.y * weights[index]) / total,
      };
    },
    { x: 0, y: 0 },
  );
  return target;
}

function zoneScoreThreat(
  role: ZoneRoleConfig,
  defender: DefenderState,
  threat: ZoneThreat,
  phase: ZonePhase,
  claimed: Set<ThreatId>,
  confusingPairs: ConfusingPair[],
): number {
  const fit = zoneRegionFit(threat, role.region);
  const reach = zoneReachabilityScore(defender, threat);
  const downfield = Math.max(0, -threat.delta.y / YARD_IN_PIXELS);
  const horizontalApproach = zoneApproachScore(threat, role.region);
  const isEarlyDeepRead =
    role.kind === "deep" && (phase === "read" || phase === "handoff");
  const depthScore =
    role.kind === "deep"
      ? Math.max(0, threat.depth - SAFETY_RELEASE_DEPTH_YARDS) * 3
      : Math.max(0, Math.min(threat.depth, COVER1_ZONE_CUTOFF_YARDS)) * 2;
  const tooDeepPenalty =
    role.kind === "shallow" && threat.depth > ZONE_SOFT_MATCH_YARDS ? 65 : 0;
  const undeclaredDeepPenalty =
    role.kind === "deep" &&
    threat.depth < SAFETY_RELEASE_DEPTH_YARDS &&
    downfield <= MOVEMENT_EPSILON
      ? 60
      : 0;
  const previousBonus = defender.assignment.includes(threat.id)
    ? isEarlyDeepRead
      ? 2
      : phase === "read"
      ? 5
      : 12
    : 0;
  const reachWeight = isEarlyDeepRead ? 4 : 15;
  const approachWeight = isEarlyDeepRead ? 3 : 8;
  const claimedByOtherRole =
    claimed.has(threat.id) &&
    (!defender.assignment.includes(threat.id) ||
      (role.kind === "shallow" && threat.depth >= SAFETY_RELEASE_DEPTH_YARDS));
  const claimPenalty = claimedByOtherRole
    ? phase === "handoff"
      ? 18
      : 35
    : 0;
  const confusionPenalty =
    defender.assignment.length > 0 &&
    !defender.assignment.includes(threat.id) &&
    defenderAffectedByConfusion(defender.assignment, [threat.id], confusingPairs)
      ? 25
      : 0;
  const stoppedBonus =
    threat.stopped && defender.assignment.includes(threat.id) ? 20 : 0;

  return (
    fit * 55 +
    reach * reachWeight +
    depthScore +
    downfield * (role.kind === "deep" ? 10 : 5) +
    horizontalApproach * approachWeight +
    previousBonus +
    stoppedBonus -
    claimPenalty -
    confusionPenalty -
    tooDeepPenalty -
    undeclaredDeepPenalty
  );
}

function sortedZoneScores(
  role: ZoneRoleConfig,
  defender: DefenderState,
  threats: ZoneThreat[],
  phase: ZonePhase,
  claimed: Set<ThreatId>,
  confusingPairs: ConfusingPair[],
): ScoredZoneThreat[] {
  const candidateThreats = isEarlyDeepOutsideRole(role, phase)
    ? threats.filter((threat) => isLocalToEarlyDeepOutsideRole(role, threat))
    : isEarlyShallowOutsideRole(role, phase)
    ? threats.filter((threat) => isLocalToEarlyShallowOutsideRole(role, threat))
    : threats;

  return candidateThreats
    .map((threat) => ({
      threat,
      score: zoneScoreThreat(
        role,
        defender,
        threat,
        phase,
        claimed,
        confusingPairs,
      ),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      const scoreDifference = b.score - a.score;
      if (Math.abs(scoreDifference) > MOVEMENT_EPSILON) return scoreDifference;
      return a.threat.position.y - b.threat.position.y;
    });
}

function zoneLockGap(phase: ZonePhase): number {
  if (phase === "read") return 22;
  if (phase === "handoff") return 16;
  if (phase === "match") return 10;
  return 4;
}

function zonePreviousThreatDepth(threat: ZoneThreat): number {
  return (LINE_OF_SCRIMMAGE - threat.previousPosition.y) / YARD_IN_PIXELS;
}

function shouldContinueDeepMatchThreat(
  role: ZoneRoleConfig,
  previousThreat: ZoneThreat | undefined,
  scores: ScoredZoneThreat[],
  phase: ZonePhase,
  claimed: Set<ThreatId>,
): boolean {
  if (!previousThreat || role.kind !== "deep" || phase !== "match") return false;
  const isCarriedRelease =
    zonePreviousThreatDepth(previousThreat) >= SAFETY_RELEASE_DEPTH_YARDS ||
    (previousThreat.depth >= ZONE_EXCHANGE_MIN_CLAIM_DEPTH_YARDS &&
      previousThreat.delta.y > MOVEMENT_EPSILON);
  if (!isCarriedRelease) {
    return false;
  }
  if (previousThreat.depth < ZONE_EXCHANGE_MIN_CLAIM_DEPTH_YARDS) return false;

  return !scores.some(
    (item) =>
      item.threat.id !== previousThreat.id &&
      item.threat.depth >= SAFETY_RELEASE_DEPTH_YARDS &&
      !claimed.has(item.threat.id),
  );
}

function zoneDecisionForRole(
  role: ZoneRoleConfig,
  previous: DefenderState,
  threats: ZoneThreat[],
  phase: ZonePhase,
  yards: number,
  claimed: Set<ThreatId>,
  confusingPairs: ConfusingPair[],
): ZoneDecision {
  const scores = sortedZoneScores(
    role,
    previous,
    threats,
    phase,
    claimed,
    confusingPairs,
  );
  const previousThreat =
    previous.assignment.length === 1
      ? threats.find((threat) => previous.assignment.includes(threat.id))
      : undefined;
  const previousStillRelevant =
    previousThreat &&
    (!claimed.has(previousThreat.id) ||
      role.kind === "deep" ||
      previousThreat.depth < SAFETY_RELEASE_DEPTH_YARDS) &&
    (role.kind === "deep" || previousThreat.depth <= COVER1_ZONE_CUTOFF_YARDS) &&
    (phase === "lock" ||
      shouldContinueDeepMatchThreat(role, previousThreat, scores, phase, claimed) ||
      (previousThreat.stopped &&
        (role.kind === "shallow" ||
          previousThreat.depth >= SAFETY_RELEASE_DEPTH_YARDS)));

  if (previousStillRelevant) {
    const target = zoneMovementTarget(
      role,
      previous,
      zoneTargetForThreat(
        role,
        previousThreat,
        previousThreat.stopped ? "lock" : phase,
      ),
      phase,
      yards,
    );
    return {
      defenderId: role.id,
      assignment: [previousThreat.id],
      target,
      mode: previousThreat.stopped || phase === "lock" ? "lock" : "cushion",
      scores,
    };
  }

  const best = scores[0];
  if (!best) {
    const edgeTarget = isEarlyDeepOutsideRole(role, phase)
      ? earlyDeepOutsideEdgeTarget(role)
      : isEarlyShallowOutsideRole(role, phase)
      ? earlyShallowOutsideEdgeTarget(role)
      : undefined;
    return {
      defenderId: role.id,
      assignment: [],
      target: edgeTarget ?? role.landmark,
      mode: "landmark",
      scores,
    };
  }

  const second = scores[1];
  const locks =
    phase === "lock" ||
    !second ||
    best.score - second.score >= zoneLockGap(phase) ||
    best.threat.stopped;
  const selected = locks ? [best] : [best, second];
  const assignment = selected
    .map((item) => item.threat.id)
    .sort((a, b) => THREAT_ORDER.indexOf(a) - THREAT_ORDER.indexOf(b));

  return {
    defenderId: role.id,
    assignment,
    target: locks
      ? zoneMovementTarget(
          role,
          previous,
          zoneTargetForThreat(role, best.threat, phase),
          phase,
          yards,
        )
      : zoneMovementTarget(
          role,
          previous,
          weightedTargetForThreats(role, selected, phase),
          phase,
          yards,
        ),
    mode: locks
      ? phase === "lock" || best.threat.stopped
        ? "lock"
        : "cushion"
      : "hedge",
    scores,
  };
}

function applyZoneDecision(
  previous: DefenderState,
  decision: ZoneDecision,
  confusingPairs: ConfusingPair[],
  frameYards: number,
): DefenderState {
  return {
    id: decision.defenderId,
    position: defenderMoveToward(
      previous,
      decision.target,
      decision.assignment,
      confusingPairs,
      frameYards,
    ),
    assignment: decision.assignment,
    hasQuarterbackContact: false,
  };
}

function zoneDecisionScoreForThreat(
  decision: ZoneDecision,
  threatId: ThreatId,
): ScoredZoneThreat | undefined {
  return decision.scores.find((item) => item.threat.id === threatId);
}

function retargetZoneDecision(
  role: ZoneRoleConfig,
  previous: DefenderState,
  decision: ZoneDecision,
  selected: ScoredZoneThreat,
  phase: ZonePhase,
  yards: number,
): ZoneDecision {
  const target = zoneMovementTarget(
    role,
    previous,
    zoneTargetForThreat(role, selected.threat, phase),
    phase,
    yards,
  );
  return {
    ...decision,
    assignment: [selected.threat.id],
    target,
    mode: phase === "lock" || selected.threat.stopped ? "lock" : "cushion",
  };
}

function balanceDeepZoneClaims(
  roles: ZoneRoleConfig[],
  previousDefenders: Record<DefenderId, DefenderState>,
  threats: ZoneThreat[],
  decisions: Map<"LC" | "RC" | "LS" | "RS", ZoneDecision>,
  phase: ZonePhase,
  yards: number,
): void {
  const deepRoles = roles.filter((role) => role.kind === "deep");
  const deepClaims = new Map<ThreatId, ZoneRoleConfig[]>();

  for (const role of deepRoles) {
    const decision = decisions.get(role.id);
    if (!decision) continue;
    for (const assignment of decision.assignment) {
      const scored = zoneDecisionScoreForThreat(decision, assignment);
      if (!scored || scored.threat.depth < ZONE_EXCHANGE_MIN_CLAIM_DEPTH_YARDS) {
        continue;
      }
      deepClaims.set(assignment, [...(deepClaims.get(assignment) ?? []), role]);
    }
  }

  const reserved = new Set<ThreatId>();
  const continuityBonus =
    yards > ZONE_SOFT_MATCH_YARDS ? ZONE_EXCHANGE_CONTINUITY_BONUS : 0;
  for (const [threatId, claimers] of deepClaims) {
    if (claimers.length === 1) {
      reserved.add(threatId);
      continue;
    }

    const previousSplit =
      yards > ZONE_SOFT_MATCH_YARDS
        ? claimers
            .map((role) => {
              const previousId = previousDefenders[role.id].assignment[0] as
                | ThreatId
                | undefined;
              const previousThreat = previousId
                ? threats.find((threat) => threat.id === previousId)
                : undefined;
              const previousScore = previousId
                ? zoneDecisionScoreForThreat(decisions.get(role.id)!, previousId) ??
                  (previousThreat
                    ? { threat: previousThreat, score: 0 }
                    : undefined)
                : undefined;
              return previousId && previousScore
                ? { role, previousId, previousScore }
                : undefined;
            })
            .filter((item): item is {
              role: ZoneRoleConfig;
              previousId: ThreatId;
              previousScore: ScoredZoneThreat;
            } => Boolean(item))
        : [];
    const previousIds = new Set(
      previousSplit.map((item) => item.previousId),
    );
    if (
      previousSplit.length === claimers.length &&
      previousIds.size === previousSplit.length &&
      previousSplit.every(
        (item) =>
          item.previousScore.threat.depth >= ZONE_EXCHANGE_MIN_CLAIM_DEPTH_YARDS,
      )
    ) {
      for (const item of previousSplit) {
        decisions.set(
          item.role.id,
          retargetZoneDecision(
            item.role,
            previousDefenders[item.role.id],
            decisions.get(item.role.id)!,
            item.previousScore,
            phase,
            yards,
          ),
        );
        reserved.add(item.previousId);
      }
      continue;
    }

    let bestSplit:
      | {
          duplicateRole: ZoneRoleConfig;
          alternateRole: ZoneRoleConfig;
          alternate: ScoredZoneThreat;
          score: number;
        }
      | undefined;

    for (const duplicateRole of claimers) {
      const duplicateScore =
        zoneDecisionScoreForThreat(decisions.get(duplicateRole.id)!, threatId)
          ?.score ?? 0;
      for (const alternateRole of claimers) {
        if (alternateRole.id === duplicateRole.id) continue;
        const alternateDecision = decisions.get(alternateRole.id)!;
        const alternate = alternateDecision.scores.find(
          (item) =>
            item.threat.id !== threatId &&
            !reserved.has(item.threat.id) &&
            item.threat.depth >= ZONE_EXCHANGE_MIN_CLAIM_DEPTH_YARDS,
        );
        if (!alternate) continue;

        const score =
          duplicateScore +
          alternate.score +
          (previousDefenders[duplicateRole.id].assignment.includes(threatId)
            ? continuityBonus
            : 0) +
          (previousDefenders[alternateRole.id].assignment.includes(
            alternate.threat.id,
          )
            ? continuityBonus
            : 0);
        if (!bestSplit || score > bestSplit.score) {
          bestSplit = { duplicateRole, alternateRole, alternate, score };
        }
      }
    }

    if (!bestSplit) {
      reserved.add(threatId);
      continue;
    }

    decisions.set(
      bestSplit.duplicateRole.id,
      retargetZoneDecision(
        bestSplit.duplicateRole,
        previousDefenders[bestSplit.duplicateRole.id],
        decisions.get(bestSplit.duplicateRole.id)!,
        zoneDecisionScoreForThreat(
          decisions.get(bestSplit.duplicateRole.id)!,
          threatId,
        )!,
        phase,
        yards,
      ),
    );
    decisions.set(
      bestSplit.alternateRole.id,
      retargetZoneDecision(
        bestSplit.alternateRole,
        previousDefenders[bestSplit.alternateRole.id],
        decisions.get(bestSplit.alternateRole.id)!,
        bestSplit.alternate,
        phase,
        yards,
      ),
    );
    reserved.add(threatId);
    reserved.add(bestSplit.alternate.threat.id);
  }
}

function applyZoneExchanges(
  roles: ZoneRoleConfig[],
  previousDefenders: Record<DefenderId, DefenderState>,
  threats: ZoneThreat[],
  decisions: Map<"LC" | "RC" | "LS" | "RS", ZoneDecision>,
  confusingPairs: ConfusingPair[],
  phase: ZonePhase,
  yards: number,
): void {
  const deepClaimed = new Set<ThreatId>();
  for (const role of roles) {
    if (role.kind !== "deep") continue;
    const decision = decisions.get(role.id);
    if (!decision) continue;
    for (const assignment of decision.assignment) {
      const threat =
        zoneDecisionScoreForThreat(decision, assignment)?.threat ??
        threats.find((item) => item.id === assignment);
      if (threat && threat.depth >= ZONE_EXCHANGE_MIN_CLAIM_DEPTH_YARDS) {
        deepClaimed.add(assignment);
      }
    }
  }

  for (const role of roles) {
    if (role.kind !== "shallow") continue;
    const decision = decisions.get(role.id);
    if (
      !decision ||
      decision.assignment.length < 2 ||
      !decision.assignment.some((id) => deepClaimed.has(id))
    ) {
      continue;
    }

    const replacement = decision.scores.find(
      (item) =>
        !deepClaimed.has(item.threat.id) &&
        item.threat.depth <= ZONE_SOFT_MATCH_YARDS &&
        !defenderAffectedByConfusion(
          decision.assignment,
          [item.threat.id],
          confusingPairs,
        ),
    );
    if (!replacement) continue;

    decisions.set(
      role.id,
      retargetZoneDecision(
        role,
        previousDefenders[role.id],
        decision,
        replacement,
        phase,
        yards,
      ),
    );
  }
}

function zoneEngineStep(
  roles: ZoneRoleConfig[],
  previousDefenders: Record<DefenderId, DefenderState>,
  offense: Record<PlayerId, Point>,
  previousOffense: Record<PlayerId, Point>,
  eligibleThreats: Threat[],
  confusingPairs: ConfusingPair[],
  frameYards: number,
  yards: number,
): Record<"LC" | "RC" | "LS" | "RS", DefenderState> {
  const phase = zonePhase(yards);
  const threats = zoneThreats(offense, previousOffense, eligibleThreats);
  const claimed = new Set<ThreatId>();
  const decisions = new Map<"LC" | "RC" | "LS" | "RS", ZoneDecision>();
  const priority = [...roles].sort((a, b) =>
    a.kind === b.kind ? 0 : a.kind === "deep" ? -1 : 1,
  );

  for (const role of priority) {
    const decision = zoneDecisionForRole(
      role,
      previousDefenders[role.id],
      threats,
      phase,
      yards,
      claimed,
      confusingPairs,
    );
    decisions.set(role.id, decision);
    const claimedAssignments =
      decision.mode === "hedge"
        ? decision.scores[0]
          ? [decision.scores[0].threat.id]
          : []
        : decision.assignment;
    for (const assignment of claimedAssignments) {
      claimed.add(assignment);
    }
  }

  balanceDeepZoneClaims(roles, previousDefenders, threats, decisions, phase, yards);
  applyZoneExchanges(
    roles,
    previousDefenders,
    threats,
    decisions,
    confusingPairs,
    phase,
    yards,
  );

  return Object.fromEntries(
    roles.map((role) => [
      role.id,
      applyZoneDecision(
        previousDefenders[role.id],
        decisions.get(role.id)!,
        confusingPairs,
        frameYards,
      ),
    ]),
  ) as Record<"LC" | "RC" | "LS" | "RS", DefenderState>;
}

function cover2ZoneRoles(
  coverage: Cover2CoverageId,
  offense: Record<PlayerId, Point>,
): ZoneRoleConfig[] {
  const leftMode = cover2SideMode(coverage, "left", offense);
  const rightMode = cover2SideMode(coverage, "right", offense);
  return [
    {
      id: "LC",
      kind: leftMode === "invert" ? "deep" : "shallow",
      region: leftMode === "invert" ? { type: "half", side: "left" } : { type: "half", side: "left" },
      landmark: {
        x: sideHomeX("left", "corner"),
        y: depthToY(leftMode === "invert" ? COVER3_CORNER_DRIFT_DEPTH_YARDS : COVER1_ZONE_CUTOFF_YARDS),
      },
    },
    {
      id: "RC",
      kind: rightMode === "invert" ? "deep" : "shallow",
      region: rightMode === "invert" ? { type: "half", side: "right" } : { type: "half", side: "right" },
      landmark: {
        x: sideHomeX("right", "corner"),
        y: depthToY(rightMode === "invert" ? COVER3_CORNER_DRIFT_DEPTH_YARDS : COVER1_ZONE_CUTOFF_YARDS),
      },
    },
    {
      id: "LS",
      kind: leftMode === "invert" ? "shallow" : "deep",
      region: leftMode === "invert"
        ? { type: "band", left: FIELD_SIZE / 6, right: FIELD_MIDDLE_X }
        : { type: "half", side: "left" },
      landmark: leftMode === "invert"
        ? cover2InvertSafetyHome("left")
        : { x: sideHomeX("left", "safety"), y: depthToY(COVER1_DEEP_SAFETY_DEPTH_YARDS) },
    },
    {
      id: "RS",
      kind: rightMode === "invert" ? "shallow" : "deep",
      region: rightMode === "invert"
        ? { type: "band", left: FIELD_MIDDLE_X, right: (FIELD_SIZE * 5) / 6 }
        : { type: "half", side: "right" },
      landmark: rightMode === "invert"
        ? cover2InvertSafetyHome("right")
        : { x: sideHomeX("right", "safety"), y: depthToY(COVER1_DEEP_SAFETY_DEPTH_YARDS) },
    },
  ];
}

function cover1ZoneRoles(offense: Record<PlayerId, Point>): ZoneRoleConfig[] {
  const weakSafetyId: "LS" | "RS" =
    determineWeakSide(offense) === "left" ? "LS" : "RS";
  const deepSafetyId: "LS" | "RS" = weakSafetyId === "LS" ? "RS" : "LS";
  return [
    {
      id: "LC",
      kind: "shallow",
      region: { type: "third", third: 0 },
      landmark: { x: thirdCenterX(0), y: depthToY(COVER1_ZONE_CUTOFF_YARDS) },
    },
    {
      id: "RC",
      kind: "shallow",
      region: { type: "third", third: 2 },
      landmark: { x: thirdCenterX(2), y: depthToY(COVER1_ZONE_CUTOFF_YARDS) },
    },
    {
      id: weakSafetyId,
      kind: "shallow",
      region: { type: "middle" },
      landmark: { x: FIELD_MIDDLE_X, y: depthToY(COVER1_ROBBER_DEPTH_YARDS) },
    },
    {
      id: deepSafetyId,
      kind: "deep",
      region: { type: "full" },
      landmark: { x: FIELD_MIDDLE_X, y: depthToY(COVER1_DEEP_SAFETY_DEPTH_YARDS) },
    },
  ];
}

function cover3ZoneRoles(): ZoneRoleConfig[] {
  return [
    {
      id: "LC",
      kind: "deep",
      region: { type: "band", left: 0, right: FIELD_SIZE * COVER3_CORNER_ZONE_WIDTH },
      landmark: {
        x: FIELD_SIZE * COVER3_CORNER_ZONE_WIDTH,
        y: depthToY(COVER3_CORNER_DRIFT_DEPTH_YARDS),
      },
    },
    {
      id: "RC",
      kind: "deep",
      region: {
        type: "band",
        left: FIELD_SIZE * (1 - COVER3_CORNER_ZONE_WIDTH),
        right: FIELD_SIZE,
      },
      landmark: {
        x: FIELD_SIZE * (1 - COVER3_CORNER_ZONE_WIDTH),
        y: depthToY(COVER3_CORNER_DRIFT_DEPTH_YARDS),
      },
    },
    {
      id: "LS",
      kind: "deep",
      region: { type: "third", third: 1 },
      landmark: { x: thirdCenterX(1), y: depthToY(COVER1_DEEP_SAFETY_DEPTH_YARDS) },
    },
    {
      id: "RS",
      kind: "shallow",
      region: { type: "middle" },
      landmark: { x: FIELD_MIDDLE_X, y: depthToY(COVER1_ROBBER_DEPTH_YARDS) },
    },
  ];
}

function generateZoneEngineFrames(
  editor: EditorState,
  coverage: CoverageId,
  rolesFor: (offense: Record<PlayerId, Point>) => ZoneRoleConfig[],
  zonesFor: (offense: Record<PlayerId, Point>) => ZoneBox[],
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  if (isTwoPlusDoubleBlitz(editor)) {
    return generateTwoPlusQbFrames(editor, coverage, maxYards);
  }
  const frames: SimulationFrame[] = [];
  const snapOffense = offensiveFrame(editor, 0);
  const zones = zonesFor(snapOffense);
  const roles = rolesFor(snapOffense);
  addPreSnapMotionFrame(frames, editor, coverage, zones);

  for (
    let yards = 0;
    yards <= maxYards;
    yards += SIMULATION_FRAME_YARDS
  ) {
    const step = yards / SIMULATION_STEP_YARDS;
    const offense = offensiveFrame(editor, yards);

    if (step === 0) {
      frames.push({
        step,
        yards,
        offense,
        defenders: initialDefenders(coverage, offense, editor),
        zones,
      });
      continue;
    }

    const previousFrame = frames[frames.length - 1];
    const frameYards = yards - previousFrame.yards;
    const threats = coverageEligibleThreats(offense, editor, yards, true);
    const confusingPairs = confusingPairsDuringInterval(
      editor,
      previousFrame.yards,
      yards,
    );
    const zoneDefenders = zoneEngineStep(
      roles,
      previousFrame.defenders,
      offense,
      previousFrame.offense,
      threats,
      confusingPairs,
      frameYards,
      yards,
    );

    frames.push({
      step,
      yards,
      offense,
      defenders: {
        ...previousFrame.defenders,
        ...zoneDefenders,
        B: nextPrimaryBlitzer(
          previousFrame.defenders.B,
          editor,
          offense,
          yards,
          frameYards,
        ),
      },
      zones: previousFrame.zones,
    });
  }

  return frames;
}

function generateCover2Frames(
  editor: EditorState,
  coverage: Cover2CoverageId,
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  return generateZoneEngineFrames(
    editor,
    coverage,
    (offense) => cover2ZoneRoles(coverage, offense),
    (offense) => computeCoverageZoneBoxes(coverage, offense),
    maxYards,
  );
}

export function generateCover2NormalFrames(
  editor: EditorState,
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  return generateCover2Frames(editor, "cover-2", maxYards);
}

export function generateCover2InvertNormalFrames(
  editor: EditorState,
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  return generateCover2Frames(editor, "cover-2-invert", maxYards);
}

export function generateCover2InvertStrongNormalFrames(
  editor: EditorState,
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  return generateCover2Frames(editor, "cover-2-invert-strong", maxYards);
}

export function generateCover2InvertWeakNormalFrames(
  editor: EditorState,
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  return generateCover2Frames(editor, "cover-2-invert-weak", maxYards);
}

export function generateManNormalFrames(
  editor: EditorState,
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  if (isTwoPlusDoubleBlitz(editor)) {
    return generateTwoPlusQbFrames(editor, "man", maxYards);
  }
  const frames: SimulationFrame[] = [];
  addPreSnapMotionFrame(frames, editor, "man", []);

  for (
    let yards = 0;
    yards <= maxYards;
    yards += SIMULATION_FRAME_YARDS
  ) {
    const step = yards / SIMULATION_STEP_YARDS;
    const offense = offensiveFrame(editor, yards);

    if (step === 0) {
      frames.push({
        step,
        yards,
        offense,
        defenders: initialManDefenders(offense, editor),
        zones: [],
      });
      continue;
    }

    const previousFrame = frames[frames.length - 1];
    const frameYards = yards - previousFrame.yards;
    const confusingPairs = confusingPairsDuringInterval(
      editor,
      previousFrame.yards,
      yards,
    );
    const previousDefenders = reassignIneligibleManTargets(
      previousFrame.defenders,
      coverageEligibleThreats(offense, editor, yards),
    );
    frames.push({
      step,
      yards,
      offense,
      defenders: {
        LC: nextManCorner(
          "LC",
          previousDefenders.LC,
          offense,
          yards,
          confusingPairs,
          frameYards,
        ),
        RC: nextManCorner(
          "RC",
          previousDefenders.RC,
          offense,
          yards,
          confusingPairs,
          frameYards,
        ),
        LS: nextManSafety(
          "LS",
          previousDefenders.LS,
          offense,
          confusingPairs,
          frameYards,
        ),
        RS: nextManSafety(
          "RS",
          previousDefenders.RS,
          offense,
          confusingPairs,
          frameYards,
        ),
        B: nextPrimaryBlitzer(
          previousFrame.defenders.B,
          editor,
          offense,
          yards,
          frameYards,
        ),
      },
      zones: [],
    });
  }

  return frames;
}

function thirdCenterX(third: 0 | 1 | 2): number {
  return (FIELD_SIZE * (2 * third + 1)) / 6;
}

function determineWeakSide(offense: Record<PlayerId, Point>): Side {
  const receiverIds = ["X", "Y", "Z"] as const;
  const leftCount = receiverIds.filter(
    (id) => sideFor(offense[id]) === "left",
  ).length;
  const rightCount = receiverIds.filter(
    (id) => sideFor(offense[id]) === "right",
  ).length;
  if (leftCount > rightCount) return "right";
  if (rightCount > leftCount) return "left";
  return sideFor(offense.Q);
}

function cover2InvertSafetyHome(side: Side): Point {
  const left = side === "left" ? FIELD_SIZE / 6 : FIELD_MIDDLE_X;
  const right = side === "left" ? FIELD_MIDDLE_X : (FIELD_SIZE * 5) / 6;
  return {
    x: (left + right) / 2,
    y: depthToY(COVER1_ROBBER_DEPTH_YARDS),
  };
}

export function generateCover1NormalFrames(
  editor: EditorState,
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  return generateZoneEngineFrames(
    editor,
    "cover-1",
    cover1ZoneRoles,
    (offense) => computeCoverageZoneBoxes("cover-1", offense),
    maxYards,
  );
}

export function generateCover3NormalFrames(
  editor: EditorState,
  maxYards = simulationMaxYards(editor),
): SimulationFrame[] {
  return generateZoneEngineFrames(
    editor,
    "cover-3",
    () => cover3ZoneRoles(),
    () => computeCoverageZoneBoxes("cover-3"),
    maxYards,
  );
}

function patBeforeGoalY(yards: number): number {
  return PAT_GOAL_LINE + yards * PAT_YARD_IN_PIXELS;
}

function patEndZoneY(yards: number): number {
  return PAT_GOAL_LINE - yards * PAT_YARD_IN_PIXELS;
}

function patBackLineY(): number {
  return patEndZoneY(PAT_BACK_LINE_END_ZONE_YARDS);
}

function patZoneTargetY(zone: ZoneBox, point: Point): number {
  return Math.max(zone.y, Math.min(zone.y + zone.height, point.y));
}

function patAssignmentTarget(zone: ZoneBox, threats: Threat[]): { target: Point; assignment: PlayerId[] } {
  const left = zone.x;
  const right = zone.x + zone.width;
  const candidates = threats.filter(
    (threat) => threat.position.x >= left && threat.position.x <= right,
  );

  if (candidates.length === 0) {
    return {
      target: { x: left + zone.width / 2, y: zone.y + zone.height / 2 },
      assignment: [],
    };
  }

  const tracked =
    zone.kind === "shallow"
      ? candidates.reduce((selected, threat) =>
          threat.position.y > selected.position.y ? threat : selected,
        )
      : candidates.reduce((selected, threat) =>
          threat.position.y < selected.position.y ? threat : selected,
        );

  return {
    target: {
      x: tracked.position.x,
      y: patZoneTargetY(zone, tracked.position),
    },
    assignment: [tracked.id],
  };
}

function initialPatDefenders(
  offense: Record<PlayerId, Point>,
  editor: EditorState,
): Record<DefenderId, DefenderState> {
  const alignment = initialDefenders("cover-2", offense, editor);
  const cornerY = patBeforeGoalY(PAT_CORNER_DEPTH_BEFORE_GOAL_YARDS);
  const safetyY = PAT_GOAL_LINE;
  const blitzerY =
    fieldLayoutForContext(editor.context).lineOfScrimmage -
    BLITZER_START_DEPTH * PAT_YARD_IN_PIXELS;

  return {
    LC: { ...alignment.LC, position: { x: alignment.LC.position.x, y: cornerY } },
    RC: { ...alignment.RC, position: { x: alignment.RC.position.x, y: cornerY } },
    LS: { ...alignment.LS, position: { x: alignment.LS.position.x, y: safetyY } },
    RS: { ...alignment.RS, position: { x: alignment.RS.position.x, y: safetyY } },
    B: makeBlitzer(offense.C.x, blitzerY),
  };
}

function patZoneBox(
  id: DefenderId,
  kind: ZoneKind,
  span: ZoneSpan,
  depth: "shallow" | "deep" | "full",
): ZoneBox {
  const { x, width } = horizontalSpanPixels(span);
  const shallowTop = patEndZoneY(PAT_SHORT_ZONE_END_ZONE_YARDS);
  const shallowBottom = patBeforeGoalY(PAT_SHORT_ZONE_BEFORE_GOAL_YARDS);
  const deepTop = patBackLineY();
  const deepBottom = shallowTop;
  const y = depth === "shallow" ? shallowTop : deepTop;
  const bottom =
    depth === "shallow"
      ? shallowBottom
      : depth === "deep"
        ? deepBottom
        : shallowBottom;

  return {
    id,
    x,
    y,
    width,
    height: Math.max(0, bottom - y),
    kind,
  };
}

function computePatZoneBoxes(
  coverage: PatZoneCoverageId,
  offense: Record<PlayerId, Point>,
): ZoneBox[] {
  if (coverage === "quarters") {
    return [
      patZoneBox("LC", "deep", { type: "percent", start: 0, width: 0.25 }, "full"),
      patZoneBox("LS", "deep", { type: "percent", start: 0.25, width: 0.25 }, "full"),
      patZoneBox("RS", "deep", { type: "percent", start: 0.5, width: 0.25 }, "full"),
      patZoneBox("RC", "deep", { type: "percent", start: 0.75, width: 0.25 }, "full"),
    ];
  }

  if (coverage === "cover-2") {
    return [
      patZoneBox("LC", "shallow", { type: "lane", lane: "left" }, "shallow"),
      patZoneBox("RC", "shallow", { type: "lane", lane: "right" }, "shallow"),
      patZoneBox("LS", "deep", { type: "half", half: "left" }, "deep"),
      patZoneBox("RS", "deep", { type: "half", half: "right" }, "deep"),
    ];
  }

  if (coverage === "cover-3") {
    return [
      patZoneBox("LC", "deep", { type: "percent", start: 0, width: 1 / 3 }, "full"),
      patZoneBox("LS", "deep", { type: "percent", start: 1 / 3, width: 1 / 3 }, "deep"),
      patZoneBox("RS", "shallow", { type: "percent", start: 1 / 3, width: 1 / 3 }, "shallow"),
      patZoneBox("RC", "deep", { type: "percent", start: 2 / 3, width: 1 / 3 }, "full"),
    ];
  }

  const weakSafetyId: "LS" | "RS" =
    determineWeakSide(offense) === "left" ? "LS" : "RS";
  const deepSafetyId: "LS" | "RS" = weakSafetyId === "LS" ? "RS" : "LS";
  return [
    patZoneBox("LC", "shallow", { type: "lane", lane: "left" }, "shallow"),
    patZoneBox(weakSafetyId, "shallow", { type: "lane", lane: "middle" }, "shallow"),
    patZoneBox("RC", "shallow", { type: "lane", lane: "right" }, "shallow"),
    patZoneBox(deepSafetyId, "deep", { type: "full" }, "deep"),
  ];
}

function addPatPreSnapMotionFrame(
  frames: SimulationFrame[],
  editor: EditorState,
  zones: ZoneBox[],
  man = false,
): void {
  if (!hasPreSnapMotion(editor)) return;

  const offense = offensiveFrame(editor, PRE_SNAP_MOTION_YARDS);
  frames.push({
    step: PRE_SNAP_MOTION_YARDS / SIMULATION_STEP_YARDS,
    yards: PRE_SNAP_MOTION_YARDS,
    offense,
    defenders: man
      ? initialPatManDefenders(offense, editor)
      : initialPatDefenders(offense, editor),
    zones,
  });
}

function generatePatZoneFrames(
  editor: EditorState,
  coverage: PatZoneCoverageId,
): SimulationFrame[] {
  const maxYards = simulationMaxYards(editor);
  const frames: SimulationFrame[] = [];
  const snapOffense = offensiveFrame(editor, 0);
  const zones = computePatZoneBoxes(coverage, snapOffense);
  addPatPreSnapMotionFrame(frames, editor, zones);

  for (let yards = 0; yards <= maxYards; yards += SIMULATION_FRAME_YARDS) {
    const step = yards / SIMULATION_STEP_YARDS;
    const offense = offensiveFrame(editor, yards);

    if (step === 0) {
      frames.push({
        step,
        yards,
        offense,
        defenders: initialPatDefenders(offense, editor),
        zones,
      });
      continue;
    }

    const previousFrame = frames[frames.length - 1];
    const frameYards = yards - previousFrame.yards;
    const threats = coverageEligibleThreats(offense, editor, yards);
    const confusingPairs = confusingPairsDuringInterval(
      editor,
      previousFrame.yards,
      yards,
    );
    const defenders = { ...previousFrame.defenders };

    for (const zone of zones) {
      const { target, assignment } = patAssignmentTarget(zone, threats);
      defenders[zone.id] = {
        ...defenders[zone.id],
        position: defenderMoveToward(
          previousFrame.defenders[zone.id],
          target,
          assignment,
          confusingPairs,
          frameYards,
        ),
        assignment,
      };
    }

    defenders.B = nextPrimaryBlitzer(
      previousFrame.defenders.B,
      editor,
      offense,
      yards,
      frameYards,
    );

    frames.push({ step, yards, offense, defenders, zones });
  }

  return frames;
}

function initialPatManDefenders(
  offense: Record<PlayerId, Point>,
  editor: EditorState,
): Record<DefenderId, DefenderState> {
  const defenders = initialManDefenders(offense, editor);
  const alignment = initialPatDefenders(offense, editor);
  return {
    LC: { ...defenders.LC, position: alignment.LC.position },
    LS: { ...defenders.LS, position: alignment.LS.position },
    RS: { ...defenders.RS, position: alignment.RS.position },
    RC: { ...defenders.RC, position: alignment.RC.position },
    B: alignment.B,
  };
}

function patManSortYards(editor: EditorState): number {
  return (
    (fieldLayoutForContext(editor.context).lineOfScrimmage -
      patBeforeGoalY(PAT_SHORT_ZONE_BEFORE_GOAL_YARDS)) /
    PAT_YARD_IN_PIXELS
  );
}

function patBunchManAssignments(
  editor: EditorState,
  offense: Record<PlayerId, Point>,
  yards: number,
): Partial<Record<ManCoverageDefenderId, ThreatId>> {
  const sorted = sortThreatsBySnapAlignment(
    coverageEligibleThreats(offense, editor, yards, true),
  );
  if (sorted.length === 0) return {};

  const left = sorted[0];
  const right = sorted[sorted.length - 1];
  const middle = sorted.slice(1, -1).sort((a, b) => {
    const yDifference = b.position.y - a.position.y;
    if (Math.abs(yDifference) > MOVEMENT_EPSILON) return yDifference;
    return a.position.x - b.position.x;
  });

  return {
    LC: left.id,
    LS: middle[0]?.id,
    RS: middle[1]?.id,
    RC: right.id,
  };
}

function nextPatManDefender(
  id: ManCoverageDefenderId,
  previous: DefenderState,
  offense: Record<PlayerId, Point>,
  assignment: ThreatId | null,
  confusingPairs: ConfusingPair[],
  frameYards: number,
): DefenderState {
  if (!assignment) return { ...previous, id, hasQuarterbackContact: false };

  const target = offense[assignment];
  return {
    id,
    position: defenderMoveToward(
      previous,
      target,
      [assignment],
      confusingPairs,
      frameYards,
    ),
    assignment: [assignment],
    hasQuarterbackContact: false,
  };
}

export function generateCover1PatFrames(editor: EditorState): SimulationFrame[] {
  return generatePatZoneFrames(editor, "cover-1");
}

export function generateCover2PatFrames(editor: EditorState): SimulationFrame[] {
  return generatePatZoneFrames(editor, "cover-2");
}

export function generateCover3PatFrames(editor: EditorState): SimulationFrame[] {
  return generatePatZoneFrames(editor, "cover-3");
}

export function generateQuartersPatFrames(editor: EditorState): SimulationFrame[] {
  return generatePatZoneFrames(editor, "quarters");
}

export function generateManPatFrames(editor: EditorState): SimulationFrame[] {
  const maxYards = simulationMaxYards(editor);
  const frames: SimulationFrame[] = [];
  const snapOffense = offensiveFrame(editor, 0);
  const bunched = isFrame0Bunched(snapOffense);
  const sortYards = patManSortYards(editor);
  addPatPreSnapMotionFrame(frames, editor, [], true);

  for (let yards = 0; yards <= maxYards; yards += SIMULATION_FRAME_YARDS) {
    const step = yards / SIMULATION_STEP_YARDS;
    const offense = offensiveFrame(editor, yards);

    if (step === 0) {
      frames.push({
        step,
        yards,
        offense,
        defenders: initialPatManDefenders(offense, editor),
        zones: [],
      });
      continue;
    }

    const previousFrame = frames[frames.length - 1];
    const frameYards = yards - previousFrame.yards;
    const confusingPairs = confusingPairsDuringInterval(
      editor,
      previousFrame.yards,
      yards,
    );
    const previousDefenders = reassignIneligibleManTargets(
      previousFrame.defenders,
      coverageEligibleThreats(offense, editor, yards),
    );
    const sortedAssignments =
      bunched && yards >= sortYards
        ? patBunchManAssignments(editor, offense, yards)
        : null;
    const assignmentFor = (id: ManCoverageDefenderId): ThreatId | null =>
      sortedAssignments?.[id] ?? manTarget(offense, previousDefenders[id]);

    frames.push({
      step,
      yards,
      offense,
      defenders: {
        LC: nextPatManDefender(
          "LC",
          previousDefenders.LC,
          offense,
          assignmentFor("LC"),
          confusingPairs,
          frameYards,
        ),
        LS: nextPatManDefender(
          "LS",
          previousDefenders.LS,
          offense,
          assignmentFor("LS"),
          confusingPairs,
          frameYards,
        ),
        RS: nextPatManDefender(
          "RS",
          previousDefenders.RS,
          offense,
          assignmentFor("RS"),
          confusingPairs,
          frameYards,
        ),
        RC: nextPatManDefender(
          "RC",
          previousDefenders.RC,
          offense,
          assignmentFor("RC"),
          confusingPairs,
          frameYards,
        ),
        B: nextPrimaryBlitzer(
          previousFrame.defenders.B,
          editor,
          offense,
          yards,
          frameYards,
        ),
      },
      zones: [],
    });
  }

  return frames;
}
