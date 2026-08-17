import { describe, expect, it } from "vitest";
import {
  FIELD_SIZE,
  GRID_STEP_Y,
  LINE_OF_SCRIMMAGE,
  createInitialState,
  fieldLayoutForContext,
  PAT_GOAL_LINE,
  PAT_ONE_POINT_LINE_OF_SCRIMMAGE,
  PAT_TWO_POINT_LINE_OF_SCRIMMAGE,
} from "./editor";
import {
  DEFENDER_IDS,
  PRE_SNAP_MOTION_YARDS,
  YARD_IN_PIXELS,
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
  sampleRouteAtDistance,
} from "./simulation";
import type { EditorState, PlayerRoute, Point, SimulationFrame } from "./types";

const SIDE_PAIR_MIDPOINT_THRESHOLD = FIELD_SIZE * 0.2;
const CORNER_LEVERAGE_CROSSOVER_X = FIELD_SIZE * 0.25;

function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function interpolate(start: number, end: number, ratio: number): number {
  return start + (end - start) * ratio;
}

function expectedCover2LeverageX(x: number, side: "left" | "right"): number {
  const mirroredX = side === "left" ? x : FIELD_SIZE - x;
  const direction = side === "left" ? 1 : -1;

  if (mirroredX <= CORNER_LEVERAGE_CROSSOVER_X) {
    return (
      x +
      direction *
        interpolate(2 * YARD_IN_PIXELS, 0, mirroredX / CORNER_LEVERAGE_CROSSOVER_X)
    );
  }

  return (
    x +
    direction *
      interpolate(
        0,
        -2 * YARD_IN_PIXELS,
        (mirroredX - CORNER_LEVERAGE_CROSSOVER_X) /
          (FIELD_SIZE / 2 - CORNER_LEVERAGE_CROSSOVER_X),
      )
  );
}

function expectedCompactSafetyXs(editor: EditorState): [number, number] {
  const receiverXs = (["X", "Y", "Z", "C"] as const).map(
    (id) => editor.players[id].position.x,
  );
  const minX = Math.min(...receiverXs);
  const maxX = Math.max(...receiverXs);
  const leftX = Math.max(minX - 2 * YARD_IN_PIXELS, 34);
  const rightX = Math.min(maxX + 2 * YARD_IN_PIXELS, FIELD_SIZE - 34);
  const width = rightX - leftX;
  return [leftX + width / 3, leftX + (2 * width) / 3];
}

function withRoute(
  editor: EditorState,
  route: PlayerRoute,
): EditorState {
  return {
    ...editor,
    routes: { ...editor.routes, [route.playerId]: route },
  };
}

function frameAtYards(
  editor: EditorState,
  frames: SimulationFrame[],
  yards: number,
): SimulationFrame {
  return getSimulationFrameAtYards(editor, frames, yards);
}

function singleSegmentRoute(
  editor: EditorState,
  playerId: PlayerRoute["playerId"],
  end: Point,
): PlayerRoute {
  return {
    playerId,
    segments: [
      {
        start: editor.players[playerId].position,
        end,
      },
    ],
  };
}

function coverageAssignments(frame: SimulationFrame): string[] {
  return ["LC", "LS", "RS", "RC"].flatMap(
    (id) => frame.defenders[id as "LC" | "LS" | "RS" | "RC"].assignment,
  );
}

describe("route simulation sampling", () => {
  it("samples straight routes by cumulative traveled distance", () => {
    const route: PlayerRoute = {
      playerId: "X",
      segments: [
        { start: { x: 0, y: 0 }, end: { x: 0, y: 100 } },
        { start: { x: 0, y: 100 }, end: { x: 100, y: 100 } },
      ],
    };

    expect(sampleRouteAtDistance(route, 130, { x: 5, y: 5 })).toEqual({
      x: 30,
      y: 100,
    });
  });

  it("samples quadratic curves along their arc length", () => {
    const route: PlayerRoute = {
      playerId: "C",
      segments: [
        {
          start: { x: 0, y: 0 },
          control: { x: 100, y: 200 },
          end: { x: 200, y: 0 },
        },
      ],
    };
    const halfCurveLength = (100 * Math.sqrt(5) + 50 * Math.asinh(2)) / 2;
    const point = sampleRouteAtDistance(
      route,
      halfCurveLength,
      route.segments[0].start,
    );

    expect(point.x).toBeCloseTo(100, 0);
    expect(point.y).toBeCloseTo(100, 0);
  });

  it("keeps unrouted players still and completed routes at their endpoint", () => {
    const shortRoute: PlayerRoute = {
      playerId: "X",
      segments: [
        { start: { x: 10, y: 20 }, end: { x: 30, y: 40 } },
      ],
    };

    expect(sampleRouteAtDistance(undefined, 500, { x: 8, y: 9 })).toEqual({
      x: 8,
      y: 9,
    });
    expect(sampleRouteAtDistance(shortRoute, 500, { x: 8, y: 9 })).toEqual({
      x: 30,
      y: 40,
    });
  });

  it("holds delayed-start routes stationary for three yards before movement", () => {
    const editor = createInitialState();
    const yardInPixels = YARD_IN_PIXELS;
    const start = { ...editor.players.X.position };
    const end = { x: start.x, y: start.y - 3 * yardInPixels };
    editor.routes.X = {
      playerId: "X",
      delayedStart: true,
      segments: [{ start, end }],
    };

    const frames = generateCover1NormalFrames(editor);

    expect(frameAtYards(editor, frames, 0).offense.X).toEqual(start);
    expect(frameAtYards(editor, frames, 1).offense.X).toEqual(start);
    expect(frameAtYards(editor, frames, 2).offense.X).toEqual(start);
    expect(frameAtYards(editor, frames, 3).offense.X).toEqual(start);
    expect(frameAtYards(editor, frames, 4).offense.X).toEqual({
      x: start.x,
      y: start.y - YARD_IN_PIXELS,
    });
  });

  it("holds secondary routes for five yards before the branch begins", () => {
    const editor = createInitialState();
    const yardInPixels = YARD_IN_PIXELS;
    const start = { ...editor.players.X.position };
    const mainEnd = { x: start.x, y: start.y - 4 * yardInPixels };
    editor.routes.X = {
      playerId: "X",
      segments: [{ start, end: mainEnd }],
      secondary: {
        holdYards: 5,
        segments: [
          { start: mainEnd, end: { x: mainEnd.x + 2 * yardInPixels, y: mainEnd.y } },
        ],
      },
    };

    const frames = generateCover1NormalFrames(editor);

    expect(frameAtYards(editor, frames, 0).offense.X).toEqual(start);
    expect(frameAtYards(editor, frames, 4).offense.X).toEqual(mainEnd);
    expect(frameAtYards(editor, frames, 8).offense.X).toEqual(mainEnd);
    expect(frameAtYards(editor, frames, 9).offense.X.x).toBeCloseTo(mainEnd.x);
    expect(frameAtYards(editor, frames, 9).offense.X.y).toBeCloseTo(mainEnd.y);
    expect(frameAtYards(editor, frames, 10).offense.X.x).toBeCloseTo(
      mainEnd.x + YARD_IN_PIXELS,
    );
    expect(frameAtYards(editor, frames, 10).offense.X.y).toBeCloseTo(
      mainEnd.y,
    );
  });
});

