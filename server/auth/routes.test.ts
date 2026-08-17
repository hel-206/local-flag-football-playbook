import crypto from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db.js";
import { createApp } from "../index.js";
import { cleanupTestDb, createTestDb, type TestDatabase } from "../test/db.js";
import type { MailConfig } from "./mail.js";

const TEST_MAIL_CONFIG: MailConfig = {
  baseUrl: "https://playbook.example",
  host: "smtp.example",
  port: 587,
  secure: false,
  password: "test",
  from: "no-reply@example.com",
};

describe("auth routes", () => {
  let testDb: TestDatabase;
  let db: Database;

  beforeEach(async () => {
    testDb = await createTestDb();
    db = testDb.db;
  });

  afterEach(async () => {
    await cleanupTestDb(testDb);
  });

  it("signs up a new user, creates a session, and returns the user", async () => {
    const app = createApp(db);
    const response = await request(app).post("/api/auth/signup").send({
      email: "test@example.com",
      firstName: "Test",
      password: "password123",
    });

    expect(response.status).toBe(201);
    expect(response.body.ok).toBe(true);
    expect(response.body.user).toMatchObject({
      email: "test@example.com",
      firstName: "Test",
      role: "user",
    });
    expect(response.body.user.id).toBeDefined();
    expect(response.headers["set-cookie"]).toBeDefined();
  });

  it("logs in an existing user and creates a session", async () => {
    const app = createApp(db);
    await request(app).post("/api/auth/signup").send({
      email: "login@example.com",
      firstName: "Login",
      password: "password123",
    });

    const response = await request(app).post("/api/auth/login").send({
      email: "login@example.com",
      password: "password123",
    });

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(response.body.user.email).toBe("login@example.com");
    expect(response.headers["set-cookie"]).toBeDefined();
  });

  it("logs out the current session and clears the cookie", async () => {
    const app = createApp(db);
    const signupResponse = await request(app).post("/api/auth/signup").send({
      email: "logout@example.com",
      firstName: "Logout",
      password: "password123",
    });

    const cookie = signupResponse.headers["set-cookie"] as unknown as string[] | undefined;

    const logoutResponse = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", cookie ?? [])
      .send();

    expect(logoutResponse.status).toBe(200);
    expect(logoutResponse.body.ok).toBe(true);
    expect(logoutResponse.headers["set-cookie"]).toBeDefined();
  });

  it("returns user null when signed out", async () => {
    const app = createApp(db);
    const response = await request(app).get("/api/me");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, user: null });
  });

  it("returns the current user when signed in", async () => {
    const app = createApp(db);
    const signupResponse = await request(app).post("/api/auth/signup").send({
      email: "me@example.com",
      firstName: "Me",
      password: "password123",
    });

    const cookie = signupResponse.headers["set-cookie"] as unknown as string[] | undefined;
    const response = await request(app)
      .get("/api/me")
      .set("Cookie", cookie ?? []);

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(response.body.user.email).toBe("me@example.com");
  });

  it("prevents duplicate signups with different cases", async () => {
    const app = createApp(db);
    await request(app).post("/api/auth/signup").send({
      email: "Dup@Example.com",
      firstName: "Dup",
      password: "password123",
    });

    const response = await request(app).post("/api/auth/signup").send({
      email: "dup@example.com",
      firstName: "Dup2",
      password: "password123",
    });

    expect(response.status).toBe(409);
    expect(response.body.ok).toBe(false);
  });

  it("makes a case-insensitive configured admin signup an admin", async () => {
    const app = createApp(db, { adminEmail: "Coach@Example.com" });
    const response = await request(app).post("/api/auth/signup").send({
      email: "coach@example.com",
      firstName: "Coach",
      password: "password123",
    });

    expect(response.status).toBe(201);
    expect(response.body.user.role).toBe("admin");
  });

  it("keeps a non-configured signup as an ordinary user", async () => {
    const app = createApp(db, { adminEmail: "coach@example.com" });
    const response = await request(app).post("/api/auth/signup").send({
      email: "player@example.com",
      firstName: "Player",
      password: "password123",
    });

    expect(response.status).toBe(201);
    expect(response.body.user.role).toBe("user");
  });

  it("does not create a second admin after initial setup", async () => {
    const firstApp = createApp(db, { adminEmail: "first@example.com" });
    await request(firstApp).post("/api/auth/signup").send({
      email: "first@example.com",
      firstName: "First",
      password: "password123",
    });
    const secondApp = createApp(db, { adminEmail: "second@example.com" });
    const response = await request(secondApp).post("/api/auth/signup").send({
      email: "second@example.com",
      firstName: "Second",
      password: "password123",
    });

    expect(response.status).toBe(201);
    expect(response.body.user.role).toBe("user");
  });

  it("rejects signups with short passwords", async () => {
    const app = createApp(db);
    const response = await request(app).post("/api/auth/signup").send({
      email: "short@example.com",
      firstName: "Short",
      password: "short",
    });

    expect(response.status).toBe(400);
    expect(response.body.ok).toBe(false);
  });

  it("rejects invalid login credentials", async () => {
    const app = createApp(db);
    const response = await request(app).post("/api/auth/login").send({
      email: "nope@example.com",
      password: "wrongpassword",
    });

    expect(response.status).toBe(401);
    expect(response.body.ok).toBe(false);
  });

  it("reports password recovery unavailable without SMTP configuration", async () => {
    const app = createApp(db);
    await request(app).post("/api/auth/signup").send({
      email: "known@example.com",
      firstName: "Known",
      password: "password123",
    });
    const known = await request(app)
      .post("/api/auth/password-reset/request")
      .send({ email: "known@example.com" });
    const unknown = await request(app)
      .post("/api/auth/password-reset/request")
      .send({ email: "unknown@example.com" });

    expect(known.status).toBe(503);
    expect(known.body.code).toBe("PASSWORD_RESET_UNAVAILABLE");
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
  });

  it("reports only whether password recovery is available", async () => {
    const unavailable = await request(createApp(db))
      .get("/api/auth/password-reset/status");
    const available = await request(createApp(db, { mail: { config: TEST_MAIL_CONFIG } }))
      .get("/api/auth/password-reset/status");

    expect(unavailable.body).toEqual({ available: false });
    expect(available.body).toEqual({ available: true });
  });

  it("issues a hashed one-use reset token asynchronously and revokes every session", async () => {
    let capturedToken = "";
    const sendPasswordReset = vi.fn(async (_config, _email, token: string) => {
      capturedToken = token;
    });
    const app = createApp(db, {
      mail: {
        config: TEST_MAIL_CONFIG,
        sendPasswordReset,
      },
    });
    const signup = await request(app).post("/api/auth/signup").send({ email: "reset@example.com", firstName: "Reset", password: "oldpassword123" });
    const response = await request(app).post("/api/auth/password-reset/request").send({ email: "reset@example.com" });
    expect(response.status).toBe(202);
    await vi.waitFor(() => expect(capturedToken).not.toBe(""));
    const stored = await db.prepare("SELECT token_hash FROM password_reset_tokens").get() as { token_hash: string };
    expect(stored.token_hash).not.toContain(capturedToken);
    expect(stored.token_hash).toHaveLength(64);
    const confirm = await request(app).post("/api/auth/password-reset/confirm").send({ token: capturedToken, password: "newpassword123", passwordConfirmation: "newpassword123" });
    expect(confirm.status).toBe(200);
    expect((await request(app).post("/api/auth/login").send({ email: "reset@example.com", password: "oldpassword123" })).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ email: "reset@example.com", password: "newpassword123" })).status).toBe(200);
    expect((await request(app).get("/api/me").set("Cookie", signup.headers["set-cookie"] ?? [])).body.user).toBeNull();
    expect((await request(app).post("/api/auth/password-reset/confirm").send({ token: capturedToken, password: "another123", passwordConfirmation: "another123" })).status).toBe(400);
    expect(await db.prepare("SELECT COUNT(*)::int AS count FROM password_reset_tokens").get()).toEqual({ count: 0 });
  });

  it("returns the same configured response for existing and unknown accounts", async () => {
    const sendPasswordReset = vi.fn(async () => undefined);
    const app = createApp(db, {
      mail: { config: TEST_MAIL_CONFIG, sendPasswordReset },
    });
    await request(app).post("/api/auth/signup").send({ email: "known@example.com", firstName: "Known", password: "password123" });
    const known = await request(app).post("/api/auth/password-reset/request").send({ email: "known@example.com" });
    const unknown = await request(app).post("/api/auth/password-reset/request").send({ email: "unknown@example.com" });
    expect(known.status).toBe(unknown.status);
    expect(known.body).toEqual(unknown.body);
    await vi.waitFor(() => expect(sendPasswordReset).toHaveBeenCalledTimes(1));
    expect(sendPasswordReset).toHaveBeenCalledWith(
      TEST_MAIL_CONFIG,
      "known@example.com",
      expect.any(String),
    );
  });

  it("rejects expired reset tokens", async () => {
    const app = createApp(db, { mail: { config: TEST_MAIL_CONFIG } });
    const signup = await request(app).post("/api/auth/signup").send({
      email: "expired@example.com",
      firstName: "Expired",
      password: "password123",
    });
    const rawToken = "expired-token";
    const hash = crypto.createHash("sha256").update(rawToken).digest("hex");
    await db.prepare(
      "INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, now() - interval '1 minute')",
    ).run(hash, signup.body.user.id);

    const response = await request(app)
      .post("/api/auth/password-reset/confirm")
      .send({
        token: rawToken,
        password: "newpassword123",
        passwordConfirmation: "newpassword123",
      });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("INVALID_RESET_TOKEN");
  });

  it("throttles repeated reset emails without revealing the limit", async () => {
    const sendPasswordReset = vi.fn(async () => undefined);
    const app = createApp(db, {
      mail: { config: TEST_MAIL_CONFIG, sendPasswordReset },
    });
    await request(app).post("/api/auth/signup").send({
      email: "throttle@example.com",
      firstName: "Throttle",
      password: "password123",
    });

    const responses = [];
    for (let index = 0; index < 6; index += 1) {
      responses.push(await request(app)
        .post("/api/auth/password-reset/request")
        .send({ email: "throttle@example.com" }));
    }

    expect(new Set(responses.map((response) => response.status))).toEqual(new Set([202]));
    expect(new Set(responses.map((response) => JSON.stringify(response.body))).size).toBe(1);
    await vi.waitFor(() => expect(sendPasswordReset).toHaveBeenCalledTimes(5));
  });
});

