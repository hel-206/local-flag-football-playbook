import { describe, expect, it } from "vitest";
import { validatePlayData } from "./schema.js";

describe("play data schema", () => {
  it("accepts saved play schema v2 with 2+ QB setup", () => {
    const data = validatePlayData({
      schemaVersion: 2,
      play: {
        players: {},
        routes: {},
        metadata: { defaultDefenseId: "cover-1-normal" },
        setup: {
          snapRecipient: "Y",
          immediatePitchTarget: "Q",
          alternateQbs: ["X", "Z"],
          motions: { Y: { x: 400, y: 850 } },
          twoPlusQbStrategy: "blitz-original-qb",
        },
      },
    });

    expect(data.schemaVersion).toBe(2);
  });

  it("accepts saved play schema v3 with PAT context and defense", () => {
    const data = validatePlayData({
      schemaVersion: 3,
      play: {
        context: { field: "pat", patPoints: 2 },
        players: {},
        routes: {},
        metadata: { defaultDefenseId: "quarters-pat" },
        setup: {
          snapRecipient: "Q",
          immediatePitchTarget: null,
          alternateQbs: [],
          motions: {},
          twoPlusQbStrategy: "single-blitzer",
        },
      },
    });

    expect(data.schemaVersion).toBe(3);
  });

  it("accepts Cover 2 invert variants as saved default defenses", () => {
    for (const defenseId of [
      "cover-2-invert-normal",
      "cover-2-invert-strong-normal",
      "cover-2-invert-weak-normal",
    ] as const) {
      const data = validatePlayData({
        schemaVersion: 3,
        play: {
          context: { field: "normal" },
          players: {},
          routes: {},
          metadata: { defaultDefenseId: defenseId },
          setup: {
            snapRecipient: "Q",
            immediatePitchTarget: null,
            alternateQbs: [],
            motions: {},
            twoPlusQbStrategy: "single-blitzer",
          },
        },
      });

      expect(data.play.metadata.defaultDefenseId).toBe(defenseId);
    }
  });

  it("keeps accepting saved play schema v1", () => {
    const data = validatePlayData({
      schemaVersion: 1,
      play: {
        players: {},
        routes: {},
        metadata: { defaultDefenseId: null },
      },
    });

    expect(data.schemaVersion).toBe(1);
  });

  it("accepts saved play schema v4 with an audible route", () => {
    const data = validatePlayData({
      schemaVersion: 4,
      play: {
        context: { field: "normal" },
        players: {},
        routes: {
          Y: {
            playerId: "Y",
            segments: [{ start: { x: 280, y: 800 }, end: { x: 280, y: 400 } }],
            audible: {
              anchorSegmentIndex: 0,
              anchorT: 0.5,
              anchorPoint: { x: 280, y: 600 },
              segments: [{ start: { x: 280, y: 600 }, end: { x: 420, y: 600 } }],
            },
          },
        },
        metadata: { defaultDefenseId: "cover-1-normal" },
        setup: {
          snapRecipient: "Q",
          immediatePitchTarget: null,
          alternateQbs: [],
          motions: {},
          twoPlusQbStrategy: "single-blitzer",
        },
      },
    });

    expect(data.schemaVersion).toBe(4);
  });

  it("accepts saved play schema v5 with audible and secondary routes", () => {
    const data = validatePlayData({
      schemaVersion: 5,
      play: {
        context: { field: "normal" },
        players: {},
        routes: {
          Y: {
            playerId: "Y",
            segments: [{ start: { x: 280, y: 800 }, end: { x: 280, y: 400 } }],
            audible: {
              anchorSegmentIndex: 0,
              anchorT: 0.5,
              anchorPoint: { x: 280, y: 600 },
              segments: [{ start: { x: 280, y: 600 }, end: { x: 420, y: 600 } }],
            },
            secondary: {
              holdYards: 5,
              segments: [{ start: { x: 280, y: 400 }, end: { x: 160, y: 400 } }],
            },
          },
        },
        metadata: { defaultDefenseId: "cover-1-normal" },
        setup: {
          snapRecipient: "Q",
          immediatePitchTarget: null,
          alternateQbs: [],
          motions: {},
          twoPlusQbStrategy: "single-blitzer",
        },
      },
    });

    expect(data.schemaVersion).toBe(5);
  });

  it("accepts saved play schema v4 with a delayed start", () => {
    const data = validatePlayData({
      schemaVersion: 4,
      play: {
        context: { field: "normal" },
        players: {},
        routes: {
          Y: {
            playerId: "Y",
            segments: [{ start: { x: 280, y: 800 }, end: { x: 280, y: 400 } }],
            delayedStart: true,
          },
        },
        metadata: { defaultDefenseId: "cover-1-normal" },
        setup: {
          snapRecipient: "Q",
          immediatePitchTarget: null,
          alternateQbs: [],
          motions: {},
          twoPlusQbStrategy: "single-blitzer",
        },
      },
    });

    expect(data.schemaVersion).toBe(4);
    const delayedStartRoute = data.play.routes.Y as
      | { delayedStart?: boolean }
      | undefined;
    expect(delayedStartRoute?.delayedStart).toBe(true);
  });

  it("rejects v4 audible anchors outside the main route", () => {
    expect(() =>
      validatePlayData({
        schemaVersion: 4,
        play: {
          context: { field: "normal" },
          players: {},
          routes: {
            Y: {
              playerId: "Y",
              segments: [{ start: { x: 280, y: 800 }, end: { x: 280, y: 400 } }],
              audible: {
                anchorSegmentIndex: 1,
                anchorT: 0.5,
                anchorPoint: { x: 280, y: 600 },
                segments: [{ start: { x: 280, y: 600 }, end: { x: 420, y: 600 } }],
              },
            },
          },
          metadata: { defaultDefenseId: "cover-1-normal" },
          setup: {
            snapRecipient: "Q",
            immediatePitchTarget: null,
            alternateQbs: [],
            motions: {},
            twoPlusQbStrategy: "single-blitzer",
          },
        },
      }),
    ).toThrow("Audible anchor segment out of range");
  });
});