describe("PAT frame generation", () => {
  function patYard(editor: EditorState): number {
    return fieldLayoutForContext(editor.context).gridStepY / 5;
  }

  it("starts 1PT and 2PT plays on the configured redzone lines", () => {
    const onePoint = createInitialState({ field: "pat", patPoints: 1 });
    const twoPoint = createInitialState({ field: "pat", patPoints: 2 });

    expect(onePoint.players.C.position.y).toBe(PAT_ONE_POINT_LINE_OF_SCRIMMAGE);
    expect(twoPoint.players.C.position.y).toBe(PAT_TWO_POINT_LINE_OF_SCRIMMAGE);
  });

  it("allows PAT defenders to use goal-line landmarks", () => {
    const editor = createInitialState({ field: "pat", patPoints: 1 });
    const frame = generateCover2PatFrames(editor)[0];

    expect(frame.defenders.LS.position.y).toBe(PAT_GOAL_LINE);
  });

  it("starts PAT coverage defenders on goal-line disguise landmarks", () => {
    const onePoint = createInitialState({ field: "pat", patPoints: 1 });
    const twoPoint = createInitialState({ field: "pat", patPoints: 2 });
    const onePointFrame = generateCover2PatFrames(onePoint)[0];
    const twoPointFrame = generateCover2PatFrames(twoPoint)[0];

    for (const frame of [onePointFrame, twoPointFrame]) {
      const yard = patYard(onePoint);
      expect(frame.defenders.LC.position.y).toBeCloseTo(PAT_GOAL_LINE + yard);
      expect(frame.defenders.RC.position.y).toBeCloseTo(PAT_GOAL_LINE + yard);
      expect(frame.defenders.LS.position.y).toBe(PAT_GOAL_LINE);
      expect(frame.defenders.RS.position.y).toBe(PAT_GOAL_LINE);
    }
    expect(onePointFrame.defenders.B.position.y).toBeLessThan(PAT_GOAL_LINE);
    expect(twoPointFrame.defenders.B.position.y).toBeGreaterThan(PAT_GOAL_LINE);
  });

  it("runs PAT playback until the longest drawn route is complete", () => {
    const editor = createInitialState({ field: "pat", patPoints: 2 });
    const layout = fieldLayoutForContext(editor.context);
    const yardInPixels = layout.gridStepY / 5;
    const end = {
      x: editor.players.X.position.x,
      y: editor.players.X.position.y - 7 * yardInPixels,
    };
    editor.routes.X = {
      playerId: "X",
      segments: [{ start: editor.players.X.position, end }],
    };

    const frames = generateCover2PatFrames(editor);

    expect(frames[frames.length - 1].yards).toBe(7);
    expect(frames[frames.length - 1].offense.X.y).toBeCloseTo(end.y, 3);
  });

  it("anchors PAT Cover 2 zones to the goal line instead of the snap line", () => {
    const editor = createInitialState({ field: "pat", patPoints: 2 });
    const yard = patYard(editor);
    const zones = generateCover2PatFrames(editor)[0].zones;
    const shallow = zones.find((zone) => zone.id === "LC");
    const deep = zones.find((zone) => zone.id === "LS");

    expect(shallow?.kind).toBe("shallow");
    expect(shallow?.y).toBeCloseTo(PAT_GOAL_LINE - 4 * yard);
    expect(shallow?.height).toBeCloseTo(6 * yard);
    expect(deep?.kind).toBe("deep");
    expect(deep?.y).toBeCloseTo(PAT_GOAL_LINE - 10 * yard);
    expect(deep?.height).toBeCloseTo(6 * yard);
  });

  it("renders PAT Quarters as four full-depth vertical quarters", () => {
    const editor = createInitialState({ field: "pat", patPoints: 1 });
    const yard = patYard(editor);
    const zones = generateQuartersPatFrames(editor)[0].zones;

    expect(zones.map((zone) => zone.id)).toEqual(["LC", "LS", "RS", "RC"]);
    for (const zone of zones) {
      expect(zone.kind).toBe("deep");
      expect(zone.y).toBeCloseTo(PAT_GOAL_LINE - 10 * yard);
      expect(zone.height).toBeCloseTo(12 * yard);
    }
  });

  it("uses PAT goal-line zone bands for Cover 1 and Cover 3", () => {
    const editor = createInitialState({ field: "pat", patPoints: 1 });
    const yard = patYard(editor);
    const cover1 = generateCover1PatFrames(editor)[0].zones;
    const cover3 = generateCover3PatFrames(editor)[0].zones;

    expect(cover1.find((zone) => zone.kind === "shallow")?.y).toBeCloseTo(
      PAT_GOAL_LINE - 4 * yard,
    );
    expect(cover1.find((zone) => zone.kind === "deep")?.height).toBeCloseTo(
      6 * yard,
    );
    expect(cover3.find((zone) => zone.id === "LC")?.height).toBeCloseTo(
      12 * yard,
    );
    expect(cover3.find((zone) => zone.id === "RS")?.height).toBeCloseTo(
      6 * yard,
    );
  });

  it("sorts bunched PAT man assignments two yards before the goal line", () => {
    const editor = createInitialState({ field: "pat", patPoints: 2 });
    const layout = fieldLayoutForContext(editor.context);
    const yard = patYard(editor);
    const sortY = PAT_GOAL_LINE + 2 * yard;
    editor.players.X.position = { x: 360, y: layout.lineOfScrimmage };
    editor.players.Y.position = { x: 430, y: layout.lineOfScrimmage };
    editor.players.C.position = { x: 500, y: layout.lineOfScrimmage };
    editor.players.Z.position = { x: 570, y: layout.lineOfScrimmage };
    editor.routes.X = {
      playerId: "X",
      segments: [
        { start: editor.players.X.position, end: { x: 500, y: sortY } },
      ],
    };
    editor.routes.Y = {
      playerId: "Y",
      segments: [
        { start: editor.players.Y.position, end: { x: 300, y: sortY } },
      ],
    };

    const frames = generateManPatFrames(editor);
    const beforeSort = frameAtYards(editor, frames, 7);
    const atSort = frameAtYards(editor, frames, 8);

    expect(beforeSort.defenders.LC.assignment).toEqual(["X"]);
    expect(beforeSort.defenders.LS.assignment).toEqual(["Y"]);
    expect(atSort.defenders.LC.assignment).toEqual(["Y"]);
    expect(atSort.defenders.RS.assignment).toEqual(["X"]);
  });

  it("uses the same off-ball Q release rule for PAT man coverage", () => {
    const editor = createInitialState({ field: "pat", patPoints: 1 });
    const layout = fieldLayoutForContext(editor.context);
    const yard = patYard(editor);
    editor.setup.snapRecipient = "Y";
    editor.routes.Q = {
      playerId: "Q",
      segments: [
        {
          start: editor.players.Q.position,
          end: {
            x: editor.players.Q.position.x,
            y: layout.lineOfScrimmage + yard,
          },
        },
      ],
    };

    const frame = generateManPatFrames(editor)[0];

    expect(coverageAssignments(frame)).toContain("Q");
    expect(coverageAssignments(frame)).not.toContain("Y");
  });
});

describe("2+ QB simulation", () => {
  it("starts motion plays before the snap and interpolates into the snap spot", () => {
    const editor = createInitialState();
    const initial = { ...editor.players.Y.position };
    const snapSpot = { x: editor.players.C.position.x, y: editor.players.C.position.y };
    editor.setup.snapRecipient = "Y";
    editor.setup.motions.Y = snapSpot;

    const frames = generateCover2NormalFrames(editor);
    const halfway = getSimulationFrameAtYards(editor, frames, PRE_SNAP_MOTION_YARDS / 2);

    expect(frames[0].yards).toBe(PRE_SNAP_MOTION_YARDS);
    expect(frames[0].offense.Y).toEqual(initial);
    expect(frames[1].yards).toBe(0);
    expect(frames[1].offense.Y).toEqual(snapSpot);
    expect(halfway.offense.Y.x).toBeCloseTo((initial.x + snapSpot.x) / 2, 5);
    expect(halfway.offense.Y.y).toBeCloseTo((initial.y + snapSpot.y) / 2, 5);
  });

  it("single blitzer targets the direct snap recipient before the immediate pitch", () => {
    const editor = createInitialState();
    editor.setup.snapRecipient = "Y";
    editor.setup.immediatePitchTarget = "Q";
    editor.setup.twoPlusQbStrategy = "single-blitzer";

    const frames = generateCover2NormalFrames(editor);

    expect(frames[0].defenders.B.assignment).toEqual(["Y"]);
    expect(frames[1].defenders.B.assignment).toEqual(["Q"]);
  });

  it("Blitz Main QB keeps B on Q and sends the ball-side corner to the original QB", () => {
    const editor = createInitialState();
    editor.setup.snapRecipient = "Y";
    editor.setup.immediatePitchTarget = "Q";
    editor.setup.twoPlusQbStrategy = "blitz-main-qb";

    const frames = generateCover2NormalFrames(editor);

    expect(frames[1].defenders.B.assignment).toEqual(["Q"]);
    expect(frames[1].defenders.LC.assignment).toEqual(["Y"]);
    expect(frames[1].zones).toHaveLength(3);
  });

  it("Blitz Original QB tracks the first ball carrier, then locks after the immediate pitch", () => {
    const editor = createInitialState();
    editor.setup.snapRecipient = "Y";
    editor.setup.immediatePitchTarget = "Q";
    editor.setup.twoPlusQbStrategy = "blitz-original-qb";

    const frames = generateCover2NormalFrames(editor);

    expect(frames[0].defenders.B.assignment).toEqual(["Y"]);
    expect(frames[1].defenders.B.assignment).toEqual(["Q"]);
    expect(frames[1].defenders.LC.assignment).toEqual(["Y"]);
  });

  it("sends a third rusher for three-QB looks and splits coverage into halves", () => {
    const editor = createInitialState();
    editor.setup.snapRecipient = "Y";
    editor.setup.alternateQbs = ["X"];
    editor.setup.twoPlusQbStrategy = "blitz-original-qb";

    const frame = generateCover2NormalFrames(editor)[1];
    const rushers = DEFENDER_IDS.filter((id) =>
      ["X", "Y", "Q"].includes(frame.defenders[id].assignment[0] ?? ""),
    );

    expect(rushers).toContain("B");
    expect(rushers).toHaveLength(3);
    expect(frame.zones).toHaveLength(2);
  });

  it("keeps alternate QBs covered under Single Blitzer", () => {
    const editor = createInitialState();
    editor.setup.snapRecipient = "Y";
    editor.setup.alternateQbs = ["X"];
    editor.setup.twoPlusQbStrategy = "single-blitzer";

    const frame = generateCover2NormalFrames(editor)[0];

    expect(frame.defenders.B.assignment).toEqual(["Y"]);
    expect(coverageAssignments(frame)).toContain("X");
    expect(coverageAssignments(frame)).not.toContain("Y");
  });

  it("treats an immediate pitch as a two-QB pressure look for Blitz Main QB", () => {
    const editor = createInitialState();
    editor.setup.immediatePitchTarget = "Y";
    editor.setup.twoPlusQbStrategy = "blitz-main-qb";

    const frame = generateCover2NormalFrames(editor)[0];
    const rushers = DEFENDER_IDS.filter((id) =>
      ["Q", "Y"].includes(frame.defenders[id].assignment[0] ?? ""),
    );

    expect(frame.defenders.B.assignment).toEqual(["Q"]);
    expect(rushers).toContain("B");
    expect(rushers).toHaveLength(2);
    expect(frame.zones).toHaveLength(3);
  });
});

