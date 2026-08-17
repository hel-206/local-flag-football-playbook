import { describe, expect, it } from "vitest";
import {
  LINE_OF_SCRIMMAGE,
  audibleAnchorForSegmentClick,
  clampPoint,
  clampOffensivePlayerPosition,
  composeAudibleRoute,
  createInitialPlayers,
  getGridPoints,
  getRouteArrowheadPoints,
  lockPointToRouteAngle,
  lockPointToRouteAngleWithinTolerance,
  MOTION_ZIG_ZAG_WIDTH,
  motionPath,
  PLAYER_RADIUS,
  routeToPath,
  snapToGrid,
  translateRoute,
} from "./editor";

describe("play editor utilities", () => {
  it("creates the expected formation with a locked center", () => {
    const players = createInitialPlayers();
    expect(players.C.locked).toBe(true);
    expect(players.C.position.x).toBe(500);
    expect(players.Q.position.y).toBeGreaterThan(players.C.position.y);
    expect(new Set(Object.values(players).map((player) => player.color)).size).toBe(5);
  });

  it("keeps player centers inside the field", () => {
    expect(clampPoint({ x: -20, y: 1100 })).toEqual({ x: 34, y: 966 });
  });

  it("stops offensive player centers at the line of scrimmage", () => {
    expect(clampOffensivePlayerPosition({ x: 500, y: 700 })).toEqual({
      x: 500,
      y: LINE_OF_SCRIMMAGE,
    });
  });

  it("uses the active PAT line of scrimmage for player drag limits", () => {
    expect(
      clampOffensivePlayerPosition(
        { x: 500, y: 400 },
        { field: "pat", patPoints: 1 },
      ),
    ).toEqual({ x: 500, y: 500 });
  });

  it("snaps points near an aligned grid dot", () => {
    const grid = getGridPoints({ x: 920, y: 799.4 });
    const target = grid[0];
    expect(snapToGrid({ x: target.x + 8, y: target.y - 6 }, grid)).toEqual(
      target,
    );
  });

  it("locks route points to the nearest 45-degree angle", () => {
    const start = { x: 80, y: 800 };
    const vertical = lockPointToRouteAngle(start, { x: 92, y: 600 });
    expect(vertical.x).toBeCloseTo(80);
    expect(Math.hypot(vertical.x - start.x, vertical.y - start.y)).toBeCloseTo(
      Math.hypot(12, -200),
    );

    const diagonal = lockPointToRouteAngle(start, { x: 245, y: 650 });
    expect(diagonal.x - start.x).toBeCloseTo(start.y - diagonal.y);
    expect(Math.hypot(diagonal.x - start.x, diagonal.y - start.y)).toBeCloseTo(
      Math.hypot(165, -150),
    );
  });

  it("only locks route points inside the requested angle tolerance", () => {
    const start = { x: 80, y: 800 };
    const nearVertical = { x: 104.37, y: 601.49 };
    const widerAngle = { x: 121.58, y: 604.37 };

    const locked = lockPointToRouteAngleWithinTolerance(start, nearVertical, 10);
    expect(locked.x).toBeCloseTo(start.x);
    expect(locked.y).toBeLessThan(start.y);

    expect(
      lockPointToRouteAngleWithinTolerance(start, widerAngle, 10),
    ).toEqual(widerAngle);
  });

  it("creates SVG paths for straight and curved segments", () => {
    const path = routeToPath([
      { start: { x: 10, y: 20 }, end: { x: 10, y: 100 } },
      {
        start: { x: 10, y: 100 },
        end: { x: 90, y: 50 },
        control: { x: 60, y: 110 },
      },
    ]);
    expect(path).toBe("M 10 20 L 10 100 Q 60 110 90 50");
  });

  it("builds an arrowhead with its base centered on a straight route endpoint", () => {
    const points = getRouteArrowheadPoints(
      [{ start: { x: 10, y: 20 }, end: { x: 50, y: 20 } }],
      6,
    );

    expect(points).toEqual([
      { x: 74, y: 20 },
      { x: 50, y: 8 },
      { x: 50, y: 32 },
    ]);
  });

  it("orients arrowheads from the quadratic endpoint tangent", () => {
    const points = getRouteArrowheadPoints(
      [
        {
          start: { x: 10, y: 20 },
          control: { x: 20, y: 20 },
          end: { x: 20, y: 60 },
        },
      ],
      6,
    );

    expect(points).toEqual([
      { x: 20, y: 84 },
      { x: 32, y: 60 },
      { x: 8, y: 60 },
    ]);
  });

  it("skips arrowheads for routes without a usable final tangent", () => {
    const points = getRouteArrowheadPoints(
      [{ start: { x: 10, y: 20 }, end: { x: 10, y: 20 } }],
      6,
    );

    expect(points).toBeNull();
  });

  it("translates all route geometry with a player", () => {
    const translated = translateRoute(
      {
        playerId: "X",
        segments: [
          {
            start: { x: 10, y: 20 },
            end: { x: 20, y: 30 },
            control: { x: 15, y: 18 },
          },
        ],
      },
      { x: 5, y: -10 },
    );
    expect(translated.segments[0]).toEqual({
      start: { x: 15, y: 10 },
      end: { x: 25, y: 20 },
      control: { x: 20, y: 8 },
    });
  });

  it("translates secondary route geometry with a player", () => {
    const translated = translateRoute(
      {
        playerId: "X",
        segments: [
          { start: { x: 10, y: 20 }, end: { x: 20, y: 30 } },
        ],
        secondary: {
          holdYards: 5,
          segments: [
            {
              start: { x: 20, y: 30 },
              end: { x: 40, y: 30 },
              control: { x: 30, y: 10 },
            },
          ],
        },
      },
      { x: 5, y: -10 },
    );

    expect(translated.secondary).toEqual({
      holdYards: 5,
      segments: [
        {
          start: { x: 25, y: 20 },
          end: { x: 45, y: 20 },
          control: { x: 35, y: 0 },
        },
      ],
    });
  });

  it("projects audible anchors onto a route segment and snaps near endpoints", () => {
    const segment = { start: { x: 80, y: 800 }, end: { x: 80, y: 400 } };

    const middle = audibleAnchorForSegmentClick(
      segment,
      0,
      { x: 95, y: 520 },
      40,
    );
    expect(middle.anchorT).toBeCloseTo(0.7);
    expect(middle.anchorPoint).toEqual({ x: 80, y: 520 });

    const snapped = audibleAnchorForSegmentClick(
      segment,
      0,
      { x: 80, y: 430 },
      40,
    );
    expect(snapped.anchorT).toBe(1);
    expect(snapped.anchorPoint).toEqual({ x: 80, y: 400 });
  });

  it("composes a simulation route through the audible branch", () => {
    const route = composeAudibleRoute({
      playerId: "Y",
      segments: [
        { start: { x: 280, y: 800 }, end: { x: 280, y: 400 } },
        { start: { x: 280, y: 400 }, end: { x: 160, y: 400 } },
      ],
      audible: {
        anchorSegmentIndex: 0,
        anchorT: 0.5,
        anchorPoint: { x: 280, y: 600 },
        segments: [
          { start: { x: 280, y: 600 }, end: { x: 420, y: 600 } },
        ],
      },
    });

    expect(route.segments).toEqual([
      { start: { x: 280, y: 800 }, end: { x: 280, y: 600 } },
      { start: { x: 280, y: 600 }, end: { x: 420, y: 600 } },
    ]);
  });

  it("creates a sharp motion path between pre-snap and snap positions", () => {
    const path = motionPath({ x: 100, y: 800 }, { x: 200, y: 700 });
    const points = path.split(" L ").map((point) => {
      const coordinates = point.replace(/^M /, "").split(" ").map(Number);
      return { x: coordinates[0], y: coordinates[1] };
    });

    expect(path.startsWith("M 100 800 L ")).toBe(true);
    expect(path.endsWith("L 200 700")).toBe(true);
    expect(MOTION_ZIG_ZAG_WIDTH).toBeCloseTo(PLAYER_RADIUS * 0.8);

    for (let index = 1; index < points.length - 1; index += 1) {
      const previous = {
        x: points[index].x - points[index - 1].x,
        y: points[index].y - points[index - 1].y,
      };
      const next = {
        x: points[index + 1].x - points[index].x,
        y: points[index + 1].y - points[index].y,
      };
      const previousLength = Math.hypot(previous.x, previous.y);
      const nextLength = Math.hypot(next.x, next.y);
      const cosine =
        (previous.x * next.x + previous.y * next.y) /
        (previousLength * nextLength);
      expect(cosine).toBeCloseTo(Math.cos(Math.PI / 3), 1);
    }
  });
});