describe("admin routes", () => {
  let testDb: TestDatabase;
  let db: Database;

  beforeEach(async () => {
    testDb = await createTestDb();
    db = testDb.db;
  });

  afterEach(async () => {
    await cleanupTestDb(testDb);
  });

  async function createAdmin(app: ReturnType<typeof createApp>) {
    const response = await request(app).post("/api/auth/signup").send({
      email: "admin@example.com",
      firstName: "Admin",
      password: "adminpassword123",
    });

    // Promote the test user to admin directly in the database so tests do not
    // depend on the reserved seed email.
    await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(
      response.body.user.id,
    );

    return {
      id: response.body.user.id as number,
      cookie: response.headers["set-cookie"] as unknown as string[] | undefined,
    };
  }

  async function createRegularUser(
    app: ReturnType<typeof createApp>,
    email: string,
  ) {
    const response = await request(app).post("/api/auth/signup").send({
      email,
      firstName: "Regular",
      password: "regularpassword123",
    });

    return {
      id: response.body.user.id as number,
      cookie: response.headers["set-cookie"] as unknown as string[] | undefined,
    };
  }

  it("allows an admin to list users", async () => {
    const app = createApp(db);
    const { cookie } = await createAdmin(app);
    await createRegularUser(app, "user1@example.com");
    await createRegularUser(app, "user2@example.com");

    const response = await request(app)
      .get("/api/admin/users")
      .set("Cookie", cookie ?? []);

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(response.body.users).toHaveLength(3);
    expect(response.body.users.map((u: { email: string }) => u.email)).toContain(
      "user1@example.com",
    );
    expect(response.body.users.map((u: { email: string }) => u.email)).toContain(
      "user2@example.com",
    );
  });

  it("prevents a non-admin from listing users", async () => {
    const app = createApp(db);
    const { cookie } = await createRegularUser(app, "regular@example.com");

    const response = await request(app)
      .get("/api/admin/users")
      .set("Cookie", cookie ?? []);

    expect(response.status).toBe(403);
    expect(response.body.ok).toBe(false);
  });

  it("allows an admin to reset a user's password", async () => {
    const app = createApp(db);
    const { cookie } = await createAdmin(app);
    const targetUser = await createRegularUser(app, "target@example.com");

    const resetResponse = await request(app)
      .post(`/api/admin/users/${targetUser.id}/reset-password`)
      .set("Cookie", cookie ?? []);

    expect(resetResponse.status).toBe(200);
    expect(resetResponse.body.ok).toBe(true);
    expect(resetResponse.body.temporaryPassword).toBeDefined();
    expect(typeof resetResponse.body.temporaryPassword).toBe("string");

    const loginWithTemp = await request(app).post("/api/auth/login").send({
      email: "target@example.com",
      password: resetResponse.body.temporaryPassword,
    });

    expect(loginWithTemp.status).toBe(200);
    expect(loginWithTemp.body.ok).toBe(true);

    const loginWithOld = await request(app).post("/api/auth/login").send({
      email: "target@example.com",
      password: "regularpassword123",
    });

    expect(loginWithOld.status).toBe(401);
    expect(loginWithOld.body.ok).toBe(false);

    const oldSession = await request(app)
      .get("/api/me")
      .set("Cookie", targetUser.cookie ?? []);
    expect(oldSession.body.user).toBeNull();
  });

  it("prevents a non-admin from resetting a user's password", async () => {
    const app = createApp(db);
    const regularUser = await createRegularUser(app, "regular@example.com");
    const targetUser = await createRegularUser(app, "target@example.com");

    const response = await request(app)
      .post(`/api/admin/users/${targetUser.id}/reset-password`)
      .set("Cookie", regularUser.cookie ?? []);

    expect(response.status).toBe(403);
    expect(response.body.ok).toBe(false);
  });

  it("returns 404 when resetting a non-existent user", async () => {
    const app = createApp(db);
    const { cookie } = await createAdmin(app);

    const response = await request(app)
      .post("/api/admin/users/999999/reset-password")
      .set("Cookie", cookie ?? []);

    expect(response.status).toBe(404);
    expect(response.body.ok).toBe(false);
  });

  it("returns redacted email status only to admins", async () => {
    const app = createApp(db);
    const { cookie } = await createAdmin(app);
    const response = await request(app).get("/api/admin/email-status").set("Cookie", cookie ?? []);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ok: true, configured: false, host: null });
    expect(JSON.stringify(response.body)).not.toContain("PASSWORD");
  });

  it("sends an email test only to the signed-in administrator", async () => {
    const sendTest = vi.fn(async () => undefined);
    const app = createApp(db, {
      mail: { config: TEST_MAIL_CONFIG, sendTest },
    });
    const { cookie } = await createAdmin(app);

    const response = await request(app)
      .post("/api/admin/email-test")
      .set("Cookie", cookie ?? []);

    expect(response.status).toBe(200);
    expect(sendTest).toHaveBeenCalledWith(TEST_MAIL_CONFIG, "admin@example.com");
  });
});
