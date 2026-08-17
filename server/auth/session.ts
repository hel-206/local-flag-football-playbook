import crypto from "node:crypto";
import type { Request, Response } from "express";
import type { Database } from "../db.js";

const SESSION_COOKIE_NAME = "ffp_session";
const SESSION_DAYS = 30;

export interface SessionUser {
  id: number;
  email: string;
  firstName: string;
  role: string;
}

export interface Session {
  id: string;
  userId: number;
  expiresAt: Date;
}

export interface AuthenticatedRequest extends Request {
  session?: Session;
  user?: SessionUser;
}

function generateSessionId(): string {
  return crypto.randomBytes(32).toString("hex");
}

function getExpiryDate(): Date {
  const expiry = new Date();
  expiry.setDate(expiry.getDate() + SESSION_DAYS);
  return expiry;
}

export function createSession(
  db: Database,
  userId: number,
): Promise<Session> {
  const id = generateSessionId();
  const expiresAt = getExpiryDate();
  return db.prepare(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
  ).run(id, userId, expiresAt.toISOString()).then(() => ({ id, userId, expiresAt }));
}

export async function getSessionById(
  db: Database,
  sessionId: string,
): Promise<Session | null> {
  const row = await db
    .prepare(
      "SELECT id, user_id, expires_at FROM sessions WHERE id = ?",
    )
    .get(sessionId) as
    | { id: string; user_id: number; expires_at: string }
    | undefined;

  if (!row) return null;

  return {
    id: row.id,
    userId: row.user_id,
    expiresAt: new Date(row.expires_at),
  };
}

export function deleteSession(
  db: Database,
  sessionId: string,
): Promise<void> {
  return db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId).then(() => undefined);
}

export function deleteExpiredSessions(db: Database): Promise<void> {
  return db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run().then(() => undefined);
}

export async function getUserById(
  db: Database,
  userId: number,
): Promise<SessionUser | null> {
  const row = await db
    .prepare(
      "SELECT id, email, first_name, role FROM users WHERE id = ?",
    )
    .get(userId) as
    | { id: number; email: string; first_name: string; role: string }
    | undefined;

  if (!row) return null;

  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    role: row.role,
  };
}

export function setSessionCookie(
  res: Response,
  sessionId: string,
): void {
  const useSecureCookie = process.env.COOKIE_SECURE === "true";
  res.cookie(SESSION_COOKIE_NAME, sessionId, {
    httpOnly: true,
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
    sameSite: "lax",
    secure: useSecureCookie,
    path: "/",
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    path: "/",
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
  });
}

export function sessionMiddleware(db: Database) {
  return async (req: AuthenticatedRequest, res: Response, next: () => void) => {
    const sessionId = req.signedCookies?.[SESSION_COOKIE_NAME] ?? req.cookies?.[SESSION_COOKIE_NAME];

    if (!sessionId) {
      return next();
    }

    const session = await getSessionById(db, sessionId);
    if (!session || session.expiresAt <= new Date()) {
      if (session) {
        await deleteSession(db, sessionId);
      }
      clearSessionCookie(res);
      return next();
    }

    const user = await getUserById(db, session.userId);
    if (!user) {
      await deleteSession(db, sessionId);
      clearSessionCookie(res);
      return next();
    }

    req.session = session;
    req.user = user;
    next();
  };
}