describe("Man Normal frame generation", () => {
  it("does not cover Q as a receiver when Q receives the snap", () => {
    let editor = createInitialState();
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Q", {
        x: editor.players.Q.position.x,
        y: LINE_OF_SCRIMMAGE - YARD_IN_PIXELS,
      }),
    );

    const frame = generateManNormalFrames(editor)[0];

    expect(coverageAssignments(frame)).not.toContain("Q");
    expect(frame.defenders.B.assignment).toEqual(["Q"]);
  });

  it("covers Q on a direct snap to another player when Q releases toward the line", () => {
    let editor = createInitialState();
    editor.setup.snapRecipient = "Y";
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Q", {
        x: editor.players.Q.position.x,
        y: LINE_OF_SCRIMMAGE - YARD_IN_PIXELS,
      }),
    );

    const frame = generateManNormalFrames(editor)[0];

    expect(coverageAssignments(frame)).toContain("Q");
    expect(coverageAssignments(frame)).not.toContain("Y");
    expect(frame.defenders.B.assignment).toEqual(["Y"]);
  });

  it("covers Q only after an immediate pitch makes Q an off-ball route runner", () => {
    let editor = createInitialState();
    editor.setup.immediatePitchTarget = "Y";
    editor.setup.twoPlusQbStrategy = "single-blitzer";
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Q", {
        x: editor.players.Q.position.x,
        y: LINE_OF_SCRIMMAGE - YARD_IN_PIXELS,
      }),
    );

    const frames = generateManNormalFrames(editor);

    expect(coverageAssignments(frames[0])).not.toContain("Q");
    expect(coverageAssignments(frames[1])).toContain("Q");
    expect(coverageAssignments(frames[1])).not.toContain("Y");
    expect(frames[1].defenders.B.assignment).toEqual(["Y"]);
  });

  it("does not cover a stationary off-ball Q without a route release", () => {
    const editor = createInitialState();
    editor.setup.snapRecipient = "Y";

    const frame = generateManNormalFrames(editor)[0];

    expect(coverageAssignments(frame)).not.toContain("Q");
    expect(coverageAssignments(frame)).not.toContain("Y");
  });

  it("starts with the same frame-0 positions as Cover 2 Normal", () => {
    const editor = createInitialState();
    const man = generateManNormalFrames(editor);
    const cover2 = generateCover2NormalFrames(editor);

    for (const defenderId of DEFENDER_IDS) {
      expect(man[0].defenders[defenderId].position).toEqual(
        cover2[0].defenders[defenderId].position,
      );
    }
  });

  it("matches Cover 2 frame-0 positions for compact bunch alignments", () => {
    const editor = createInitialState();
    editor.players.X.position = { x: 300, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 400, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 600, y: LINE_OF_SCRIMMAGE };

    const man = generateManNormalFrames(editor);
    const cover2 = generateCover2NormalFrames(editor);

    for (const defenderId of DEFENDER_IDS) {
      expect(man[0].defenders[defenderId].position).toEqual(
        cover2[0].defenders[defenderId].position,
      );
    }
  });

  it("assigns defenders by left-to-right snap order", () => {
    const frame = generateManNormalFrames(createInitialState())[0];

    expect(frame.defenders.LC.assignment).toEqual(["X"]);
    expect(frame.defenders.LS.assignment).toEqual(["Y"]);
    expect(frame.defenders.RS.assignment).toEqual(["C"]);
    expect(frame.defenders.RC.assignment).toEqual(["Z"]);
  });

  it("breaks snap-order ties with X, Y, C, Z priority", () => {
    const editor = createInitialState();
    editor.players.X.position = { x: 300, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 300, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 700, y: LINE_OF_SCRIMMAGE };

    const frame = generateManNormalFrames(editor)[0];

    expect(frame.defenders.LC.assignment).toEqual(["X"]);
    expect(frame.defenders.LS.assignment).toEqual(["Y"]);
  });

  it("keeps man assignments fixed when receivers cross", () => {
    let editor = createInitialState();
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "X", { x: 900, y: LINE_OF_SCRIMMAGE - GRID_STEP_Y }),
    );
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Y", { x: 80, y: LINE_OF_SCRIMMAGE - GRID_STEP_Y }),
    );

    const frames = generateManNormalFrames(editor);

    expect(frames[0].defenders.LC.assignment).toEqual(["X"]);
    expect(frames[0].defenders.LS.assignment).toEqual(["Y"]);
    expect(frames[frames.length - 1].defenders.LC.assignment).toEqual(["X"]);
    expect(frames[frames.length - 1].defenders.LS.assignment).toEqual(["Y"]);
  });

  it("keeps corners at five yards while they mirror shallow horizontal movement", () => {
    let editor = createInitialState();
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "X", { x: 280, y: LINE_OF_SCRIMMAGE }),
    );

    const frames = generateManNormalFrames(editor);
    const fiveYardDepth = LINE_OF_SCRIMMAGE - GRID_STEP_Y;
    const fiveYardFrame = frameAtYards(editor, frames, 5);
    const tenYardFrame = frameAtYards(editor, frames, 10);

    expect(fiveYardFrame.defenders.LC.position.x).toBeCloseTo(
      fiveYardFrame.offense.X.x,
      1,
    );
    expect(fiveYardFrame.defenders.LC.position.y).toBeCloseTo(fiveYardDepth, 5);
    expect(tenYardFrame.defenders.LC.position.y).toBeCloseTo(fiveYardDepth, 5);
  });

  it("has safeties creep down before locking onto receivers beyond five yards", () => {
    let editor = createInitialState();
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Y", {
        x: editor.players.Y.position.x,
        y: LINE_OF_SCRIMMAGE - GRID_STEP_Y * 2.4,
      }),
    );

    const frames = generateManNormalFrames(editor);
    const snapFrame = frameAtYards(editor, frames, 0);
    const fiveYardFrame = frameAtYards(editor, frames, 5);
    const tenYardFrame = frameAtYards(editor, frames, 10);

    expect(fiveYardFrame.defenders.LS.position.y).toBeGreaterThan(
      snapFrame.defenders.LS.position.y,
    );
    expect(tenYardFrame.defenders.LS.position.y).toBeLessThan(
      fiveYardFrame.defenders.LS.position.y,
    );
    expect(
      distance(tenYardFrame.defenders.LS.position, tenYardFrame.offense.Y),
    ).toBeLessThanOrEqual(
      distance(fiveYardFrame.defenders.LS.position, fiveYardFrame.offense.Y),
    );
  });

  it("keeps the blitzer identical to Cover 2", () => {
    const editor = createInitialState();
    const man = generateManNormalFrames(editor);
    const cover2 = generateCover2NormalFrames(editor);

    for (let index = 0; index < man.length; index += 1) {
      expect(man[index].defenders.B).toEqual(cover2[index].defenders.B);
    }
  });

  it("does not render zone boxes for man coverage", () => {
    const frames = generateManNormalFrames(createInitialState());

    expect(frames[0].zones).toEqual([]);
    expect(frames[frames.length - 1].zones).toEqual([]);
  });
});

describe("Cover 1 Normal frame generation", () => {
  it("shares the non-bunched frame-0 positions with Cover 2 Normal", () => {
    const editor = createInitialState();
    const cover1 = generateCover1NormalFrames(editor);
    const cover2 = generateCover2NormalFrames(editor);

    for (const defenderId of DEFENDER_IDS) {
      expect(cover1[0].defenders[defenderId].position).toEqual(
        cover2[0].defenders[defenderId].position,
      );
    }
  });


  it("keeps the strong-side safety deep near the 13-yard mark", () => {
    const editor = createInitialState();
    const frames = generateCover1NormalFrames(editor);
    const tenYardFrame = frameAtYards(editor, frames, 10);

    // Default spread: LS is the strong safety and stays deep.
    expect(tenYardFrame.defenders.LS.position.y).toBeCloseTo(
      LINE_OF_SCRIMMAGE - GRID_STEP_Y * 2.6,
      0,
    );
  });

  it("places corners in the outside thirds under 8 yards", () => {
    const editor = createInitialState();
    // Default X=80 and Y=280 are in the left third; Z=920 is in the right third.
    const frames = generateCover1NormalFrames(editor);
    const tenYardFrame = frameAtYards(editor, frames, 10);
    const eightYardY = LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS;

    expect(tenYardFrame.defenders.LC.position.x).toBeLessThan(1000 / 3);
    expect(tenYardFrame.defenders.RC.position.x).toBeGreaterThan(
      (2 * 1000) / 3,
    );
    expect(tenYardFrame.defenders.LC.position.y).toBeGreaterThanOrEqual(
      eightYardY - 0.1,
    );
    expect(tenYardFrame.defenders.RC.position.y).toBeGreaterThanOrEqual(
      eightYardY - 0.1,
    );
  });

  it("respects the same per-frame speed limit as Cover 2", () => {
    const editor = createInitialState();
    editor.players.Z.position = { x: 80, y: LINE_OF_SCRIMMAGE };
    const frames = generateCover1NormalFrames(editor);

    for (let index = 1; index < frames.length; index += 1) {
      for (const defenderId of DEFENDER_IDS) {
        expect(
          distance(
            frames[index - 1].defenders[defenderId].position,
            frames[index].defenders[defenderId].position,
          ),
        ).toBeLessThanOrEqual(GRID_STEP_Y + 0.001);
      }
    }
  });


  it("reuses the compact safety shell at frame 0 when the receivers are bunched", () => {
    const editor = createInitialState();
    editor.players.X.position = { x: 450, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 550, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 650, y: LINE_OF_SCRIMMAGE };

    const initial = generateCover1NormalFrames(editor)[0];
    const cover2 = generateCover2NormalFrames(editor)[0];
    const [expectedLS, expectedRS] = expectedCompactSafetyXs(editor);

    expect(initial.defenders.LC.position).toEqual(cover2.defenders.LC.position);
    expect(initial.defenders.RC.position).toEqual(cover2.defenders.RC.position);
    expect(initial.defenders.LS.position.x).toBeCloseTo(expectedLS, 5);
    expect(initial.defenders.RS.position.x).toBeCloseTo(expectedRS, 5);
  });

  it("tracks the deepest receiver with the strong-side safety even on the weak side", () => {
    let editor = createInitialState();
    editor.players.Z.position = { x: 80, y: LINE_OF_SCRIMMAGE };
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 80, y: 0 },
        },
      ],
    });

    // With X/Y/Z all on the left, the strong side is left and the weak side is
    // right. LS is the deep safety, RS is the robber.
    const frames = generateCover1NormalFrames(editor);
    const deepFrame = frames[2];
    expect(deepFrame.defenders.LS.assignment).toEqual(["Z"]);
  });



  it("keeps the strong-side safety deeper than a single vertical threat", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: {
            x: 700,
            y: LINE_OF_SCRIMMAGE - 17 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frame = generateCover1NormalFrames(editor)[4];

    expect(frame.defenders.LS.assignment).toEqual(["C"]);
    expect(frame.defenders.LS.position.y).toBeLessThan(frame.offense.C.y);
  });

  it("does not let shallow defenders chase deeper than 8 yards", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: 80, y: 0 },
        },
      ],
    });

    const frames = generateCover1NormalFrames(editor);
    const finalFrame = frames[4];
    const eightYardY = LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS;

    expect(finalFrame.defenders.LC.position.y).toBeGreaterThanOrEqual(
      eightYardY - 0.1,
    );
  });

  it("keeps Cover 1 corners on shallow threats after vertical handoffs", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: 80, y: LINE_OF_SCRIMMAGE - 20 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: { x: 280, y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover1NormalFrames(editor);
    const lockFrame = frameAtYards(editor, frames, 13);

    expect(lockFrame.defenders.LC.assignment).toEqual(["Y"]);
    expect(
      distance(lockFrame.defenders.LC.position, lockFrame.offense.Y),
    ).toBeLessThan(
      distance(lockFrame.defenders.LC.position, lockFrame.offense.X),
    );
  });

  it("recovers an empty Cover 1 robber zone toward the closest shallow threat", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: { x: 280, y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 700, y: LINE_OF_SCRIMMAGE - 6 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 920, y: LINE_OF_SCRIMMAGE - 20 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover1NormalFrames(editor);
    const beforeLockFrame = frameAtYards(editor, frames, 12);
    const lockFrame = frameAtYards(editor, frames, 13);

    expect(lockFrame.defenders.RS.assignment).toEqual(["Z"]);
    expect(
      distance(lockFrame.defenders.RS.position, lockFrame.offense.Z),
    ).toBeLessThan(
      distance(beforeLockFrame.defenders.RS.position, beforeLockFrame.offense.Z),
    );
  });



  it("returns smooth in-between positions at any timeline distance", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          control: { x: 360, y: 620 },
          end: { x: 500, y: 500 },
        },
      ],
    });
    const frames = generateCover1NormalFrames(editor);
    const frame = frameAtYards(editor, frames, 7.5);
    const sevenYardFrame = frameAtYards(editor, frames, 7);
    const eightYardFrame = frameAtYards(editor, frames, 8);
    const expectedCorner = {
      x:
        (sevenYardFrame.defenders.LC.position.x +
          eightYardFrame.defenders.LC.position.x) /
        2,
      y:
        (sevenYardFrame.defenders.LC.position.y +
          eightYardFrame.defenders.LC.position.y) /
        2,
    };

    expect(frame.step).toBe(1.5);
    expect(frame.defenders.LC.position.x).toBeCloseTo(expectedCorner.x, 5);
    expect(frame.defenders.LC.position.y).toBeCloseTo(expectedCorner.y, 5);
  });
});

