import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import type { Database } from "../db.js";
import { createApp } from "../index.js";
import { playResolutionKey } from "../importExport.js";
import { cleanupTestDb, createTestDb, type TestDatabase } from "../test/db.js";

type SuperTestAgent = ReturnType<typeof request.agent>;

function samplePlayData() {
  return {
    schemaVersion: 1,
    play: {
      players: {
        X: {
          id: "X",
          label: "X",
          color: "#000",
          fill: "#fff",
          position: { x: 80, y: 799.4 },
          locked: false,
        },
        Q: {
          id: "Q",
          label: "Q",
          color: "#000",
          fill: "#fff",
          position: { x: 500, y: 930 },
          locked: false,
        },
      },
      routes: {
        X: { playerId: "X", segments: [{ start: { x: 80, y: 799.4 }, end: { x: 80, y: 600 } }] },
      },
      metadata: { defaultDefenseId: "cover-1-normal" },
    },
  };
}

async function signupAs(app: Express, email: string, firstName: string) {
  const agent = request.agent(app);
  const response = await agent
    .post("/api/auth/signup")
    .send({ email, firstName, password: "password123" });
  expect(response.status).toBe(201);
  return agent;
}

async function createPlay(agent: SuperTestAgent, playData: unknown, name = "Test Play") {
  const response = await agent.post("/api/plays").send({ name, description: "Optional", playData });
  expect(response.status).toBe(201);
  return response.body.play as {
    id: number;
    stableId: string;
    name: string;
    description: string | null;
    schemaVersion: number;
    isStarred: boolean;
    playData: unknown;
    createdAt: string;
    updatedAt: string;
  };
}

