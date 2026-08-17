import express, { type Request, type Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import type { Database } from "../db.js";
import { hashPassword, verifyPassword } from "./password.js";
import { getMailConfig, sendPasswordResetEmail, sendTestEmail } from "./mail.js";
import type { MailConfig } from "./mail.js";
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  setSessionCookie,
  type AuthenticatedRequest,
} from "./session.js";

const signupSchema = z.object({
  email: z.string().email(),
  firstName: z.string().trim().min(1),
  password: z.string().min(8),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
const passwordResetRequestSchema = z.object({ email: z.string().email() });
const passwordResetConfirmSchema = z.object({
  token: z.string().min(1).max(512),
  password: z.string().min(8),
  passwordConfirmation: z.string().min(8),
}).refine((value) => value.password === value.passwordConfirmation, {
  message: "Passwords do not match",
  path: ["passwordConfirmation"],
});
const RESET_MESSAGE = "If an account exists for that email, a password reset link has been sent.";
const RESET_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_RESET_LIMIT = 5;
const IP_RESET_LIMIT = 100;
const CONFIRM_IP_LIMIT = 20;
const MAX_RATE_LIMIT_KEYS = 1_000;
function tokenHash(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeConfiguredAdminEmail(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = z.string().email().safeParse(value.trim());
  if (!parsed.success) {
    throw new Error("PLAYBOOK_ADMIN_EMAIL must be a valid email address");
  }
  return normalizeEmail(parsed.data);
}

export function configuredAdminEmail(env = process.env): string | null {
  return normalizeConfiguredAdminEmail(env.PLAYBOOK_ADMIN_EMAIL);
}

export interface UserRow {
  id: number;
  email: string;
  first_name: string;
  role: string;
}

export interface MailDependencies {
  config?: MailConfig | null;
  sendPasswordReset?: (config: MailConfig, to: string, token: string) => Promise<void>;
  sendTest?: (config: MailConfig, to: string) => Promise<void>;
}

function createRateLimiter() {
  const attempts = new Map<string, number[]>();
  return (key: string, limit: number): boolean => {
    const now = Date.now();
    for (const [existingKey, values] of attempts) {
      const current = values.filter((value) => now - value < RESET_WINDOW_MS);
      if (current.length === 0) attempts.delete(existingKey);
      else attempts.set(existingKey, current);
    }
    if (!attempts.has(key) && attempts.size >= MAX_RATE_LIMIT_KEYS) return true;
    const current = attempts.get(key) ?? [];
    current.push(now);
    attempts.set(key, current);
    return current.length > limit;
  };
}

export function createAuthRouter(
  db: Database,
  mail: MailDependencies = {},
  adminEmail = configuredAdminEmail(),
) {
  const router = express.Router();
  const normalizedAdminEmail = normalizeConfiguredAdminEmail(adminEmail);
  const rateLimit = createRateLimiter();
  const mailConfig = () => mail.config === undefined ? getMailConfig() : mail.config;

  router.post("/signup", async (req: Request, res: Response) => {
    const parseResult = signupSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid request",
        code: "INVALID_INPUT",
        issues: parseResult.error.issues,
      });
    }

    const { firstName, password } = parseResult.data;
    const email = normalizeEmail(parseResult.data.email);

    const existing = await db
      .prepare(
        "SELECT id FROM users WHERE email_normalized = ?",
      )
      .get(email) as { id: number } | undefined;

    if (existing) {
      return res.status(409).json({
        ok: false,
        error: "An account with this email already exists",
        code: "EMAIL_EXISTS",
      });
    }

    const existingAdmin = await db
      .prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
      .get() as { id: number } | undefined;
    const role = email === normalizedAdminEmail && !existingAdmin ? "admin" : "user";

    const passwordHash = await hashPassword(password);

    const result = await db
      .prepare(
        "INSERT INTO users (email, email_normalized, first_name, password_hash, role) VALUES (?, ?, ?, ?, ?)",
      )
      .run(email, email, firstName, passwordHash, role);

    const userId = Number(result.lastInsertRowid);

    const session = await createSession(db, userId);
    setSessionCookie(res, session.id);

    return res.status(201).json({
      ok: true,
      user: {
        id: userId,
        email,
        firstName,
        role,
      },
    });
  });

  router.post("/login", async (req: Request, res: Response) => {
    const parseResult = loginSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid request",
        code: "INVALID_INPUT",
        issues: parseResult.error.issues,
      });
    }

    const { password } = parseResult.data;
    const email = normalizeEmail(parseResult.data.email);

    const user = await db
      .prepare(
        "SELECT id, email, first_name, password_hash, role FROM users WHERE email_normalized = ?",
      )
      .get(email) as
      | {
          id: number;
          email: string;
          first_name: string;
          password_hash: string;
          role: string;
        }
      | undefined;

    if (!user) {
      return res.status(401).json({
        ok: false,
        error: "Invalid email or password",
        code: "INVALID_CREDENTIALS",
      });
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({
        ok: false,
        error: "Invalid email or password",
        code: "INVALID_CREDENTIALS",
      });
    }

    const session = await createSession(db, user.id);
    setSessionCookie(res, session.id);

    return res.status(200).json({
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        role: user.role,
      },
    });
  });

  router.post("/password-reset/request", async (req: Request, res: Response) => {
    const config = mailConfig();
    if (!config) {
      return res.status(503).json({ ok: false, error: "Password reset email is not configured", code: "PASSWORD_RESET_UNAVAILABLE" });
    }
    const parsed = passwordResetRequestSchema.safeParse(req.body);
    const email = parsed.success ? normalizeEmail(parsed.data.email) : "invalid";
    const ip = req.ip || "unknown";
    const emailThrottled = rateLimit(`email:${email}`, EMAIL_RESET_LIMIT);
    const ipThrottled = rateLimit(`request-ip:${ip}`, IP_RESET_LIMIT);
    const throttled = emailThrottled || ipThrottled;
    res.status(202).json({ ok: true, message: RESET_MESSAGE });
    if (throttled) return;
    if (!parsed.success) return;

    // Issue and send after the response so only the generic result is observable.
    void (async () => {
      const user = await db.prepare("SELECT id, email FROM users WHERE email_normalized = ?").get(email) as
        | { id: number; email: string }
        | undefined;
      if (!user) return;
      const token = crypto.randomBytes(32).toString("base64url");
      const hash = tokenHash(token);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await db.prepare(
        "INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = now()",
      ).run(hash, user.id, expiresAt);
      try {
        await (mail.sendPasswordReset ?? sendPasswordResetEmail)(config, user.email, token);
      } catch {
        await db.prepare("DELETE FROM password_reset_tokens WHERE token_hash = ?").run(hash);
      }
    })().catch(() => undefined);
  });

  router.get("/password-reset/status", (_req: Request, res: Response) => {
    return res.status(200).json({ available: Boolean(mailConfig()) });
  });

  router.post("/password-reset/confirm", async (req: Request, res: Response) => {
    const parsed = passwordResetConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: "Invalid password reset request", code: "INVALID_INPUT" });
    }
    if (rateLimit(`confirm-ip:${req.ip || "unknown"}`, CONFIRM_IP_LIMIT)) {
      return res.status(429).json({ ok: false, error: "Too many reset attempts", code: "RATE_LIMITED" });
    }
    const hash = tokenHash(parsed.data.token);
    const success = await db.transaction(async () => {
      const token = await db
        .prepare("DELETE FROM password_reset_tokens WHERE token_hash = ? AND expires_at > now() RETURNING user_id")
        .get(hash) as { user_id: number } | undefined;
      if (!token) return false;
      const passwordHash = await hashPassword(parsed.data.password);
      await db.prepare("UPDATE users SET password_hash = ?, updated_at = now() WHERE id = ?").run(passwordHash, token.user_id);
      await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(token.user_id);
      return true;
    })();
    if (!success) {
      return res.status(400).json({ ok: false, error: "This reset link is invalid or expired", code: "INVALID_RESET_TOKEN" });
    }
    return res.status(200).json({ ok: true });
  });

  router.post("/logout", async (req: AuthenticatedRequest, res: Response) => {
    if (req.session) {
      await deleteSession(db, req.session.id);
      clearSessionCookie(res);
    }
    return res.status(200).json({ ok: true });
  });

  router.get("/me", (req: AuthenticatedRequest, res: Response) => {
    if (!req.user) {
      return res.status(200).json({ ok: true, user: null });
    }
    return res.status(200).json({ ok: true, user: req.user });
  });

  return router;
}