describe("Cover 2 Normal frame generation", () => {
  it("keeps Q out of zone coverage when Q receives the snap", () => {
    let editor = createInitialState();
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Q", {
        x: editor.players.Q.position.x,
        y: LINE_OF_SCRIMMAGE - YARD_IN_PIXELS,
      }),
    );

    const frame = generateCover2NormalFrames(editor)[0];

    expect(coverageAssignments(frame)).not.toContain("Q");
    expect(frame.defenders.B.assignment).toEqual(["Q"]);
  });

  it("lets zone coverage pick up off-ball Q only when Q releases", () => {
    let editor = createInitialState();
    editor.setup.snapRecipient = "Y";
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Q", {
        x: editor.players.Q.position.x,
        y: LINE_OF_SCRIMMAGE - 14 * YARD_IN_PIXELS,
      }),
    );

    const frames = generateCover3NormalFrames(editor);
    const frame = frameAtYards(editor, frames, 10);

    expect(coverageAssignments(frame)).toContain("Q");
    expect(coverageAssignments(frame)).not.toContain("Y");
  });

  it("creates one-yard frames without mutating the designed play", () => {
    const editor = createInitialState();
    const snapshot = structuredClone(editor);
    const frames = generateCover2NormalFrames(editor);

    expect(frames.map((frame) => frame.yards)).toEqual(
      Array.from({ length: 21 }, (_, yards) => yards),
    );
    expect(editor).toEqual(snapshot);
    expect(frameAtYards(editor, frames, 20).offense.X).toEqual(
      editor.players.X.position,
    );
  });

  it("uses receiver-relative frame-0 corner leverage in spread looks", () => {
    const frames = generateCover2NormalFrames(createInitialState());
    const initial = frames[0];

    expect(initial.defenders.LC.position.x).toBeCloseTo((80 + 280) / 2, 5);
    expect(initial.defenders.LC.position.y).toBeCloseTo(
      LINE_OF_SCRIMMAGE - GRID_STEP_Y,
    );
    expect(initial.defenders.LC.assignment).toEqual(["X", "Y"]);
    expect(initial.defenders.RC.position.x).toBeCloseTo(
      expectedCover2LeverageX(920, "right"),
      5,
    );
    expect(initial.defenders.LS.position.x).toBe(375);
    expect(initial.defenders.LS.position.y).toBeCloseTo(
      LINE_OF_SCRIMMAGE - GRID_STEP_Y * 2,
    );
    expect(initial.defenders.LS.assignment).toEqual([]);
    expect(initial.defenders.RS.assignment).toEqual([]);
  });

  it("scales lone-receiver leverage from sideline to midfield on both sides", () => {
    const leftSamples = [
      0,
      FIELD_SIZE * 0.125,
      CORNER_LEVERAGE_CROSSOVER_X,
      FIELD_SIZE * 0.375,
    ];
    for (const x of leftSamples) {
      const editor = createInitialState();
      editor.players.X.position = { x, y: LINE_OF_SCRIMMAGE };
      editor.players.Y.position = { x: 900, y: LINE_OF_SCRIMMAGE };
      editor.players.Z.position = { x: 920, y: LINE_OF_SCRIMMAGE };

      const initial = generateCover2NormalFrames(editor)[0];
      expect(initial.defenders.LC.position.x).toBeCloseTo(
        expectedCover2LeverageX(x, "left"),
        5,
      );
    }

    const rightSamples = [
      FIELD_SIZE,
      FIELD_SIZE * 0.875,
      FIELD_SIZE - CORNER_LEVERAGE_CROSSOVER_X,
      FIELD_SIZE * 0.625,
    ];
    for (const x of rightSamples) {
      const editor = createInitialState();
      editor.players.X.position = { x: 80, y: LINE_OF_SCRIMMAGE };
      editor.players.Y.position = { x: 120, y: LINE_OF_SCRIMMAGE };
      editor.players.Z.position = { x, y: LINE_OF_SCRIMMAGE };

      const initial = generateCover2NormalFrames(editor)[0];
      expect(initial.defenders.RC.position.x).toBeCloseTo(
        expectedCover2LeverageX(x, "right"),
        5,
      );
    }
  });

  it("midpoints two receivers within the side-pair threshold", () => {
    const editor = createInitialState();
    editor.players.X.position = { x: 80, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = {
      x: 80 + SIDE_PAIR_MIDPOINT_THRESHOLD,
      y: LINE_OF_SCRIMMAGE,
    };
    editor.players.Z.position = { x: 920, y: LINE_OF_SCRIMMAGE };

    const initial = generateCover2NormalFrames(editor)[0];
    expect(initial.defenders.LC.position.x).toBeCloseTo(
      (editor.players.X.position.x + editor.players.Y.position.x) / 2,
      5,
    );
  });

  it("still midpoints two same-side receivers beyond the old threshold", () => {
    const editor = createInitialState();
    editor.players.X.position = { x: 80, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = {
      x: 80 + SIDE_PAIR_MIDPOINT_THRESHOLD + 1,
      y: LINE_OF_SCRIMMAGE,
    };
    editor.players.Z.position = { x: 920, y: LINE_OF_SCRIMMAGE };

    const initial = generateCover2NormalFrames(editor)[0];
    expect(initial.defenders.LC.position.x).toBeCloseTo(
      (editor.players.X.position.x + editor.players.Y.position.x) / 2,
      5,
    );
  });

  it("uses compact frame-0 alignment when receivers are bunched", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 300, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 350, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 400, y: LINE_OF_SCRIMMAGE };
    // C remains at x=500; total span = 200px, well within compact threshold.

    const initial = generateCover2NormalFrames(editor)[0];
    const yard = YARD_IN_PIXELS;

    expect(initial.defenders.LC.position.x).toBeCloseTo(300 - 2 * yard, 5);
    expect(initial.defenders.RC.position.x).toBeCloseTo(500 + 2 * yard, 5);
    expect(initial.defenders.LC.position.y).toBeCloseTo(
      LINE_OF_SCRIMMAGE - GRID_STEP_Y,
    );
    expect(initial.defenders.RC.position.y).toBeCloseTo(
      LINE_OF_SCRIMMAGE - GRID_STEP_Y,
    );

    const leftX = initial.defenders.LC.position.x;
    const rightX = initial.defenders.RC.position.x;
    const width = rightX - leftX;
    expect(initial.defenders.LS.position.x).toBeCloseTo(leftX + width / 3, 5);
    expect(initial.defenders.RS.position.x).toBeCloseTo(
      leftX + (2 * width) / 3,
      5,
    );
    expect(initial.defenders.B.position.x).toBeCloseTo((leftX + rightX) / 2, 5);
    expect(initial.defenders.B.position.y).toBeCloseTo(
      LINE_OF_SCRIMMAGE - GRID_STEP_Y * 1.4,
      5,
    );
  });

  it("uses compact frame-0 alignment for a center bunch with half-field responsibility", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 450, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 550, y: LINE_OF_SCRIMMAGE };
    // C is at 500; span = 100px.

    const initial = generateCover2NormalFrames(editor)[0];
    expect(initial.defenders.LC.position.x).toBeLessThan(500);
    expect(initial.defenders.RC.position.x).toBeGreaterThan(500);

    const yard = YARD_IN_PIXELS;
    expect(initial.defenders.LC.position.x).toBeCloseTo(450 - 2 * yard, 5);
    expect(initial.defenders.RC.position.x).toBeCloseTo(550 + 2 * yard, 5);

    const leftX = initial.defenders.LC.position.x;
    const rightX = initial.defenders.RC.position.x;
    const width = rightX - leftX;
    expect(initial.defenders.LS.position.x).toBeCloseTo(leftX + width / 3, 5);
    expect(initial.defenders.RS.position.x).toBeCloseTo(
      leftX + (2 * width) / 3,
      5,
    );
    expect(initial.defenders.B.position.x).toBeCloseTo((leftX + rightX) / 2, 5);

    expect(initial.defenders.LC.assignment).toEqual(["X"]);
    expect(initial.defenders.RC.assignment).toEqual(["Y", "Z", "C"]);
    expect(initial.defenders.LS.assignment).toEqual([]);
    expect(initial.defenders.RS.assignment).toEqual([]);
  });

  it("detects bunches from X, Y, and Z even when C is moved in test setup", () => {
    const editor = createInitialState();
    editor.players.X.position = { x: 300, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 350, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 400, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 920, y: LINE_OF_SCRIMMAGE };

    const initial = generateCover2NormalFrames(editor)[0];
    const [expectedLS, expectedRS] = expectedCompactSafetyXs(editor);

    expect(initial.defenders.LS.position.x).toBeCloseTo(expectedLS, 5);
    expect(initial.defenders.RS.position.x).toBeCloseTo(expectedRS, 5);
  });

  it("uses compact frame-0 alignment for an all-left receiver set", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 80, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 180, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 280, y: LINE_OF_SCRIMMAGE };
    // C remains at x=500; span = 420px, compact. LC is clamped to the field edge.

    const initial = generateCover2NormalFrames(editor)[0];

    expect(initial.defenders.LC.position.x).toBe(34);
    expect(initial.defenders.RC.position.x).toBeCloseTo(
      500 + 2 * YARD_IN_PIXELS,
      5,
    );

    const leftX = initial.defenders.LC.position.x;
    const rightX = initial.defenders.RC.position.x;
    const width = rightX - leftX;
    expect(initial.defenders.LS.position.x).toBeCloseTo(leftX + width / 3, 5);
    expect(initial.defenders.RS.position.x).toBeCloseTo(
      leftX + (2 * width) / 3,
      5,
    );
    expect(initial.defenders.B.position.x).toBeCloseTo((leftX + rightX) / 2, 5);
  });

  it("falls back to non-compact alignment exactly at the 500px span threshold", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 250, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 750, y: LINE_OF_SCRIMMAGE };
    // span = 500px exactly, so compact alignment is used.

    const initial = generateCover2NormalFrames(editor)[0];
    expect(initial.defenders.LC.position.x).toBeCloseTo(
      250 - 2 * YARD_IN_PIXELS,
      5,
    );
    expect(initial.defenders.RC.position.x).toBeCloseTo(
      750 + 2 * YARD_IN_PIXELS,
      5,
    );
  });

  it("returns to non-compact home alignment when receivers span more than half the field", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 80, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 400, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 920, y: LINE_OF_SCRIMMAGE };
    // span = 840px > 500px, so compact alignment is skipped and the left
    // corner splits the two same-side threats.

    const initial = generateCover2NormalFrames(editor)[0];
    expect(initial.defenders.LC.position.x).toBeCloseTo(
      (80 + 400) / 2,
      5,
    );
    expect(initial.defenders.RC.position.x).toBeCloseTo(
      expectedCover2LeverageX(920, "right"),
      5,
    );
    expect(initial.defenders.LS.position.x).toBe(375);
    expect(initial.defenders.RS.position.x).toBe(625);
  });





  it("slows the corner when a tight bunch is already confused at frame 0", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 220, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 280, y: LINE_OF_SCRIMMAGE };
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: 40, y: LINE_OF_SCRIMMAGE },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: { x: 300, y: LINE_OF_SCRIMMAGE },
        },
      ],
    });

    const frames = generateCover2NormalFrames(editor);
    const leftCornerMovement = distance(
      frames[0].defenders.LC.position,
      frames[1].defenders.LC.position,
    );

    expect(frames[0].defenders.LC.assignment).toEqual(["X", "Y"]);
    expect(frames[1].defenders.LC.assignment).toEqual(["X", "Y"]);
    expect(leftCornerMovement).toBeGreaterThan(0);
  });



  it("positions the corner between equally shallow threats", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: {
            x: editor.players.X.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frame = generateCover2NormalFrames(editor)[1];

    expect(frame.defenders.LC.assignment).toEqual(["X", "Y"]);
    expect(frame.defenders.LC.position.x).toBeCloseTo(180);
  });



  it("slows only defenders affected by a crossing confusion moment", () => {
    let editor = createInitialState();
    const firstBreakY = LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS;
    const receiverSeparation = 2.05 * YARD_IN_PIXELS;
    const crossingX = 180;
    const secondBreakY =
      firstBreakY -
      Math.sqrt((5 * YARD_IN_PIXELS) ** 2 - receiverSeparation ** 2);
    editor.players.X.position = {
      x: crossingX - receiverSeparation / 2,
      y: LINE_OF_SCRIMMAGE,
    };
    editor.players.Y.position = {
      x: crossingX + receiverSeparation / 2,
      y: LINE_OF_SCRIMMAGE,
    };

    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: editor.players.X.position.x, y: firstBreakY },
        },
        {
          start: { x: editor.players.X.position.x, y: firstBreakY },
          end: { x: editor.players.Y.position.x, y: secondBreakY },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: { x: editor.players.Y.position.x, y: firstBreakY },
        },
        {
          start: { x: editor.players.Y.position.x, y: firstBreakY },
          end: { x: editor.players.X.position.x, y: secondBreakY },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 920, y: firstBreakY },
        },
        {
          start: { x: 920, y: firstBreakY },
          end: { x: 720, y: firstBreakY },
        },
      ],
    });

    const frames = generateCover2NormalFrames(editor);
    const fiveYardFrame = frameAtYards(editor, frames, 5);
    const tenYardFrame = frameAtYards(editor, frames, 10);
    const leftCornerMovement = distance(
      fiveYardFrame.defenders.LC.position,
      tenYardFrame.defenders.LC.position,
    );
    const rightCornerMovement = distance(
      fiveYardFrame.defenders.RC.position,
      tenYardFrame.defenders.RC.position,
    );

    expect(tenYardFrame.defenders.LC.assignment).toContain("Y");
    expect(leftCornerMovement).toBeLessThan(5 * 5 * YARD_IN_PIXELS);
    expect(rightCornerMovement).toBeLessThanOrEqual(5 * 5 * YARD_IN_PIXELS);
  });
  it("renders four responsibility-based zone boxes for Cover 2", () => {
    const editor = createInitialState();
    const frames = generateCover2NormalFrames(editor);

    expect(frames[0].zones.length).toBe(4);
    expect(frames[0].zones.map((zone) => zone.id).sort()).toEqual([
      "LC",
      "LS",
      "RC",
      "RS",
    ]);
    expect(frames[0].zones.some((zone) => zone.id === "B")).toBe(false);

    const leftCornerZone = frames[0].zones.find((zone) => zone.id === "LC");
    const rightCornerZone = frames[0].zones.find((zone) => zone.id === "RC");
    const leftSafetyZone = frames[0].zones.find((zone) => zone.id === "LS");
    const rightSafetyZone = frames[0].zones.find((zone) => zone.id === "RS");
    const eightYards = LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS;
    const deepBottom = eightYards - 8;
    const thirteenYards = LINE_OF_SCRIMMAGE - 13 * YARD_IN_PIXELS;

    expect(leftCornerZone?.kind).toBe("shallow");
    expect(rightCornerZone?.kind).toBe("shallow");
    expect(leftCornerZone?.points).toBeUndefined();
    expect(rightCornerZone?.points).toBeUndefined();
    expect(leftCornerZone?.width).toBeCloseTo(FIELD_SIZE / 3 - 14);
    expect(rightCornerZone?.width).toBeCloseTo(FIELD_SIZE / 3 - 14);
    expect(leftCornerZone!.x + leftCornerZone!.width).toBeLessThan(
      rightCornerZone!.x,
    );
    expect(leftSafetyZone?.kind).toBe("deep");
    expect(rightSafetyZone?.kind).toBe("deep");
    expect(leftSafetyZone?.points).toEqual([
      { x: 10, y: 10 },
      { x: FIELD_SIZE / 2 - 4, y: 10 },
      { x: FIELD_SIZE / 2 - 4, y: deepBottom },
      { x: FIELD_SIZE / 6, y: deepBottom },
      { x: 10, y: thirteenYards },
    ]);
    expect(rightSafetyZone?.points).toEqual([
      { x: FIELD_SIZE / 2 + 4, y: 10 },
      { x: FIELD_SIZE - 10, y: 10 },
      { x: FIELD_SIZE - 10, y: thirteenYards },
      { x: (FIELD_SIZE * 5) / 6, y: deepBottom },
      { x: FIELD_SIZE / 2 + 4, y: deepBottom },
    ]);
  });

  it("renders Cover 2 Invert with deep corners and middle-biased shallow safeties", () => {
    const editor = createInitialState();
    const frames = generateCover2InvertNormalFrames(editor);

    expect(frames[0].zones.length).toBe(4);
    expect(frames[0].zones.map((zone) => zone.id).sort()).toEqual([
      "LC",
      "LS",
      "RC",
      "RS",
    ]);

    const leftCornerZone = frames[0].zones.find((zone) => zone.id === "LC");
    const rightCornerZone = frames[0].zones.find((zone) => zone.id === "RC");
    const leftSafetyZone = frames[0].zones.find((zone) => zone.id === "LS");
    const rightSafetyZone = frames[0].zones.find((zone) => zone.id === "RS");
    const eightYards = LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS;
    const deepBottom = eightYards - 8;
    const thirteenYards = LINE_OF_SCRIMMAGE - 13 * YARD_IN_PIXELS;

    expect(leftCornerZone?.kind).toBe("deep");
    expect(rightCornerZone?.kind).toBe("deep");
    expect(leftCornerZone?.points).toEqual([
      { x: 10, y: 10 },
      { x: FIELD_SIZE / 2 - 4, y: 10 },
      { x: FIELD_SIZE / 2 - 4, y: thirteenYards },
      { x: FIELD_SIZE / 3, y: deepBottom },
      { x: 10, y: deepBottom },
    ]);
    expect(rightCornerZone?.points).toEqual([
      { x: FIELD_SIZE / 2 + 4, y: 10 },
      { x: FIELD_SIZE - 10, y: 10 },
      { x: FIELD_SIZE - 10, y: deepBottom },
      { x: (FIELD_SIZE * 2) / 3, y: deepBottom },
      { x: FIELD_SIZE / 2 + 4, y: thirteenYards },
    ]);

    expect(leftSafetyZone?.kind).toBe("shallow");
    expect(rightSafetyZone?.kind).toBe("shallow");
    expect(leftSafetyZone?.x).toBeCloseTo(FIELD_SIZE / 6);
    expect(leftSafetyZone?.x).toBeGreaterThan(10);
    expect(leftSafetyZone!.x + leftSafetyZone!.width).toBeCloseTo(
      FIELD_SIZE / 2 - 4,
    );
    expect(rightSafetyZone?.x).toBeCloseTo(FIELD_SIZE / 2 + 4);
    expect(rightSafetyZone!.x + rightSafetyZone!.width).toBeCloseTo(
      (FIELD_SIZE * 5) / 6,
    );
  });

  it("renders mixed Cover 2 invert variants from strong and weak side selection", () => {
    const editor = createInitialState();
    editor.players.X.position.x = 100;
    editor.players.Y.position.x = 360;
    editor.players.Z.position.x = 880;
    editor.players.Q.position.x = 720;

    const normalZones = generateCover2NormalFrames(editor)[0].zones;
    const invertZones = generateCover2InvertNormalFrames(editor)[0].zones;
    const strongZones = generateCover2InvertStrongNormalFrames(editor)[0].zones;
    const weakZones = generateCover2InvertWeakNormalFrames(editor)[0].zones;
    const zoneById = (zones: SimulationFrame["zones"], id: string) =>
      zones.find((zone) => zone.id === id);

    expect(zoneById(strongZones, "LC")).toEqual(zoneById(invertZones, "LC"));
    expect(zoneById(strongZones, "LS")).toEqual(zoneById(invertZones, "LS"));
    expect(zoneById(strongZones, "RC")).toEqual(zoneById(normalZones, "RC"));
    expect(zoneById(strongZones, "RS")).toEqual(zoneById(normalZones, "RS"));

    expect(zoneById(weakZones, "LC")).toEqual(zoneById(normalZones, "LC"));
    expect(zoneById(weakZones, "LS")).toEqual(zoneById(normalZones, "LS"));
    expect(zoneById(weakZones, "RC")).toEqual(zoneById(invertZones, "RC"));
    expect(zoneById(weakZones, "RS")).toEqual(zoneById(invertZones, "RS"));
  });

  it("composes normal and invert side movement for Cover 2 mixed variants", () => {
    let editor = createInitialState();
    editor.players.X.position.x = 100;
    editor.players.Y.position.x = 360;
    editor.players.C.position.x = 580;
    editor.players.Z.position.x = 880;
    editor.players.Q.position.x = 720;
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "X", {
        x: 80,
        y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS,
      }),
    );
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Y", {
        x: 420,
        y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS,
      }),
    );
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "C", {
        x: 580,
        y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS,
      }),
    );
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Z", {
        x: 920,
        y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS,
      }),
    );

    const normal = frameAtYards(editor, generateCover2NormalFrames(editor), 3);
    const invert = frameAtYards(editor, generateCover2InvertNormalFrames(editor), 3);
    const strong = frameAtYards(
      editor,
      generateCover2InvertStrongNormalFrames(editor),
      3,
    );
    const weak = frameAtYards(
      editor,
      generateCover2InvertWeakNormalFrames(editor),
      3,
    );

    expect(strong.defenders.LC).toEqual(invert.defenders.LC);
    expect(strong.defenders.LS).toEqual(invert.defenders.LS);
    expect(strong.defenders.RC).toEqual(normal.defenders.RC);
    expect(strong.defenders.RS).toEqual(normal.defenders.RS);

    expect(weak.defenders.LC).toEqual(normal.defenders.LC);
    expect(weak.defenders.LS).toEqual(normal.defenders.LS);
    expect(weak.defenders.RC).toEqual(invert.defenders.RC);
    expect(weak.defenders.RS).toEqual(invert.defenders.RS);
  });




  it("hands released deep threats to Cover 2 Invert corners", () => {
    let editor = createInitialState();
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "X", {
        x: 80,
        y: LINE_OF_SCRIMMAGE - 12 * YARD_IN_PIXELS,
      }),
    );
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Y", {
        x: 420,
        y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
      }),
    );
    editor = withRoute(
      editor,
      singleSegmentRoute(editor, "Z", {
        x: 920,
        y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
      }),
    );

    const frames = generateCover2InvertNormalFrames(editor);
    const tenYardFrame = frameAtYards(editor, frames, 10);

    expect(tenYardFrame.defenders.LC.assignment).toEqual(["X"]);
    expect(tenYardFrame.defenders.LC.position.y).toBeLessThan(
      LINE_OF_SCRIMMAGE - 7 * YARD_IN_PIXELS,
    );
    expect(tenYardFrame.defenders.LS.assignment).not.toContain("X");
  });



  it("keeps Cover 2 Invert zone boxes static across all frames", () => {
    const editor = createInitialState();
    const frames = generateCover2InvertNormalFrames(editor);
    const initialZones = JSON.stringify(frames[0].zones);

    for (const frame of frames) {
      expect(JSON.stringify(frame.zones)).toBe(initialZones);
    }
  });

  it("renders responsibility-based zone boxes for Cover 1", () => {
    const editor = createInitialState();
    const frames = generateCover1NormalFrames(editor);

    expect(frames[0].zones.length).toBe(4);
    expect(frames[0].zones.map((zone) => zone.id).sort()).toEqual([
      "LC",
      "LS",
      "RC",
      "RS",
    ]);
    expect(frames[0].zones.find((zone) => zone.id === "RS")?.kind).toBe(
      "shallow",
    );
    const deepSafetyZone = frames[0].zones.find((zone) => zone.id === "LS");
    expect(deepSafetyZone?.kind).toBe("deep");
    expect(deepSafetyZone?.points).toEqual([
      { x: 10, y: 10 },
      { x: FIELD_SIZE - 10, y: 10 },
      { x: FIELD_SIZE - 10, y: LINE_OF_SCRIMMAGE - 15 * YARD_IN_PIXELS },
      { x: FIELD_SIZE * 0.75, y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS - 8 },
      { x: FIELD_SIZE * 0.25, y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS - 8 },
      { x: 10, y: LINE_OF_SCRIMMAGE - 15 * YARD_IN_PIXELS },
    ]);
  });

  it("renders Cover 3 as outside 30% corner zones plus middle safety zones", () => {
    const editor = createInitialState();
    const zones = generateCover3NormalFrames(editor)[0].zones;

    expect(zones.length).toBe(4);
    expect(zones.map((zone) => zone.id).sort()).toEqual([
      "LC",
      "LS",
      "RC",
      "RS",
    ]);

    const leftCornerZone = zones.find((zone) => zone.id === "LC");
    const rightCornerZone = zones.find((zone) => zone.id === "RC");
    const leftSafetyZone = zones.find((zone) => zone.id === "LS");

    expect(leftCornerZone?.kind).toBe("deep");
    expect(rightCornerZone?.kind).toBe("deep");
    expect(leftCornerZone?.width).toBeCloseTo(FIELD_SIZE * 0.3 - 20);
    expect(leftCornerZone?.height).toBeCloseTo(LINE_OF_SCRIMMAGE - 18);
    expect(rightCornerZone?.x).toBeCloseTo(FIELD_SIZE * 0.7 + 10);
    expect(leftSafetyZone?.width).toBeCloseTo(FIELD_SIZE * 0.4 - 20);
  });

  it("reuses the compact safety shell for Cover 3 when the receivers are bunched", () => {
    const editor = createInitialState();
    editor.players.X.position = { x: 450, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 550, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 650, y: LINE_OF_SCRIMMAGE };

    const initial = generateCover3NormalFrames(editor)[0];
    const cover2 = generateCover2NormalFrames(editor)[0];
    const [expectedLS, expectedRS] = expectedCompactSafetyXs(editor);

    expect(initial.defenders.LC.position).toEqual(cover2.defenders.LC.position);
    expect(initial.defenders.RC.position).toEqual(cover2.defenders.RC.position);
    expect(initial.defenders.LS.position.x).toBeCloseTo(expectedLS, 5);
    expect(initial.defenders.RS.position.x).toBeCloseTo(expectedRS, 5);
  });

  it("classifies Cover 2 and Cover 1 zone boxes by kind", () => {
    const editor = createInitialState();
    const cover2 = generateCover2NormalFrames(editor)[0].zones;
    const cover1 = generateCover1NormalFrames(editor)[0].zones;

    const cover2Kinds = Object.fromEntries(cover2.map((z) => [z.id, z.kind]));
    const cover1Kinds = Object.fromEntries(cover1.map((z) => [z.id, z.kind]));

    expect(cover2Kinds).toEqual({
      LC: "shallow",
      RC: "shallow",
      LS: "deep",
      RS: "deep",
    });

    expect(cover1Kinds).toEqual({
      LC: "shallow",
      RC: "shallow",
      LS: "deep",
      RS: "shallow",
    });
  });


  it("moves a drifting Cover 3 corner toward the current receiver in its zone", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: {
            x: editor.players.Z.position.x,
            y: LINE_OF_SCRIMMAGE - 10 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frames = generateCover3NormalFrames(editor);
    const currentReceiverX = frames[1].offense.Z.x - YARD_IN_PIXELS;

    expect(
      Math.abs(frames[1].defenders.RC.position.x - currentReceiverX),
    ).toBeLessThan(
      Math.abs(frames[0].defenders.RC.position.x - currentReceiverX),
    );
  });



  it("keeps the Cover 3 deep safety on middle-zone routes instead of outside thirds", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: 180, y: LINE_OF_SCRIMMAGE - 15 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 520, y: LINE_OF_SCRIMMAGE - 12 * YARD_IN_PIXELS },
        },
      ],
    });

    const frame = generateCover3NormalFrames(editor)[4];
    const safetyAssignments = [
      ...frame.defenders.LS.assignment,
      ...frame.defenders.RS.assignment,
    ];

    expect(safetyAssignments).toContain("C");
    expect(safetyAssignments).not.toContain("X");
  });


  it("lets the Cover 3 shallow middle defender follow C before the release depth", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 500, y: LINE_OF_SCRIMMAGE - 12 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover3NormalFrames(editor);
    const previousFrame = frameAtYards(editor, frames, 5);
    const frame = frameAtYards(editor, frames, 7.5);

    expect(frame.defenders.RS.assignment).toEqual(["C"]);
    expect(
      distance(frame.defenders.RS.position, frame.offense.C),
    ).toBeLessThanOrEqual(
      distance(previousFrame.defenders.RS.position, previousFrame.offense.C),
    );
  });

  it("releases Cover 3 shallow middle once the deep safety takes a vertical", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 14 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: {
            x: 720,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frame = frameAtYards(editor, generateCover3NormalFrames(editor), 8.4);

    expect(frame.defenders.LS.assignment).toContain("Y");
    expect(frame.defenders.RS.assignment).not.toContain("Y");
  });




  it("keeps a Cover 3 corner on its match when a middle route bends into the outside third late", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 500, y: LINE_OF_SCRIMMAGE - 12 * YARD_IN_PIXELS },
        },
        {
          start: { x: 500, y: LINE_OF_SCRIMMAGE - 12 * YARD_IN_PIXELS },
          end: { x: 760, y: LINE_OF_SCRIMMAGE - 20 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: {
            x: editor.players.Z.position.x,
            y: LINE_OF_SCRIMMAGE - 10 * YARD_IN_PIXELS,
          },
        },
        {
          start: {
            x: editor.players.Z.position.x,
            y: LINE_OF_SCRIMMAGE - 10 * YARD_IN_PIXELS,
          },
          end: { x: 720, y: LINE_OF_SCRIMMAGE - 10 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover3NormalFrames(editor);
    const frame = frameAtYards(editor, frames, 20);

    expect(frame.offense.C.x).toBeGreaterThan(FIELD_SIZE * 0.7);
    expect(frame.defenders.RC.assignment).toEqual(["Z"]);
    expect(frame.defenders.LS.assignment).toEqual(["C"]);
  });

  it("keeps a Cover 3 corner tracking the nearby receiver after thirteen yards", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: 166, y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 650, y: LINE_OF_SCRIMMAGE - 20 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 920, y: LINE_OF_SCRIMMAGE - 20 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover3NormalFrames(editor);
    const frame = frameAtYards(editor, frames, 20);
    const previousFrame = frameAtYards(editor, frames, 15);

    expect(
      distance(frame.defenders.LC.position, frame.offense.X),
    ).toBeLessThanOrEqual(
      distance(previousFrame.defenders.LC.position, previousFrame.offense.X),
    );
  });

  it("keeps a Cover 3 outside corner from chasing far middle verticals early", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 382.1196030640667, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 603.9630483983287, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 707.3541956824511, y: LINE_OF_SCRIMMAGE };

    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: {
            x: 982.1196030640667,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
        {
          start: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
          end: { x: 932.1302663649028, y: 267.1428882311978 },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 500, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
        {
          start: { x: 500, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
          end: { x: 231.50081195626302, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 549.4428969359333, y: 463.4999564763232 },
        },
        {
          start: { x: 549.4428969359333, y: 463.4999564763232 },
          end: { x: 549.4428969359333, y: 582.6016877292066 },
        },
      ],
    });

    const frames = generateCover3NormalFrames(editor);
    const oneYardFrame = frameAtYards(editor, frames, 1);
    const fiveYardFrame = frameAtYards(editor, frames, 5);

    expect(oneYardFrame.defenders.LC.assignment).toEqual([]);
    expect(oneYardFrame.defenders.LC.assignment).not.toContain("Y");
    expect(oneYardFrame.defenders.LC.assignment).not.toContain("C");
    expect(fiveYardFrame.defenders.LC.assignment).not.toContain("Y");
    expect(fiveYardFrame.defenders.LC.assignment).not.toContain("C");
    expect(fiveYardFrame.defenders.LC.position.x).toBeGreaterThan(
      FIELD_SIZE * 0.25,
    );
    expect(fiveYardFrame.defenders.RC.position.x).toBeGreaterThanOrEqual(
      FIELD_SIZE * 0.7 - 0.001,
    );
    expect([
      ...oneYardFrame.defenders.LS.assignment,
      ...oneYardFrame.defenders.RS.assignment,
    ]).toEqual(expect.arrayContaining(["Y", "C"]));
  });

  it("uses the same early local gate for deep outside corners in Cover 3 and Cover 2 Invert", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 382, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 604, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 500, y: LINE_OF_SCRIMMAGE };

    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: 982, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: { x: 604, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 500, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
      ],
    });

    const cover3 = frameAtYards(editor, generateCover3NormalFrames(editor), 1);
    const invert = frameAtYards(
      editor,
      generateCover2InvertNormalFrames(editor),
      1,
    );

    expect(cover3.defenders.LC.assignment).not.toContain("Y");
    expect(cover3.defenders.LC.assignment).not.toContain("C");
    expect(invert.defenders.LC.assignment).not.toContain("Y");
  });

  it("soft-claims a hedge primary so later zone defenders do not duplicate the same hedge pair", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 382.1196030640667, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 603.9630483983287, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 707.3541956824511, y: LINE_OF_SCRIMMAGE };

    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: editor.players.C.position.x, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
      ],
    });

    const frame = frameAtYards(editor, generateCover3NormalFrames(editor), 1);

    expect(frame.defenders.LS.assignment.length).toBeGreaterThan(0);
    expect(frame.defenders.RS.assignment.length).toBeGreaterThan(0);
    expect(frame.defenders.RS.assignment).not.toEqual(frame.defenders.LS.assignment);
  });


  it("keeps Cover 1 zone defenders matched after thirteen yards", () => {
    let editor = createInitialState();
    editor.players.Y.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: 166, y: LINE_OF_SCRIMMAGE - 8 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover1NormalFrames(editor);
    const frame = frameAtYards(editor, frames, 15);

    expect(frame.defenders.LC.assignment).toEqual(["X"]);
  });

  it("keeps a Cover 2 safety closing on a released vertical after thirteen yards", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 920, y: LINE_OF_SCRIMMAGE - 20 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover2NormalFrames(editor);
    const beforeLockFrame = frameAtYards(editor, frames, 10);
    const frame = frameAtYards(editor, frames, 15);

    expect(
      distance(frame.defenders.RS.position, frame.offense.Z),
    ).toBeLessThanOrEqual(
      distance(beforeLockFrame.defenders.RS.position, beforeLockFrame.offense.Z),
    );
    expect(frame.defenders.RS.assignment).toEqual(["Z"]);
  });

  it("lets a deep zone claim release a shallow defender to an underneath replacement", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 382.1196030640667, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 603.9630483983287, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 707.3541956824511, y: LINE_OF_SCRIMMAGE };

    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: {
            x: 982.1196030640667,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
        {
          start: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
          end: {
            x: 932.1302663649028,
            y: LINE_OF_SCRIMMAGE - 13.333333333333334 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: {
            x: 549.4428969359333,
            y: LINE_OF_SCRIMMAGE - 8.414831751596598 * YARD_IN_PIXELS,
          },
        },
        {
          start: {
            x: 549.4428969359333,
            y: LINE_OF_SCRIMMAGE - 8.414831751596598 * YARD_IN_PIXELS,
          },
          end: {
            x: 549.4428969359333,
            y: LINE_OF_SCRIMMAGE - 5.430825958672172 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frames = generateCover2NormalFrames(editor);

    for (const yards of [10, 11, 12, 13]) {
      const frame = frameAtYards(editor, frames, yards);
      const deepAssignments = [
        ...frame.defenders.LS.assignment,
        ...frame.defenders.RS.assignment,
      ];

      expect(deepAssignments).toContain("Y");
      expect(deepAssignments).toContain("Z");
      expect(frame.defenders.RC.assignment).toEqual(["X"]);
    }

    expect(frameAtYards(editor, frames, 10).defenders.LS.assignment).toEqual(["Z"]);
    expect(frameAtYards(editor, frames, 10).defenders.RS.assignment).toEqual(["Y"]);
    for (const yards of [11, 12, 13]) {
      expect(frameAtYards(editor, frames, yards).defenders.LS.assignment).toEqual(
        frameAtYards(editor, frames, 10).defenders.LS.assignment,
      );
      expect(frameAtYards(editor, frames, yards).defenders.RS.assignment).toEqual(
        frameAtYards(editor, frames, 10).defenders.RS.assignment,
      );
    }
  });

  it("keeps a deep match defender on a carried curl-back threat", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 382.1196030640667, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 603.9630483983287, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 707.3541956824511, y: LINE_OF_SCRIMMAGE };

    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: {
            x: 982.1196030640667,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
        {
          start: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
          end: {
            x: 932.1302663649028,
            y: LINE_OF_SCRIMMAGE - 13.333333333333334 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: {
            x: editor.players.C.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
        {
          start: {
            x: editor.players.C.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
          end: {
            x: 231.50081195626302,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: {
            x: 549.4428969359333,
            y: LINE_OF_SCRIMMAGE - 8.414831751596598 * YARD_IN_PIXELS,
          },
        },
        {
          start: {
            x: 549.4428969359333,
            y: LINE_OF_SCRIMMAGE - 8.414831751596598 * YARD_IN_PIXELS,
          },
          end: {
            x: 549.4428969359333,
            y: LINE_OF_SCRIMMAGE - 5.430825958672172 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frames = generateCover2InvertStrongNormalFrames(editor);

    expect(frameAtYards(editor, frames, 10).defenders.LS.assignment).toEqual(["Z"]);
    expect(frameAtYards(editor, frames, 10).defenders.RS.assignment).toEqual(["X"]);

    for (const yards of [11, 12, 13, 15]) {
      const frame = frameAtYards(editor, frames, yards);

      expect(frame.defenders.LS.assignment, `LS at ${yards} yards`).toEqual(["Z"]);
      expect(frame.defenders.RS.assignment, `RS at ${yards} yards`).toEqual(["X"]);
      expect(frame.defenders.RC.assignment, `RC at ${yards} yards`).toEqual(["Y"]);
      expect(frame.defenders.LC.assignment, `LC at ${yards} yards`).toEqual(["C"]);
    }
  });

  it("keeps every normal zone defender under the shared movement cap", () => {
    let editor = createInitialState();
    editor = withRoute(
      withRoute(
        withRoute(editor, {
          playerId: "X",
          segments: [
            {
              start: editor.players.X.position,
              end: { x: 140, y: LINE_OF_SCRIMMAGE - 18 * YARD_IN_PIXELS },
            },
          ],
        }),
        {
          playerId: "C",
          segments: [
            {
              start: editor.players.C.position,
              end: { x: 760, y: LINE_OF_SCRIMMAGE - 18 * YARD_IN_PIXELS },
            },
          ],
        },
      ),
      {
        playerId: "Z",
        segments: [
          {
            start: editor.players.Z.position,
            end: { x: 720, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
          },
        ],
      },
    );
    const frameSets = [
      generateCover1NormalFrames(editor),
      generateCover2NormalFrames(editor),
      generateCover2InvertNormalFrames(editor),
      generateCover2InvertStrongNormalFrames(editor),
      generateCover2InvertWeakNormalFrames(editor),
      generateCover3NormalFrames(editor),
    ];

    for (const frames of frameSets) {
      for (let index = 1; index < frames.length; index += 1) {
        for (const defenderId of ["LC", "RC", "LS", "RS"] as const) {
          expect(
            distance(
              frames[index - 1].defenders[defenderId].position,
              frames[index].defenders[defenderId].position,
            ),
          ).toBeLessThanOrEqual(GRID_STEP_Y + 0.001);
        }
      }
    }
  });

  it("hedges the top two plausible local threats instead of tracking empty grass", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: {
            x: editor.players.X.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frame = generateCover2NormalFrames(editor)[1];

    expect(frame.defenders.LC.assignment).toEqual(["X", "Y"]);
    expect(frame.defenders.LC.position.x).toBeGreaterThan(frame.offense.X.x);
    expect(frame.defenders.LC.position.x).toBeLessThan(frame.offense.Y.x);
  });

  it("keeps shallow defenders from crossing the five-yard line early", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: {
            x: editor.players.X.position.x + 60,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x + 60,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frames = generateCover2NormalFrames(editor);
    const initial = frameAtYards(editor, frames, 0);
    const fiveYardFrame = frameAtYards(editor, frames, 5);
    const fiveYardDepth = LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS;

    expect(fiveYardFrame.defenders.LC.assignment).toEqual(["X", "Y"]);
    expect(fiveYardFrame.defenders.LC.position.x).not.toBeCloseTo(
      initial.defenders.LC.position.x,
      5,
    );
    expect(fiveYardFrame.defenders.LC.position.y).toBeLessThanOrEqual(
      fiveYardDepth + 0.001,
    );
  });

  it("keeps outside shallow zone defenders from crashing into bunched traffic early", () => {
    let editor = createInitialState();
    editor.players.X.position = { x: 382.1196030640667, y: LINE_OF_SCRIMMAGE };
    editor.players.Y.position = { x: 603.9630483983287, y: LINE_OF_SCRIMMAGE };
    editor.players.C.position = { x: 500, y: LINE_OF_SCRIMMAGE };
    editor.players.Z.position = { x: 707.3541956824511, y: LINE_OF_SCRIMMAGE };

    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: { x: 982.1196030640667, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: { x: 603.9630483983287, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
        {
          start: { x: 603.9630483983287, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
          end: { x: 932.1302663649028, y: 267.1428882311978 },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 500, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
        {
          start: { x: 500, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
          end: { x: 231.50081195626302, y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 549.4428969359333, y: 463.4999564763232 },
        },
        {
          start: { x: 549.4428969359333, y: 463.4999564763232 },
          end: { x: 549.4428969359333, y: 582.6016877292066 },
        },
      ],
    });

    for (const frames of [
      generateCover1NormalFrames(editor),
      generateCover2NormalFrames(editor),
    ]) {
      const fiveYardFrame = frameAtYards(editor, frames, 5);

      expect(fiveYardFrame.defenders.LC.position.x).toBeLessThanOrEqual(
        FIELD_SIZE / 3 + 0.001,
      );
      expect(fiveYardFrame.defenders.RC.position.x).toBeGreaterThanOrEqual(
        (FIELD_SIZE * 2) / 3 - 0.001,
      );
    }
  });

  it("biases Cover 2 Invert safeties vertically before matching horizontally", () => {
    const editor = createInitialState();
    const frames = generateCover2InvertNormalFrames(editor);
    const initial = frameAtYards(editor, frames, 0);
    const fiveYardFrame = frameAtYards(editor, frames, 5);
    const sixYardDepth = LINE_OF_SCRIMMAGE - 6 * YARD_IN_PIXELS;

    expect(fiveYardFrame.defenders.LS.position.y).toBeGreaterThan(
      initial.defenders.LS.position.y,
    );
    expect(fiveYardFrame.defenders.RS.position.y).toBeGreaterThan(
      initial.defenders.RS.position.y,
    );
    expect(fiveYardFrame.defenders.LS.position.y).toBeGreaterThanOrEqual(
      sixYardDepth - 0.001,
    );
    expect(fiveYardFrame.defenders.RS.position.y).toBeGreaterThanOrEqual(
      sixYardDepth - 0.001,
    );
  });

  it("keeps deep defenders goal-side before locking onto released verticals", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 920, y: LINE_OF_SCRIMMAGE - 20 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover2NormalFrames(editor);
    const tenYardFrame = frameAtYards(editor, frames, 10);
    const fifteenYardFrame = frameAtYards(editor, frames, 15);

    expect(tenYardFrame.defenders.RS.position.y).toBeLessThan(
      tenYardFrame.offense.Z.y,
    );
    expect(fifteenYardFrame.defenders.RS.assignment).toEqual(["Z"]);
    expect(
      distance(fifteenYardFrame.defenders.RS.position, fifteenYardFrame.offense.Z),
    ).toBeLessThanOrEqual(
      distance(tenYardFrame.defenders.RS.position, tenYardFrame.offense.Z),
    );
  });

  it("keeps deep defenders at the observation depth before the 10-yard read", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: {
            x: editor.players.X.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: {
            x: editor.players.Z.position.x,
            y: LINE_OF_SCRIMMAGE - 5 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    const frames = generateCover2NormalFrames(editor);
    const observationY = LINE_OF_SCRIMMAGE - 10 * YARD_IN_PIXELS;
    const fiveYardFrame = frameAtYards(editor, frames, 5);
    const nineYardFrame = frameAtYards(editor, frames, 9);

    expect(fiveYardFrame.defenders.LS.position.y).toBeLessThanOrEqual(
      observationY + 0.001,
    );
    expect(fiveYardFrame.defenders.RS.position.y).toBeLessThanOrEqual(
      observationY + 0.001,
    );
    expect(nineYardFrame.defenders.LS.position.y).toBeLessThanOrEqual(
      observationY + 0.001,
    );
    expect(nineYardFrame.defenders.RS.position.y).toBeLessThanOrEqual(
      observationY + 0.001,
    );
  });

  it("has deep defenders split equal vertical threats during the handoff read", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          end: {
            x: editor.players.X.position.x,
            y: LINE_OF_SCRIMMAGE - 14 * YARD_IN_PIXELS,
          },
        },
      ],
    });
    editor = withRoute(editor, {
      playerId: "Y",
      segments: [
        {
          start: editor.players.Y.position,
          end: {
            x: editor.players.Y.position.x,
            y: LINE_OF_SCRIMMAGE - 14 * YARD_IN_PIXELS,
          },
        },
      ],
    });

    const frame = frameAtYards(editor, generateCover2NormalFrames(editor), 7);

    expect(frame.defenders.LS.assignment).toEqual(["X", "Y"]);
    expect(frame.defenders.LS.position.x).toBeGreaterThan(frame.offense.X.x);
    expect(frame.defenders.LS.position.x).toBeLessThan(frame.offense.Y.x);
    expect(frame.defenders.LS.position.y).toBeLessThanOrEqual(
      LINE_OF_SCRIMMAGE - 10 * YARD_IN_PIXELS + 0.001,
    );
  });

  it("treats the center as an active route threat once they release", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "C",
      segments: [
        {
          start: editor.players.C.position,
          end: { x: 500, y: LINE_OF_SCRIMMAGE - 7 * YARD_IN_PIXELS },
        },
      ],
    });

    const frames = generateCover3NormalFrames(editor);
    const previousFrame = frameAtYards(editor, frames, 5);
    const frame = frameAtYards(editor, frames, 7);

    expect(frame.defenders.RS.assignment).toEqual(["C"]);
    expect(
      distance(frame.defenders.RS.position, frame.offense.C),
    ).toBeLessThanOrEqual(
      distance(previousFrame.defenders.RS.position, previousFrame.offense.C),
    );
  });

  it("keeps zone boxes identical for in-between frames", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          control: { x: 360, y: 620 },
          end: { x: 500, y: 500 },
        },
      ],
    });
    const frames = generateCover2NormalFrames(editor);
    const interpolated = getSimulationFrameAtYards(editor, frames, 7.5);

    expect(interpolated.zones).toEqual(frames[0].zones);
  });

  it("keeps Cover 2 zone boxes static across all frames", () => {
    const editor = createInitialState();
    const frames = generateCover2NormalFrames(editor);

    for (let index = 1; index < frames.length; index += 1) {
      expect(frames[index].zones).toEqual(frames[0].zones);
    }
  });

  it("keeps Cover 1 zone boxes static across all frames", () => {
    const editor = createInitialState();
    const frames = generateCover1NormalFrames(editor);

    for (let index = 1; index < frames.length; index += 1) {
      expect(frames[index].zones).toEqual(frames[0].zones);
    }
  });

  it("keeps Cover 3 zone boxes static across all frames", () => {
    const editor = createInitialState();
    const frames = generateCover3NormalFrames(editor);

    for (let index = 1; index < frames.length; index += 1) {
      expect(frames[index].zones).toEqual(frames[0].zones);
    }
  });

  it("anchors zone boxes to the frame-0 responsibilities, not receivers", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 80, y: 0 },
        },
      ],
    });

    const frames = generateCover2NormalFrames(editor);
    const frame0 = frames[0];
    expect(frame0.zones).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "LC", kind: "shallow" }),
        expect.objectContaining({ id: "RC", kind: "shallow" }),
        expect.objectContaining({ id: "LS", kind: "deep" }),
        expect.objectContaining({ id: "RS", kind: "deep" }),
      ]),
    );
  });

  it("caps normal defender movement to one yard between one-yard frames", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "Z",
      segments: [
        {
          start: editor.players.Z.position,
          end: { x: 80, y: 0 },
        },
      ],
    });
    const frames = generateCover2NormalFrames(editor);

    for (let index = 1; index < frames.length; index += 1) {
      for (const defenderId of DEFENDER_IDS) {
        expect(
          distance(
            frames[index - 1].defenders[defenderId].position,
            frames[index].defenders[defenderId].position,
          ),
        ).toBeLessThanOrEqual(YARD_IN_PIXELS + 0.001);
      }
    }
  });

  it("pursues a moving quarterback and stays attached after contact", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "Q",
      segments: [
        {
          start: editor.players.Q.position,
          end: { x: 900, y: 930 },
        },
      ],
    });
    const frames = generateCover2NormalFrames(editor);
    const contactFrame = frames.find((frame) =>
      frame.defenders.B.hasQuarterbackContact,
    );

    expect(frames[1].defenders.B.position.x).toBeGreaterThan(500);
    if (contactFrame) {
      expect(contactFrame.defenders.B.position).toEqual(
        contactFrame.offense.Q,
      );
    } else {
      expect(
        distance(frames[4].defenders.B.position, frames[4].offense.Q),
      ).toBeLessThan(
        distance(frames[0].defenders.B.position, frames[0].offense.Q),
      );
    }
  });

  it("reaches a stationary quarterback at Step 3, matching the concept", () => {
    const editor = createInitialState();
    const frames = generateCover2NormalFrames(editor);
    const tenYardFrame = frameAtYards(editor, frames, 10);
    const fifteenYardFrame = frameAtYards(editor, frames, 15);
    const twentyYardFrame = frameAtYards(editor, frames, 20);

    expect(tenYardFrame.defenders.B.hasQuarterbackContact).toBe(false);
    expect(fifteenYardFrame.defenders.B.hasQuarterbackContact).toBe(true);
    expect(fifteenYardFrame.defenders.B.position).toEqual(fifteenYardFrame.offense.Q);
    expect(twentyYardFrame.defenders.B.position).toEqual(twentyYardFrame.offense.Q);
  });

  it("returns smooth in-between positions at any timeline distance", () => {
    let editor = createInitialState();
    editor = withRoute(editor, {
      playerId: "X",
      segments: [
        {
          start: editor.players.X.position,
          control: { x: 360, y: 620 },
          end: { x: 500, y: 500 },
        },
      ],
    });
    const frames = generateCover2NormalFrames(editor);
    const frame = frameAtYards(editor, frames, 7.5);
    const expectedOffense = sampleRouteAtDistance(
      editor.routes.X,
      7.5 * YARD_IN_PIXELS,
      editor.players.X.position,
    );
    const sevenYardFrame = frameAtYards(editor, frames, 7);
    const eightYardFrame = frameAtYards(editor, frames, 8);
    const expectedCorner = {
      x:
        (sevenYardFrame.defenders.LC.position.x +
          eightYardFrame.defenders.LC.position.x) /
        2,
      y:
        (sevenYardFrame.defenders.LC.position.y +
          eightYardFrame.defenders.LC.position.y) /
        2,
    };

    expect(frame.step).toBe(1.5);
    expect(frame.offense.X.x).toBeCloseTo(expectedOffense.x, 5);
    expect(frame.offense.X.y).toBeCloseTo(expectedOffense.y, 5);
    expect(frame.defenders.LC.position.x).toBeCloseTo(expectedCorner.x, 5);
    expect(frame.defenders.LC.position.y).toBeCloseTo(expectedCorner.y, 5);
  });
});
