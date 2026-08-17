import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "./db.js";
import { createApp } from "./index.js";
import { runMigrations } from "./migrate.js";
import { cleanupTestDb, createTestDb, type TestDatabase } from "./test/db.js";

function createTempDist(): {
  distPath: string;
  fallbackHtml: string;
  tempDir: string;
} {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "playbook-app-test-"));
  const distPath = path.join(tempDir, "dist");
  const fallbackHtml = "<html><body>Playbook</body></html>";

  fs.mkdirSync(path.join(distPath, "assets"), { recursive: true });
  fs.writeFileSync(path.join(distPath, "index.html"), fallbackHtml);
  fs.writeFileSync(path.join(distPath, "assets", "app.js"), "window.app = true;");

  return { distPath, fallbackHtml, tempDir };
}

describe("Express app", () => {
  let testDb: TestDatabase;
  let db: Database;

  beforeEach(async () => {
    testDb = await createTestDb();
    db = testDb.db;
  });

  afterEach(async () => {
    await cleanupTestDb(testDb);
  });

  it("GET /api/health returns ok", async () => {
    const app = createApp(db);
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it("sets baseline security headers without advertising Express", async () => {
    const app = createApp(db);
    const response = await request(app).get("/api/health");

    expect(response.headers["x-powered-by"]).toBeUndefined();
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=()");
  });

  it("serves static dist and falls back to index.html", async () => {
    const { distPath, fallbackHtml, tempDir } = createTempDist();
    const app = createApp(db, { distPath });

    try {
      const response = await request(app).get("/");
      expect(response.status).toBe(200);
      expect(response.text).toBe(fallbackHtml);

      const realAssetResponse = await request(app).get("/assets/app.js");
      expect(realAssetResponse.status).toBe(200);
      expect(realAssetResponse.text).toBe("window.app = true;");

      const assetResponse = await request(app).get("/nonexistent-asset.js");
      expect(assetResponse.status).toBe(200);
      expect(assetResponse.text).toBe(fallbackHtml);

      const apiResponse = await request(app).get("/api/missing");
      expect(apiResponse.status).toBe(404);
      expect(apiResponse.body).toEqual({ ok: false, error: "Not found" });

      const normalizedTraversalResponse =
        await request(app).get("/../etc/passwd");
      expect(normalizedTraversalResponse.status).toBe(200);
      expect(normalizedTraversalResponse.text).toBe(fallbackHtml);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("does not cache index.html entrypoints", async () => {
    const { distPath, tempDir } = createTempDist();
    const app = createApp(db, { distPath });

    try {
      const rootResponse = await request(app).get("/");
      expect(rootResponse.headers["cache-control"]).toContain("no-cache");

      const indexResponse = await request(app).get("/index.html");
      expect(indexResponse.headers["cache-control"]).toContain("no-cache");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("Server startup", () => {
  let testDb: TestDatabase;
  let db: Database;

  beforeEach(async () => {
    testDb = await createTestDb({ migrate: false });
    db = testDb.db;
  });

  afterEach(async () => {
    await cleanupTestDb(testDb);
  });

  it("runs migrations on startup", async () => {
    const pending = await runMigrations(db);
    expect(pending.length).toBeGreaterThanOrEqual(1);
  });
});