describe("saved plays API", () => {
  let testDb: TestDatabase;
  let db: Database;

  beforeEach(async () => {
    testDb = await createTestDb();
    db = testDb.db;
  });

  afterEach(async () => {
    await cleanupTestDb(testDb);
  });

  it("requires authentication for every plays endpoint", async () => {
    const app = createApp(db);
    const anon = request(app);

    const list = await anon.get("/api/plays");
    expect(list.status).toBe(401);

    const create = await anon.post("/api/plays").send({ name: "Nope", playData: samplePlayData() });
    expect(create.status).toBe(401);

    const get = await anon.get("/api/plays/1");
    expect(get.status).toBe(401);

    const update = await anon.put("/api/plays/1").send({ name: "Nope" });
    expect(update.status).toBe(401);

    const del = await anon.delete("/api/plays/1");
    expect(del.status).toBe(401);

    const dup = await anon.post("/api/plays/1/duplicate");
    expect(dup.status).toBe(401);
  });

  it("creates, lists, gets, updates, duplicates, and soft-deletes a play", async () => {
    const app = createApp(db);
    const userA = await signupAs(app, "a@example.com", "A");

    const play = await createPlay(userA, samplePlayData(), "Trips Right");
    expect(play.name).toBe("Trips Right");
    expect(play.isStarred).toBe(false);
    expect(play.stableId).toEqual(expect.any(String));
    expect(play.schemaVersion).toBe(1);
    expect(play.playData).toEqual(samplePlayData());

    const list = await userA.get("/api/plays");
    expect(list.status).toBe(200);
    expect(list.body.plays).toHaveLength(1);
    expect(list.body.plays[0].name).toBe("Trips Right");
    expect(list.body.plays[0].isStarred).toBe(false);
    // The library grid now renders a route preview on each card, so the
    // list response includes playData.
    expect(list.body.plays[0].playData).toEqual(samplePlayData());

    const get = await userA.get(`/api/plays/${play.id}`);
    expect(get.status).toBe(200);
    expect(get.body.play.playData).toEqual(samplePlayData());

    const update = await userA.put(`/api/plays/${play.id}`).send({ name: "Trips Right v2" });
    expect(update.status).toBe(200);
    expect(update.body.play.name).toBe("Trips Right v2");

    const star = await userA.put(`/api/plays/${play.id}`).send({ isStarred: true });
    expect(star.status).toBe(200);
    expect(star.body.play.isStarred).toBe(true);

    const unstar = await userA.put(`/api/plays/${play.id}`).send({ isStarred: false });
    expect(unstar.status).toBe(200);
    expect(unstar.body.play.isStarred).toBe(false);

    const dup = await userA.post(`/api/plays/${play.id}/duplicate`);
    expect(dup.status).toBe(201);
    expect(dup.body.play.name).toBe("Trips Right v2 Copy");
    expect(dup.body.play.id).not.toBe(play.id);
    expect(dup.body.play.stableId).not.toBe(play.stableId);
    expect(dup.body.play.isStarred).toBe(false);

    const del = await userA.delete(`/api/plays/${play.id}`);
    expect(del.status).toBe(200);

    const afterDelete = await userA.get("/api/plays");
    expect(afterDelete.body.plays).toHaveLength(1);
    expect(afterDelete.body.plays[0].id).toBe(dup.body.play.id);

    const getDeleted = await userA.get(`/api/plays/${play.id}`);
    expect(getDeleted.status).toBe(404);
  });

  it("prevents a user from accessing another user's plays", async () => {
    const app = createApp(db);
    const userA = await signupAs(app, "a2@example.com", "A2");
    const userB = await signupAs(app, "b2@example.com", "B2");

    const play = await createPlay(userA, samplePlayData(), "Private Play");

    const get = await userB.get(`/api/plays/${play.id}`);
    expect(get.status).toBe(404);

    const update = await userB.put(`/api/plays/${play.id}`).send({ name: "Stolen" });
    expect(update.status).toBe(404);

    const del = await userB.delete(`/api/plays/${play.id}`);
    expect(del.status).toBe(404);

    const dup = await userB.post(`/api/plays/${play.id}/duplicate`);
    expect(dup.status).toBe(404);

    const list = await userB.get("/api/plays");
    expect(list.status).toBe(200);
    expect(list.body.plays).toHaveLength(0);
  });

  it("rejects invalid saved-play schema", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "badschema@example.com", "Bad");

    const missingSchema = await user.post("/api/plays").send({
      name: "Bad",
      playData: { play: {} },
    });
    expect(missingSchema.status).toBe(400);
    expect(missingSchema.body.code).toBe("INVALID_PLAY_DATA");

    const badRouteKey = await user.post("/api/plays").send({
      name: "Bad",
      playData: {
        schemaVersion: 1,
        play: {
          players: {},
          routes: { X: { playerId: "Y", segments: [] } },
          metadata: { defaultDefenseId: null },
        },
      },
    });
    expect(badRouteKey.status).toBe(400);
    expect(badRouteKey.body.code).toBe("INVALID_PLAY_DATA");

    const unsupportedSchema = await user.post("/api/plays").send({
      name: "Bad",
      playData: { schemaVersion: 2, play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } } },
    });
    expect(unsupportedSchema.status).toBe(400);
    expect(unsupportedSchema.body.code).toBe("INVALID_PLAY_DATA");
  });

  it("rejects too-long name but allows empty name", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "badname@example.com", "Bad");

    const emptyName = await user.post("/api/plays").send({ name: "", playData: samplePlayData() });
    expect(emptyName.status).toBe(201);
    expect(emptyName.body.ok).toBe(true);
    expect(emptyName.body.play.name).toBe("");

    const whitespaceName = await user.post("/api/plays").send({ name: "  ", playData: samplePlayData() });
    expect(whitespaceName.status).toBe(201);
    expect(whitespaceName.body.ok).toBe(true);
    expect(whitespaceName.body.play.name).toBe("");

    const longName = "x".repeat(256);
    const tooLong = await user.post("/api/plays").send({ name: longName, playData: samplePlayData() });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.code).toBe("INVALID_INPUT");
  });

  it("exports and imports a play as an app JSON envelope", async () => {
    const app = createApp(db);
    const source = await signupAs(app, "export-source@example.com", "Source");
    const target = await signupAs(app, "export-target@example.com", "Target");
    const play = await createPlay(source, samplePlayData(), "Mesh");
    await source.put(`/api/plays/${play.id}`).send({ isStarred: true }).expect(200);

    const exported = await source.get(`/api/plays/${play.id}/export`).expect(200);
    expect(exported.body.kind).toBe("flag-football-play");
    expect(exported.body.play.stableId).toBe(play.stableId);
    expect(exported.body.play.name).toBe("Mesh");
    expect(exported.body.play.isStarred).toBe(true);

    const preview = await target.post("/api/plays/import/preview").send({ envelope: exported.body }).expect(200);
    expect(preview.body.conflicts).toEqual([]);

    const imported = await target.post("/api/plays/import").send({ envelope: exported.body }).expect(201);
    expect(imported.body.play.name).toBe("Mesh");
    expect(imported.body.play.stableId).toBe(play.stableId);
    expect(imported.body.play.isStarred).toBe(true);
    expect(imported.body.play.playData).toEqual(samplePlayData());
  });

  it("requires an explicit choice before overwriting an existing play import", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "conflict@example.com", "Conflict");
    const play = await createPlay(user, samplePlayData(), "Original");
    const exported = (await user.get(`/api/plays/${play.id}/export`).expect(200)).body;

    await user.put(`/api/plays/${play.id}`).send({ name: "Changed" }).expect(200);

    const preview = await user.post("/api/plays/import/preview").send({ envelope: exported }).expect(200);
    expect(preview.body.conflicts[0]).toEqual(expect.objectContaining({
      kind: "play",
      stableId: play.stableId,
      existing: expect.objectContaining({ deleted: false, name: "Changed" }),
    }));

    const missingChoice = await user.post("/api/plays/import").send({ envelope: exported }).expect(400);
    expect(missingChoice.body.code).toBe("IMPORT_CHOICE_REQUIRED");

    const copied = await user
      .post("/api/plays/import")
      .send({ envelope: exported, resolutions: { [playResolutionKey(play.stableId)]: "copy" } })
      .expect(201);
    expect(copied.body.play.name).toBe("Original");
    expect(copied.body.play.stableId).not.toBe(play.stableId);

    const overwritten = await user
      .post("/api/plays/import")
      .send({ envelope: exported, resolutions: { [playResolutionKey(play.stableId)]: "overwrite" } })
      .expect(201);
    expect(overwritten.body.play.id).toBe(play.id);
    expect(overwritten.body.play.name).toBe("Original");
  });

  it("offers restore when a play import matches a soft-deleted stable id", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "deleted-import@example.com", "Deleted");
    const play = await createPlay(user, samplePlayData(), "Restore Me");
    const exported = (await user.get(`/api/plays/${play.id}/export`).expect(200)).body;
    await user.delete(`/api/plays/${play.id}`).expect(200);

    const preview = await user.post("/api/plays/import/preview").send({ envelope: exported }).expect(200);
    expect(preview.body.conflicts[0].existing.deleted).toBe(true);

    const restored = await user
      .post("/api/plays/import")
      .send({ envelope: exported, resolutions: { [playResolutionKey(play.stableId)]: "overwrite" } })
      .expect(201);
    expect(restored.body.play.id).toBe(play.id);
    expect(restored.body.play.stableId).toBe(play.stableId);

    const list = await user.get("/api/plays").expect(200);
    expect(list.body.plays).toHaveLength(1);
    expect(list.body.plays[0].id).toBe(play.id);
  });

  it("shares plays by pending email with viewer copy/export access and email-bound links", async () => {
    const app = createApp(db);
    const owner = await signupAs(app, "share-owner@example.com", "Owner");
    const play = await createPlay(owner, samplePlayData(), "Shared Mesh");

    const share = await owner
      .post(`/api/plays/${play.id}/shares`)
      .send({ email: "guest@example.com", permission: "viewer" })
      .expect(201);
    expect(share.body.share.link).toContain("/share/play/");
    const token = String(share.body.share.link).split("/").pop();
    await request(app).get(`/api/shares/${token}`).expect(200).expect((response) => {
      expect(response.body).toMatchObject({ resourceType: "play", resourceName: "Shared Mesh", invitedEmail: "guest@example.com", permission: "viewer" });
    });

    const wrongUser = await signupAs(app, "wrong-guest@example.com", "Wrong");
    const wrongLink = await wrongUser.post(`/api/shares/${token}`).expect(403);
    expect(wrongLink.body.code).toBe("WRONG_ACCOUNT");

    const guest = await signupAs(app, "guest@example.com", "Guest");
    const accepted = await guest.post(`/api/shares/${token}`).expect(200);
    expect(accepted.body.resourceType).toBe("play");
    expect(accepted.body.resourceId).toBe(play.id);

    const guestList = await guest.get("/api/plays").expect(200);
    expect(guestList.body.plays).toHaveLength(1);
    expect(guestList.body.plays[0]).toEqual(expect.objectContaining({
      id: play.id,
      name: "Shared Mesh",
      access: expect.objectContaining({
        level: "viewer",
        canEdit: false,
        canDuplicate: true,
        canExport: true,
        canLeave: true,
        vault: "personal",
        canPrint: true,
      }),
    }));

    await guest.put(`/api/plays/${play.id}`).send({ name: "Viewer Edit" }).expect(403);
    await guest.delete(`/api/plays/${play.id}`).expect(403);
    await guest.get(`/api/plays/${play.id}/export`).expect(200);
    const copied = await guest.post(`/api/plays/${play.id}/duplicate`).send({ name: "Guest Copy" }).expect(201);
    expect(copied.body.play.name).toBe("Guest Copy");
    expect(copied.body.play.access.isOwner).toBe(true);
    expect(copied.body.play.access.vault).toBe("personal");

    await guest.post(`/api/plays/${play.id}/leave`).expect(200);
    const afterLeave = await guest.get("/api/plays").expect(200);
    expect(afterLeave.body.plays.map((item: { id: number }) => item.id)).not.toContain(play.id);
  });

  it("requires edit locks for shared play editors and lets owners force unlock", async () => {
    const app = createApp(db);
    const owner = await signupAs(app, "lock-owner@example.com", "Owner");
    const editor = await signupAs(app, "lock-editor@example.com", "Editor");
    const play = await createPlay(owner, samplePlayData(), "Locked Play");

    const share = await owner
      .post(`/api/plays/${play.id}/shares`)
      .send({ email: "lock-editor@example.com", permission: "editor" })
      .expect(201);
    const shareToken = String(share.body.share.link).split("/").pop();
    await editor.post(`/api/shares/${shareToken}`).expect(200);

    const sharedList = await editor.get("/api/plays").expect(200);
    expect(sharedList.body.plays[0].access.level).toBe("editor");

    const noLock = await editor.put(`/api/plays/${play.id}`).send({ name: "No Lock" }).expect(423);
    expect(noLock.body.code).toBe("EDIT_LOCK_REQUIRED");

    const lock = await editor.post(`/api/plays/${play.id}/lock`).expect(200);
    const token = lock.body.lock.token;
    await editor.put(`/api/plays/${play.id}`).send({ name: "Editor Save", lockToken: token }).expect(200);

    const blockedOwner = await owner.post(`/api/plays/${play.id}/lock`).expect(423);
    expect(blockedOwner.body.lock.holder.email).toBe("lock-editor@example.com");

    await owner.post(`/api/plays/${play.id}/lock/force-release`).expect(200);
    await owner.post(`/api/plays/${play.id}/lock`).expect(200);

    const ownerGet = await owner.get(`/api/plays/${play.id}`).expect(200);
    expect(ownerGet.body.play.name).toBe("Editor Save");
  });

  it("rejects invalid play import files", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "invalid-import@example.com", "Invalid");

    const response = await user
      .post("/api/plays/import/preview")
      .send({ envelope: { kind: "flag-football-play", version: 1, play: { playData: {} } } })
      .expect(400);

    expect(response.body.code).toBe("INVALID_IMPORT_FILE");
  });
});