export function isAdmin(req: AuthenticatedRequest): boolean {
  return req.user?.role === "admin";
}

export function createAdminRouter(db: Database, mail: MailDependencies = {}) {
  const router = express.Router();
  const mailConfig = () => mail.config === undefined ? getMailConfig() : mail.config;

  router.use((req: AuthenticatedRequest, res: Response, next: () => void) => {
    if (!isAdmin(req)) {
      return res.status(403).json({
        ok: false,
        error: "Forbidden",
        code: "FORBIDDEN",
      });
    }
    next();
  });

  router.get("/users", async (_req: AuthenticatedRequest, res: Response) => {
    const rows = await db
      .prepare(
        "SELECT id, email, first_name, role FROM users ORDER BY id ASC",
      )
      .all() as UserRow[];

    const users = rows.map((row) => ({
      id: row.id,
      email: row.email,
      firstName: row.first_name,
      role: row.role,
    }));

    return res.status(200).json({ ok: true, users });
  });

  router.post(
    "/users/:id/reset-password",
    async (req: AuthenticatedRequest, res: Response) => {
      const userId = Number.parseInt(
        Array.isArray(req.params.id) ? req.params.id[0] : req.params.id,
        10,
      );
      if (Number.isNaN(userId)) {
        return res.status(404).json({
          ok: false,
          error: "User not found",
          code: "USER_NOT_FOUND",
        });
      }

      const user = await db
        .prepare("SELECT id FROM users WHERE id = ?")
        .get(userId) as { id: number } | undefined;

      if (!user) {
        return res.status(404).json({
          ok: false,
          error: "User not found",
          code: "USER_NOT_FOUND",
        });
      }

      const temporaryPassword = crypto.randomBytes(16).toString("hex");
      const passwordHash = await hashPassword(temporaryPassword);

      await db.transaction(async () => {
        await db.prepare("UPDATE users SET password_hash = ?, updated_at = now() WHERE id = ?").run(
          passwordHash,
          userId,
        );
        await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
      })();

      return res.status(200).json({
        ok: true,
        temporaryPassword,
      });
    },
  );

  router.get("/email-status", (_req: AuthenticatedRequest, res: Response) => {
    const config = mailConfig();
    return res.status(200).json({
      ok: true,
      configured: Boolean(config),
      host: config?.host ?? null,
      from: config?.from ?? null,
      baseUrl: config?.baseUrl ?? null,
    });
  });

  router.post("/email-test", async (req: AuthenticatedRequest, res: Response) => {
    const config = mailConfig();
    if (!config || !req.user) {
      return res.status(503).json({
        ok: false,
        error: "Email is not configured",
        code: "EMAIL_UNAVAILABLE",
      });
    }
    try {
      await (mail.sendTest ?? sendTestEmail)(config, req.user.email);
    } catch {
      return res.status(502).json({
        ok: false,
        error: "Unable to send test email",
        code: "EMAIL_DELIVERY_FAILED",
      });
    }
    return res.status(200).json({ ok: true });
  });

  return router;
}
