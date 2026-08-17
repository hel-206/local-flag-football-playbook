import { describe, expect, it, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { createApp } from "../index.js";
import type { Database } from "../db.js";
import { cleanupTestDb, createTestDb, type TestDatabase } from "../test/db.js";

async function signupAs(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const response = await agent
    .post("/api/auth/signup")
    .send({ email, firstName: "Test", password: "password123" });
  expect(response.status).toBe(201);
  return agent;
}

function samplePlayData(playerConfig: Record<string, { label: string; color: string; fill: string }>) {
  return {
    schemaVersion: 6,
    play: {
      context: { field: "normal" },
      players: {
        X: {
          id: "X",
          label: "X",
          color: "#e83d43",
          fill: "#ffe8e8",
          position: { x: 80, y: 799.4 },
          locked: false,
        },
        Y: {
          id: "Y",
          label: "Y",
          color: "#5c9f31",
          fill: "#edf8e6",
          position: { x: 280, y: 799.4 },
          locked: false,
        },
        C: {
          id: "C",
          label: "C",
          color: "#ef7b28",
          fill: "#fff0e5",
          position: { x: 500, y: 799.4 },
          locked: true,
        },
        Z: {
          id: "Z",
          label: "Z",
          color: "#336f9f",
          fill: "#e8f2f9",
          position: { x: 920, y: 799.4 },
          locked: false,
        },
        Q: {
          id: "Q",
          label: "Q",
          color: "#41464d",
          fill: "#f0f1f2",
          position: { x: 500, y: 930 },
          locked: false,
        },
      },
      routes: {},
      setup: {
        snapRecipient: "Q",
        immediatePitchTarget: null,
        alternateQbs: [],
        motions: {},
        twoPlusQbStrategy: "single-blitzer",
      },
      metadata: { defaultDefenseId: null },
      playerConfig,
    },
  };
}

describe("settings API", () => {
  let testDb: TestDatabase;
  let db: Database;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    testDb = await createTestDb();
    db = testDb.db;
    app = createApp(db);
  });

  afterEach(async () => {
    await cleanupTestDb(testDb);
  });

  it("returns default settings for a signed-in user", async () => {
    const agent = await signupAs(app, "test@example.com");
    const response = await agent.get("/api/settings").expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.settings.playerConfig).toEqual({
      X: { label: "X", color: "#e83d43", fill: "#ffe8e8" },
      Y: { label: "Y", color: "#5c9f31", fill: "#edf8e6" },
      C: { label: "C", color: "#ef7b28", fill: "#fff0e5" },
      Z: { label: "Z", color: "#336f9f", fill: "#e8f2f9" },
      Q: { label: "Q", color: "#41464d", fill: "#f0f1f2" },
    });
    expect(response.body.settings.playerConfigExtras).toEqual({
      audibleColor: "#7c3aed",
    });
  });

  it("rejects requests from guests", async () => {
    const response = await request(app).get("/api/settings").expect(401);
    expect(response.body.ok).toBe(false);
    expect(response.body.code).toBe("UNAUTHORIZED");
  });

  it("updates settings for a signed-in user", async () => {
    const agent = await signupAs(app, "test@example.com");
    const newConfig = {
      X: { label: "1", color: "#e83d43", fill: "#ffe8e8" },
      Y: { label: "2", color: "#5c9f31", fill: "#edf8e6" },
      C: { label: "C", color: "#ef7b28", fill: "#fff0e5" },
      Z: { label: "3", color: "#336f9f", fill: "#e8f2f9" },
      Q: { label: "Q", color: "#41464d", fill: "#f0f1f2" },
    };

    const response = await agent
      .put("/api/settings")
      .send({ playerConfig: newConfig, playerConfigExtras: { audibleColor: "#ff0000" }, applyToAllPlays: false })
      .expect(200);

    expect(response.body.ok).toBe(true);
    expect(response.body.settings.playerConfig).toEqual(newConfig);
    expect(response.body.settings.playerConfigExtras).toEqual({ audibleColor: "#ff0000" });

    const getResponse = await agent.get("/api/settings").expect(200);
    expect(getResponse.body.settings.playerConfig).toEqual(newConfig);
    expect(getResponse.body.settings.playerConfigExtras).toEqual({ audibleColor: "#ff0000" });
  });

  it("validates missing player config entries", async () => {
    const agent = await signupAs(app, "test@example.com");
    const badConfig = {
      X: { label: "1", color: "#e83d43", fill: "#ffe8e8" },
      Y: { label: "2", color: "#5c9f31", fill: "#edf8e6" },
      C: { label: "C", color: "#ef7b28", fill: "#fff0e5" },
      Z: { label: "3", color: "#336f9f", fill: "#e8f2f9" },
    };

    const response = await agent
      .put("/api/settings")
      .send({ playerConfig: badConfig, applyToAllPlays: false })
      .expect(400);

    expect(response.body.ok).toBe(false);
    expect(response.body.code).toBe("INVALID_INPUT");
  });

  it("applies config to all plays when requested", async () => {
    const agent = await signupAs(app, "test@example.com");
    const newConfig = {
      X: { label: "Alpha", color: "#111111", fill: "#eeeeee" },
      Y: { label: "Beta", color: "#222222", fill: "#eeeeee" },
      C: { label: "C", color: "#ef7b28", fill: "#fff0e5" },
      Z: { label: "Gamma", color: "#333333", fill: "#eeeeee" },
      Q: { label: "Q", color: "#41464d", fill: "#f0f1f2" },
    };

    const defaultConfig = {
      X: { label: "X", color: "#e83d43", fill: "#ffe8e8" },
      Y: { label: "Y", color: "#5c9f31", fill: "#edf8e6" },
      C: { label: "C", color: "#ef7b28", fill: "#fff0e5" },
      Z: { label: "Z", color: "#336f9f", fill: "#e8f2f9" },
      Q: { label: "Q", color: "#41464d", fill: "#f0f1f2" },
    };

    const playResponse = await agent
      .post("/api/plays")
      .send({ name: "Test play", playData: samplePlayData(defaultConfig) })
      .expect(201);

    const playId = playResponse.body.play.id;

    await agent
      .put("/api/settings")
      .send({ playerConfig: newConfig, playerConfigExtras: { audibleColor: "#111111" }, applyToAllPlays: true })
      .expect(200);

    const getPlayResponse = await agent.get(`/api/plays/${playId}`).expect(200);

    expect(getPlayResponse.body.play.playData.schemaVersion).toBe(6);
    expect(getPlayResponse.body.play.playData.play.playerConfig).toEqual(
      newConfig,
    );
  });
});
