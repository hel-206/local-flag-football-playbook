import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import type { Database } from "../db.js";
import { createApp } from "../index.js";
import { playResolutionKey, playbookResolutionKey } from "../importExport.js";
import { cleanupTestDb, createTestDb, type TestDatabase } from "../test/db.js";

type SuperTestAgent = ReturnType<typeof request.agent>;

function samplePlayData(label = "X") {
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
        X: { playerId: "X", segments: [{ start: { x: 80, y: 799.4 }, end: { x: label === "X" ? 80 : 120, y: 600 } }] },
      },
      metadata: { defaultDefenseId: "cover-1-normal" },
    },
  };
}

function samplePlaybookData() {
  return {
    schemaVersion: 1,
    dimensions: { widthCm: 11.2, heightCm: 5.5 },
    layout: { rows: 2, columns: 4 },
    pageCount: 1,
    codeColors: ["Yellow", "Red", "Blue", "Green", "White"],
    codeStarts: { Yellow: 12, Red: 37, Blue: 3, Green: 58, White: 91 },
    slots: [
      {
        index: 0,
        sourcePlayId: 42,
        sourcePlayName: "Trips Right",
        customLabel: "Opener",
        playData: samplePlayData(),
      },
    ],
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

async function createPlay(agent: SuperTestAgent, playData: unknown, name = "Trips Right") {
  const response = await agent.post("/api/plays").send({ name, description: "Optional", playData });
  expect(response.status).toBe(201);
  return response.body.play as {
    id: number;
    stableId: string;
    name: string;
    playData: unknown;
  };
}

async function createPlaybook(agent: SuperTestAgent, playbookData: unknown, name = "Big Bowl") {
  const response = await agent.post("/api/playbooks").send({ name, playbookData });
  expect(response.status).toBe(201);
  return response.body.playbook as {
    id: number;
    stableId: string;
    name: string;
    schemaVersion: number;
    playbookData: unknown;
    createdAt: string;
    updatedAt: string;
  };
}

describe("playbooks API", () => {
  let testDb: TestDatabase;
  let db: Database;

  beforeEach(async () => {
    testDb = await createTestDb();
    db = testDb.db;
  });

  afterEach(async () => {
    await cleanupTestDb(testDb);
  });

  it("requires authentication for every playbook endpoint", async () => {
    const app = createApp(db);
    const anon = request(app);

    expect((await anon.get("/api/playbooks")).status).toBe(401);
    expect((await anon.post("/api/playbooks").send({ name: "Nope", playbookData: samplePlaybookData() })).status).toBe(401);
    expect((await anon.get("/api/playbooks/1")).status).toBe(401);
    expect((await anon.put("/api/playbooks/1").send({ name: "Nope" })).status).toBe(401);
    expect((await anon.delete("/api/playbooks/1")).status).toBe(401);
    expect((await anon.post("/api/playbooks/1/duplicate")).status).toBe(401);
  });

  it("creates, lists, gets, updates, duplicates, and soft-deletes a playbook", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "coach@example.com", "Coach");

    const playbook = await createPlaybook(user, samplePlaybookData(), "Big Bowl");
    expect(playbook.name).toBe("Big Bowl");
    expect(playbook.stableId).toEqual(expect.any(String));
    expect(playbook.schemaVersion).toBe(1);
    expect(playbook.playbookData).toEqual(samplePlaybookData());

    const list = await user.get("/api/playbooks");
    expect(list.status).toBe(200);
    expect(list.body.playbooks).toHaveLength(1);
    expect(list.body.playbooks[0].playbookData).toEqual(samplePlaybookData());

    const get = await user.get(`/api/playbooks/${playbook.id}`);
    expect(get.status).toBe(200);
    expect(get.body.playbook.playbookData).toEqual(samplePlaybookData());

    const nextData = { ...samplePlaybookData(), pageCount: 2 };
    const update = await user.put(`/api/playbooks/${playbook.id}`).send({ name: "Big Bowl v2", playbookData: nextData });
    expect(update.status).toBe(200);
    expect(update.body.playbook.name).toBe("Big Bowl v2");
    expect(update.body.playbook.playbookData.pageCount).toBe(2);

    const dup = await user.post(`/api/playbooks/${playbook.id}/duplicate`);
    expect(dup.status).toBe(201);
    expect(dup.body.playbook.name).toBe("Big Bowl v2 Copy");
    expect(dup.body.playbook.id).not.toBe(playbook.id);
    expect(dup.body.playbook.stableId).not.toBe(playbook.stableId);

    const del = await user.delete(`/api/playbooks/${playbook.id}`);
    expect(del.status).toBe(200);

    const afterDelete = await user.get("/api/playbooks");
    expect(afterDelete.body.playbooks).toHaveLength(1);
    expect(afterDelete.body.playbooks[0].id).toBe(dup.body.playbook.id);
  });

  it("prevents a user from accessing another user's playbooks", async () => {
    const app = createApp(db);
    const userA = await signupAs(app, "a-playbook@example.com", "A");
    const userB = await signupAs(app, "b-playbook@example.com", "B");

    const playbook = await createPlaybook(userA, samplePlaybookData());

    expect((await userB.get(`/api/playbooks/${playbook.id}`)).status).toBe(404);
    expect((await userB.put(`/api/playbooks/${playbook.id}`).send({ name: "Stolen" })).status).toBe(404);
    expect((await userB.delete(`/api/playbooks/${playbook.id}`)).status).toBe(404);
    expect((await userB.post(`/api/playbooks/${playbook.id}/duplicate`)).status).toBe(404);
    expect((await userB.get("/api/playbooks")).body.playbooks).toHaveLength(0);
  });

  it("rejects invalid playbook schema", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "bad-playbook@example.com", "Bad");

    const missingSchema = await user.post("/api/playbooks").send({
      name: "Bad",
      playbookData: { pageCount: 1 },
    });
    expect(missingSchema.status).toBe(400);
    expect(missingSchema.body.code).toBe("INVALID_PLAYBOOK_DATA");

    const tooManyPages = await user.post("/api/playbooks").send({
      name: "Bad",
      playbookData: { ...samplePlaybookData(), pageCount: 11 },
    });
    expect(tooManyPages.status).toBe(400);
    expect(tooManyPages.body.code).toBe("INVALID_PLAYBOOK_DATA");

    const tooDenseLayout = await user.post("/api/playbooks").send({
      name: "Bad",
      playbookData: { ...samplePlaybookData(), layout: { rows: 4, columns: 5 } },
    });
    expect(tooDenseLayout.status).toBe(400);
    expect(tooDenseLayout.body.code).toBe("INVALID_PLAYBOOK_DATA");

    const outOfRangeSlot = await user.post("/api/playbooks").send({
      name: "Bad",
      playbookData: { ...samplePlaybookData(), slots: [{ ...samplePlaybookData().slots[0], index: 8 }] },
    });
    expect(outOfRangeSlot.status).toBe(400);
    expect(outOfRangeSlot.body.code).toBe("INVALID_PLAYBOOK_DATA");
  });

  it("accepts legacy playbook data without layout and stores the default layout", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "legacy-playbook@example.com", "Legacy");
    const { layout: _layout, ...legacyData } = samplePlaybookData();

    const playbook = await createPlaybook(user, legacyData);

    expect(playbook.playbookData).toEqual({ ...legacyData, layout: { rows: 2, columns: 4 } });
  });

  it("accepts twelve-slot layouts across the ten-page cap", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "dense-playbook@example.com", "Dense");
    const playbookData = {
      ...samplePlaybookData(),
      layout: { rows: 3, columns: 4 },
      pageCount: 10,
      slots: [{ index: 119, sourcePlayId: null, sourcePlayName: "", playData: null }],
    };

    const playbook = await createPlaybook(user, playbookData);

    expect(playbook.playbookData).toEqual(playbookData);
  });

  it("preserves slot snapshots when the source play changes elsewhere", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "snapshot@example.com", "Snap");
    const firstSnapshot = samplePlaybookData();
    const playbook = await createPlaybook(user, firstSnapshot);

    const changedSourcePlay = samplePlayData("Z");
    expect(changedSourcePlay).not.toEqual(firstSnapshot.slots[0].playData);

    const get = await user.get(`/api/playbooks/${playbook.id}`);
    expect(get.body.playbook.playbookData.slots[0].playData).toEqual(firstSnapshot.slots[0].playData);
  });

  it("requires a non-empty name", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "name-playbook@example.com", "Name");

    const emptyName = await user.post("/api/playbooks").send({ name: "", playbookData: samplePlaybookData() });
    expect(emptyName.status).toBe(400);
    expect(emptyName.body.code).toBe("INVALID_INPUT");
  });

  it("exports stored and refreshed playbook snapshots", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "snapshot-export@example.com", "Snapshot");
    const originalPlayData = samplePlayData("X");
    const play = await createPlay(user, originalPlayData, "Original Source");
    const playbookData = {
      ...samplePlaybookData(),
      slots: [{
        ...samplePlaybookData().slots[0],
        sourcePlayId: play.id,
        sourcePlayName: play.name,
        playData: originalPlayData,
      }],
    };
    const playbook = await createPlaybook(user, playbookData, "Export Book");
    const changedPlayData = samplePlayData("Z");
    await user.put(`/api/plays/${play.id}`).send({ playData: changedPlayData }).expect(200);

    const stored = await user.get(`/api/playbooks/${playbook.id}/export?snapshotMode=stored`).expect(200);
    expect(stored.body.kind).toBe("flag-football-playbook");
    expect(stored.body.snapshotMode).toBe("stored");
    expect(stored.body.playbook.stableId).toBe(playbook.stableId);
    expect(stored.body.playbook.playbookData.slots[0].playData).toEqual(originalPlayData);
    expect(stored.body.plays[0].stableId).toBe(play.stableId);
    expect(stored.body.plays[0].playData).toEqual(originalPlayData);

    const refreshed = await user.get(`/api/playbooks/${playbook.id}/export?snapshotMode=refresh`).expect(200);
    expect(refreshed.body.snapshotMode).toBe("refresh");
    expect(refreshed.body.playbook.playbookData.slots[0].playData).toEqual(changedPlayData);
    expect(refreshed.body.plays[0].playData).toEqual(changedPlayData);
  });

  it("imports a playbook and relinks embedded plays to the importing user", async () => {
    const app = createApp(db);
    const source = await signupAs(app, "playbook-source@example.com", "Source");
    const target = await signupAs(app, "playbook-target@example.com", "Target");
    const play = await createPlay(source, samplePlayData(), "Imported Slot");
    const playbook = await createPlaybook(source, {
      ...samplePlaybookData(),
      slots: [{
        ...samplePlaybookData().slots[0],
        sourcePlayId: play.id,
        sourcePlayName: play.name,
        playData: play.playData,
      }],
    }, "Transfer Book");
    const exported = (await source.get(`/api/playbooks/${playbook.id}/export?snapshotMode=stored`).expect(200)).body;

    const preview = await target.post("/api/playbooks/import/preview").send({ envelope: exported }).expect(200);
    expect(preview.body.conflicts).toEqual([]);

    const imported = await target.post("/api/playbooks/import").send({ envelope: exported }).expect(201);
    expect(imported.body.playbook.name).toBe("Transfer Book");
    expect(imported.body.playbook.stableId).toBe(playbook.stableId);

    const targetPlays = await target.get("/api/plays").expect(200);
    expect(targetPlays.body.plays).toHaveLength(1);
    expect(targetPlays.body.plays[0].stableId).toBe(play.stableId);
    expect(imported.body.playbook.playbookData.slots[0].sourcePlayId).toBe(targetPlays.body.plays[0].id);
    expect(imported.body.playbook.playbookData.slots[0].sourcePlayName).toBe("Imported Slot");
  });

  it("requires choices and restores soft-deleted playbook imports atomically", async () => {
    const app = createApp(db);
    const user = await signupAs(app, "playbook-restore@example.com", "Restore");
    const play = await createPlay(user, samplePlayData(), "Restore Slot");
    const playbook = await createPlaybook(user, {
      ...samplePlaybookData(),
      slots: [{
        ...samplePlaybookData().slots[0],
        sourcePlayId: play.id,
        sourcePlayName: play.name,
        playData: play.playData,
      }],
    }, "Restore Book");
    const exported = (await user.get(`/api/playbooks/${playbook.id}/export?snapshotMode=stored`).expect(200)).body;

    await user.delete(`/api/playbooks/${playbook.id}`).expect(200);
    await user.delete(`/api/plays/${play.id}`).expect(200);

    const preview = await user.post("/api/playbooks/import/preview").send({ envelope: exported }).expect(200);
    expect(preview.body.conflicts).toHaveLength(2);
    expect(preview.body.conflicts.map((conflict: { existing: { deleted: boolean } }) => conflict.existing.deleted)).toEqual([true, true]);

    const missingChoice = await user.post("/api/playbooks/import").send({ envelope: exported }).expect(400);
    expect(missingChoice.body.code).toBe("IMPORT_CHOICE_REQUIRED");

    const restored = await user
      .post("/api/playbooks/import")
      .send({
        envelope: exported,
        resolutions: {
          [playbookResolutionKey(playbook.stableId)]: "overwrite",
          [playResolutionKey(play.stableId)]: "overwrite",
        },
      })
      .expect(201);
    expect(restored.body.playbook.id).toBe(playbook.id);
    expect(restored.body.playbook.playbookData.slots[0].sourcePlayId).toBe(play.id);

    const list = await user.get("/api/playbooks").expect(200);
    expect(list.body.playbooks).toHaveLength(1);
    expect(list.body.playbooks[0].id).toBe(playbook.id);
  });

  it("shares playbooks without implicitly sharing source plays", async () => {
    const app = createApp(db);
    const owner = await signupAs(app, "book-owner@example.com", "Owner");
    const guest = await signupAs(app, "book-guest@example.com", "Guest");
    const sourcePlay = await createPlay(owner, samplePlayData(), "Owner Source");
    const playbook = await createPlaybook(owner, {
      ...samplePlaybookData(),
      slots: [{
        ...samplePlaybookData().slots[0],
        sourcePlayId: sourcePlay.id,
        sourcePlayName: sourcePlay.name,
        playData: sourcePlay.playData,
      }],
    }, "Shared Book");

    const share = await owner
      .post(`/api/playbooks/${playbook.id}/shares`)
      .send({ email: "book-guest@example.com", permission: "viewer" })
      .expect(201);
    const token = String(share.body.share.link).split("/").pop();
    await guest.post(`/api/shares/${token}`).expect(200);

    const guestBooks = await guest.get("/api/playbooks").expect(200);
    expect(guestBooks.body.playbooks).toHaveLength(1);
    expect(guestBooks.body.playbooks[0].access).toEqual(expect.objectContaining({
      level: "viewer",
      canEdit: false,
      canDuplicate: true,
      canExport: true,
      vault: "personal",
      canPrint: true,
    }));

    const guestPlays = await guest.get("/api/plays").expect(200);
    expect(guestPlays.body.plays).toHaveLength(0);

    await guest.get(`/api/playbooks/${playbook.id}/export?snapshotMode=stored`).expect(200);
    await guest.get(`/api/playbooks/${playbook.id}/export?snapshotMode=refresh`).expect(403);

    const copy = await guest.post(`/api/playbooks/${playbook.id}/duplicate`).send({ name: "Guest Book Copy" }).expect(201);
    expect(copy.body.playbook.name).toBe("Guest Book Copy");
    expect(copy.body.playbook.access.isOwner).toBe(true);
    expect(copy.body.playbook.access.vault).toBe("personal");
  });

  it("lets shared playbook editors save snapshots from their own accessible plays under a lock", async () => {
    const app = createApp(db);
    const owner = await signupAs(app, "book-lock-owner@example.com", "Owner");
    const editor = await signupAs(app, "book-lock-editor@example.com", "Editor");
    const playbook = await createPlaybook(owner, samplePlaybookData(), "Editable Book");
    const editorPlay = await createPlay(editor, samplePlayData("Z"), "Editor Play");

    const share = await owner
      .post(`/api/playbooks/${playbook.id}/shares`)
      .send({ email: "book-lock-editor@example.com", permission: "viewer" })
      .expect(201);
    const token = String(share.body.share.link).split("/").pop();
    await editor.post(`/api/shares/${token}`).expect(200);

    await editor.put(`/api/playbooks/${playbook.id}`).send({ name: "Nope" }).expect(403);
    await owner
      .patch(`/api/playbooks/${playbook.id}/shares/${share.body.share.id}`)
      .send({ permission: "editor" })
      .expect(200);

    const noLock = await editor.put(`/api/playbooks/${playbook.id}`).send({ name: "No Lock" }).expect(423);
    expect(noLock.body.code).toBe("EDIT_LOCK_REQUIRED");

    const lock = await editor.post(`/api/playbooks/${playbook.id}/lock`).expect(200);
    const nextData = {
      ...samplePlaybookData(),
      slots: [{
        ...samplePlaybookData().slots[0],
        sourcePlayId: editorPlay.id,
        sourcePlayName: editorPlay.name,
        playData: editorPlay.playData,
      }],
    };

    await editor
      .put(`/api/playbooks/${playbook.id}`)
      .send({ name: "Editor Book", playbookData: nextData, lockToken: lock.body.lock.token })
      .expect(200);

    const ownerView = await owner.get(`/api/playbooks/${playbook.id}`).expect(200);
    expect(ownerView.body.playbook.name).toBe("Editor Book");
    expect(ownerView.body.playbook.playbookData.slots[0].sourcePlayId).toBe(editorPlay.id);

    await owner.delete(`/api/playbooks/${playbook.id}/shares/${share.body.share.id}`).expect(200);
    const editorBooks = await editor.get("/api/playbooks").expect(200);
    expect(editorBooks.body.playbooks.map((item: { id: number }) => item.id)).not.toContain(playbook.id);
  });
});
