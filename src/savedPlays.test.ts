import { describe, expect, it } from "vitest";
import { createInitialState } from "./editor";
import { DEFAULT_PLAYER_CONFIG } from "./playerConfig";
import {
  isEditorDirty,
  loadPlayIntoEditor,
  playToApiPayload,
} from "./savedPlays";

describe("saved play data", () => {
  it("serializes 2+ QB setup and play context as schema v6", () => {
    const editor = createInitialState();
    editor.setup.snapRecipient = "Y";
    editor.setup.immediatePitchTarget = "Q";
    editor.setup.alternateQbs = ["X"];
    editor.setup.motions.Y = { x: 420, y: 870 };
    editor.setup.twoPlusQbStrategy = "blitz-original-qb";

    const payload = playToApiPayload(editor, "man-normal", DEFAULT_PLAYER_CONFIG);

    expect(payload.schemaVersion).toBe(6);
    if (payload.schemaVersion !== 6) throw new Error("Expected schema v6 payload");
    expect(payload.play.context).toEqual({ field: "normal" });
    expect(payload.play.setup).toEqual(editor.setup);
    expect(payload.play.metadata.defaultDefenseId).toBe("man-normal");
    expect(payload.play.playerConfig).toEqual(DEFAULT_PLAYER_CONFIG);
  });

  it("serializes and loads PAT context", () => {
    const editor = createInitialState({ field: "pat", patPoints: 2 });

    const payload = playToApiPayload(editor, "cover-2-pat", DEFAULT_PLAYER_CONFIG);
    const loaded = loadPlayIntoEditor(payload);

    expect(payload.schemaVersion).toBe(6);
    if (payload.schemaVersion !== 6) throw new Error("Expected schema v6 payload");
    expect(payload.play.context).toEqual({ field: "pat", patPoints: 2 });
    expect(loaded?.editor.context).toEqual({ field: "pat", patPoints: 2 });
    expect(loaded?.metadata.defaultDefenseId).toBe("cover-2-pat");
  });

  it("serializes and loads Cover 2 invert variants as saved default defenses", () => {
    const editor = createInitialState();

    for (const defenseId of [
      "cover-2-invert-normal",
      "cover-2-invert-strong-normal",
      "cover-2-invert-weak-normal",
    ] as const) {
      const payload = playToApiPayload(
        editor,
        defenseId,
        DEFAULT_PLAYER_CONFIG,
      );
      const loaded = loadPlayIntoEditor(payload);

      expect(payload.play.metadata.defaultDefenseId).toBe(defenseId);
      expect(loaded?.metadata.defaultDefenseId).toBe(defenseId);
    }
  });

  it("loads v1 plays with default 2+ QB setup", () => {
    const loaded = loadPlayIntoEditor({
      schemaVersion: 1,
      play: {
        players: {},
        routes: {},
        metadata: { defaultDefenseId: "cover-1-normal" },
      },
    });

    expect(loaded?.editor.setup).toEqual({
      snapRecipient: "Q",
      immediatePitchTarget: null,
      alternateQbs: [],
      motions: {},
      twoPlusQbStrategy: "single-blitzer",
    });
    expect(loaded?.editor.context).toEqual({ field: "normal" });
  });

  it("serializes and loads audible and secondary routes", () => {
    const editor = createInitialState();
    editor.routes.Y = {
      playerId: "Y",
      segments: [
        { start: { x: 280, y: 799.4 }, end: { x: 280, y: 400 } },
      ],
      delayedStart: true,
      audible: {
        anchorSegmentIndex: 0,
        anchorT: 0.5,
        anchorPoint: { x: 280, y: 600 },
        segments: [
          { start: { x: 280, y: 600 }, end: { x: 420, y: 600 } },
        ],
      },
      secondary: {
        holdYards: 5,
        segments: [{ start: { x: 280, y: 400 }, end: { x: 160, y: 400 } }],
      },
    };

    const payload = playToApiPayload(editor, "cover-1-normal", DEFAULT_PLAYER_CONFIG);
    const loaded = loadPlayIntoEditor(payload);

    expect(payload.schemaVersion).toBe(6);
    if (payload.schemaVersion !== 6) throw new Error("Expected schema v6 payload");
    expect(payload.play.routes.Y?.delayedStart).toBe(true);
    expect(payload.play.routes.Y?.audible?.anchorPoint).toEqual({ x: 280, y: 600 });
    expect(payload.play.routes.Y?.secondary?.holdYards).toBe(5);
    expect(loaded?.editor.routes.Y?.audible?.segments[0].end).toEqual({
      x: 420,
      y: 600,
    });
    expect(loaded?.editor.routes.Y?.secondary?.segments[0].end).toEqual({
      x: 160,
      y: 400,
    });
  });

  it("treats delayed starts as dirty state", () => {
    const saved = createInitialState();
    const editor = createInitialState();
    saved.routes.X = {
      playerId: "X",
      segments: [{ start: { x: 80, y: 799.4 }, end: { x: 80, y: 600 } }],
    };
    editor.routes.X = {
      ...saved.routes.X,
      delayedStart: true,
    };

    expect(isEditorDirty(editor, saved)).toBe(true);
  });

  it("treats offensive setup changes as dirty state", () => {
    const saved = createInitialState();
    const editor = createInitialState();
    editor.setup.snapRecipient = "Y";

    expect(isEditorDirty(editor, saved)).toBe(true);
  });

  it("treats play context changes as dirty state", () => {
    const saved = createInitialState();
    const editor = createInitialState({ field: "pat", patPoints: 1 });

    expect(isEditorDirty(editor, saved)).toBe(true);
  });

  it("treats audible route changes as dirty state", () => {
    const saved = createInitialState();
    const editor = createInitialState();
    saved.routes.X = {
      playerId: "X",
      segments: [{ start: { x: 80, y: 799.4 }, end: { x: 80, y: 600 } }],
    };
    editor.routes.X = {
      ...saved.routes.X,
      audible: {
        anchorSegmentIndex: 0,
        anchorT: 1,
        anchorPoint: { x: 80, y: 600 },
        segments: [{ start: { x: 80, y: 600 }, end: { x: 220, y: 600 } }],
      },
    };

    expect(isEditorDirty(editor, saved)).toBe(true);
  });

  it("treats secondary route changes as dirty state", () => {
    const saved = createInitialState();
    const editor = createInitialState();
    saved.routes.X = {
      playerId: "X",
      segments: [{ start: { x: 80, y: 799.4 }, end: { x: 80, y: 600 } }],
    };
    editor.routes.X = {
      ...saved.routes.X,
      secondary: {
        holdYards: 5,
        segments: [{ start: { x: 80, y: 600 }, end: { x: 220, y: 600 } }],
      },
    };

    expect(isEditorDirty(editor, saved)).toBe(true);
  });
});
