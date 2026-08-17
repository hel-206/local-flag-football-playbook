import crypto from "node:crypto";
import express, { type Request, type Response } from "express";
import { z } from "zod";
import { type AuthenticatedRequest, type SessionUser } from "./auth/session.js";
import type { Database } from "./db.js";

export type ResourceType = "play" | "playbook";
export type SharePermission = "viewer" | "editor";
export type AccessLevel = "owner" | SharePermission;

export interface OwnerSummary {
  id: number;
  email: string;
  firstName: string;
}

export interface AccessSummary {
  level: AccessLevel;
  isOwner: boolean;
  shareId: number | null;
  permission: SharePermission | null;
  owner: OwnerSummary;
  canView: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canShare: boolean;
  canDuplicate: boolean;
  canExport: boolean;
  canLeave: boolean;
  canStar: boolean;
  vault?: "personal" | "organization";
  organizationId?: number | null;
  owningTeamId?: number | null;
  canPrint?: boolean;
}

export interface ResourceAccess {
  ownerUserId: number;
  access: AccessSummary;
}

interface ResourceAccessRow {
  owner_user_id: number;
  owner_email: string;
  owner_first_name: string;
  share_id: number | null;
  share_permission: SharePermission | null;
}

interface LockRow {
  id: number;
  resource_type: ResourceType;
  resource_id: number;
  holder_user_id: number;
  token: string;
  expires_at: string;
  updated_at: string;
  holder_email: string;
  holder_first_name: string;
}

const LOCK_LEASE_MS = 60_000;

const shareSchema = z.object({
  email: z.string().email(),
  permission: z.enum(["viewer", "editor"]),
});

const shareUpdateSchema = z.object({
  permission: z.enum(["viewer", "editor"]),
});

function resourceTable(type: ResourceType): "plays" | "playbooks" {
  return type === "play" ? "plays" : "playbooks";
}

function shareTable(type: ResourceType): "play_shares" | "playbook_shares" {
  return type === "play" ? "play_shares" : "playbook_shares";
}

function resourceIdColumn(type: ResourceType): "play_id" | "playbook_id" {
  return type === "play" ? "play_id" : "playbook_id";
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function createShareToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function hashShareToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function createLockToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function shareLinkForRequest(req: Request, type: ResourceType, token: string): string {
  const origin = req.get("origin") ?? `${req.protocol}://${req.get("host")}`;
  return `${origin}/share/${type}/${token}`;
}

export function accessFromRow(row: ResourceAccessRow): AccessSummary {
  const isOwner = row.share_id === null;
  const level = isOwner ? "owner" : row.share_permission ?? "viewer";
  const canEdit = level === "owner" || level === "editor";
  return {
    level,
    isOwner,
    shareId: row.share_id,
    permission: row.share_permission,
    owner: {
      id: row.owner_user_id,
      email: row.owner_email,
      firstName: row.owner_first_name,
    },
    canView: true,
    canEdit,
    canDelete: isOwner,
    canShare: isOwner,
    canDuplicate: true,
    canExport: true,
    canLeave: !isOwner,
    canStar: isOwner,
    vault: "personal",
    canPrint: true,
  };
}

export async function getResourceAccess(
  db: Database,
  type: ResourceType,
  resourceId: number,
  user: SessionUser,
): Promise<ResourceAccess | null> {
  const table = resourceTable(type);
  const shares = shareTable(type);
  const idColumn = resourceIdColumn(type);
  const organizationRow = await db.prepare(
    `SELECT r.organization_id, r.owning_team_id,
            (SELECT om.role FROM organization_memberships om WHERE om.organization_id=r.organization_id AND om.user_id=?) AS organization_role,
            (SELECT tm.role FROM team_memberships tm JOIN teams t ON t.id=tm.team_id WHERE tm.team_id=r.owning_team_id AND tm.user_id=? AND t.archived_at IS NULL) AS owning_team_role,
            (SELECT tm.role FROM ${type === "play" ? "play_team_access" : "playbook_team_access"} ta JOIN team_memberships tm ON tm.team_id=ta.team_id JOIN teams t ON t.id=ta.team_id WHERE ta.${type === "play" ? "play_id" : "playbook_id"}=r.id AND tm.user_id=? AND t.archived_at IS NULL ORDER BY CASE tm.role WHEN 'admin' THEN 3 WHEN 'playmaker' THEN 2 ELSE 1 END DESC LIMIT 1) AS viewer_team_role
     FROM ${table} r WHERE r.id=? AND r.deleted_at IS NULL AND r.organization_id IS NOT NULL`,
  ).get(user.id, user.id, user.id, resourceId) as { organization_id:number; owning_team_id:number|null; organization_role:"owner"|"admin"|"member"|null; owning_team_role:"admin"|"playmaker"|"viewer"|null; viewer_team_role:"admin"|"playmaker"|"viewer"|null } | undefined;
  if (organizationRow) {
    // Team membership is subordinate to organization membership. This guards
    // against stale rows during cleanup and prevents a removed member retaining
    // access through a team record.
    if (!organizationRow.organization_role) return null;
    const isOrgAdmin = organizationRow.organization_role === "owner" || organizationRow.organization_role === "admin";
    const canManage = isOrgAdmin || organizationRow.owning_team_role === "admin";
    const canEdit = isOrgAdmin || organizationRow.owning_team_role === "admin" || (type === "play" && organizationRow.owning_team_role === "playmaker");
    const canView = isOrgAdmin || organizationRow.owning_team_role !== null || organizationRow.viewer_team_role !== null;
    if (!canView) return null;
    return { ownerUserId: 0, access: {
      level: canEdit ? "editor" : "viewer", isOwner: false, shareId: null, permission: canEdit ? "editor" : "viewer",
      owner: { id: 0, email: "organization", firstName: "Organization" }, canView, canEdit,
      canDelete: canManage, canShare: false, canDuplicate: false, canExport: false, canLeave: false,
      canStar: false, vault: "organization", organizationId: organizationRow.organization_id,
      owningTeamId: organizationRow.owning_team_id, canPrint: isOrgAdmin || organizationRow.owning_team_role === "admin" || organizationRow.viewer_team_role === "admin",
    }};
  }
  const row = await db
    .prepare(
      `SELECT r.owner_user_id, u.email AS owner_email, u.first_name AS owner_first_name,
              s.id AS share_id, s.permission AS share_permission
       FROM ${table} r
       JOIN users u ON u.id = r.owner_user_id
       LEFT JOIN ${shares} s
         ON s.${idColumn} = r.id
        AND s.revoked_at IS NULL
        AND s.accepted_user_id = ?
       WHERE r.id = ?
         AND r.deleted_at IS NULL
         AND (r.owner_user_id = ? OR s.id IS NOT NULL)
       ORDER BY CASE WHEN r.owner_user_id = ? THEN 0 ELSE 1 END
       LIMIT 1`,
    )
    .get(user.id, resourceId, user.id, user.id) as ResourceAccessRow | undefined;

  if (!row) return null;
  return {
    ownerUserId: row.owner_user_id,
    access: accessFromRow(row),
  };
}

export async function requireOwner(
  db: Database,
  type: ResourceType,
  resourceId: number,
  user: SessionUser,
): Promise<ResourceAccess | null> {
  const access = await getResourceAccess(db, type, resourceId, user);
  return access?.access.isOwner ? access : null;
}

export function respondNotFound(res: Response): void {
  res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
}

export function respondForbidden(res: Response): void {
  res.status(403).json({ ok: false, error: "Forbidden", code: "FORBIDDEN" });
}

export function respondLockRequired(res: Response, error: string, lock?: unknown): void {
  res.status(423).json({ ok: false, error, code: "EDIT_LOCK_REQUIRED", lock });
}

function lockToResponse(row: LockRow) {
  return {
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    holder: {
      id: row.holder_user_id,
      email: row.holder_email,
      firstName: row.holder_first_name,
    },
    expiresAt: row.expires_at,
    updatedAt: row.updated_at,
  };
}

async function getActiveLock(db: Database, type: ResourceType, resourceId: number): Promise<LockRow | null> {
  const row = await db
    .prepare(
      `SELECT l.id, l.resource_type, l.resource_id, l.holder_user_id, l.token,
              l.expires_at, l.updated_at, u.email AS holder_email, u.first_name AS holder_first_name
       FROM edit_locks l
       JOIN users u ON u.id = l.holder_user_id
       WHERE l.resource_type = ? AND l.resource_id = ?`,
    )
    .get(type, resourceId) as LockRow | undefined;

  if (!row) return null;
  if (new Date(row.expires_at) <= new Date()) {
    await db.prepare("DELETE FROM edit_locks WHERE id = ?").run(row.id);
    return null;
  }
  return row;
}

export async function validateWriteLock(
  db: Database,
  type: ResourceType,
  resourceId: number,
  user: SessionUser,
  access: AccessSummary,
  token: string | undefined,
): Promise<{ ok: true } | { ok: false; status: 423; error: string; lock?: unknown }> {
  const active = await getActiveLock(db, type, resourceId);
  if (!active) {
    if (!access.isOwner && !token) {
      return { ok: false, status: 423, error: "Open this shared item for editing before saving." };
    }
    return { ok: true };
  }

  if (active.holder_user_id === user.id && token && active.token === token) {
    return { ok: true };
  }

  return {
    ok: false,
    status: 423,
    error: active.holder_user_id === user.id
      ? "Your edit lock expired. Reopen the item and try again."
      : `${active.holder_first_name} is editing this item.`,
    lock: lockToResponse(active),
  };
}

export function createShareManagementRouter(db: Database, type: ResourceType) {
  const router = express.Router({ mergeParams: true });
  const shares = shareTable(type);
  const idColumn = resourceIdColumn(type);

  function resourceId(req: Request): number {
    return Number(req.params.id);
  }

  router.get("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" });
    const id = resourceId(req);
    if (Number.isNaN(id)) return respondNotFound(res);
    const ownerAccess = await requireOwner(db, type, id, user);
    if (!ownerAccess) return respondNotFound(res);

    const rows = await db
      .prepare(
        `SELECT s.id, s.invited_email, s.invited_email_normalized, s.permission,
                s.accepted_user_id, s.last_accepted_at, s.created_at, s.updated_at,
                u.id AS accepted_id, u.email AS accepted_email, u.first_name AS accepted_first_name
         FROM ${shares} s
         LEFT JOIN users u
           ON u.email_normalized = s.invited_email_normalized
         WHERE s.${idColumn} = ? AND s.revoked_at IS NULL
         ORDER BY s.created_at ASC`,
      )
      .all(id) as Array<{
        id: number;
        invited_email: string;
        invited_email_normalized: string;
        permission: SharePermission;
        accepted_user_id: number | null;
        last_accepted_at: string | null;
        created_at: string;
        updated_at: string;
        accepted_id: number | null;
        accepted_email: string | null;
        accepted_first_name: string | null;
      }>;

    return res.status(200).json({
      ok: true,
      shares: rows.map((row) => ({
        id: row.id,
        email: row.invited_email,
        emailNormalized: row.invited_email_normalized,
        permission: row.permission,
        status: row.accepted_user_id ? "accepted" : "pending",
        acceptedUser: row.accepted_user_id && row.accepted_email
          ? {
              id: row.accepted_id,
              email: row.accepted_email,
              firstName: row.accepted_first_name,
            }
          : null,
        lastAcceptedAt: row.last_accepted_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  });

  router.post("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" });
    const id = resourceId(req);
    if (Number.isNaN(id)) return respondNotFound(res);
    const ownerAccess = await requireOwner(db, type, id, user);
    if (!ownerAccess) return respondNotFound(res);

    const parseResult = shareSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ ok: false, error: "Invalid request", code: "INVALID_INPUT", issues: parseResult.error.issues });
    }

    const email = parseResult.data.email.trim();
    const organizationItem = await db.prepare(`SELECT organization_id FROM ${resourceTable(type)} WHERE id = ?`).get(id) as { organization_id: number | null } | undefined;
    if (organizationItem?.organization_id) {
      return res.status(403).json({ ok: false, error: "Organization content is shared with teams, not individuals.", code: "FORBIDDEN" });
    }
    const emailNormalized = normalizeEmail(email);
    if (emailNormalized === normalizeEmail(user.email)) {
      return res.status(400).json({ ok: false, error: "You already own this item", code: "INVALID_INPUT" });
    }

    const now = new Date().toISOString();
    const token = createShareToken();
    const tokenHash = hashShareToken(token);
    const existing = await db
      .prepare(`SELECT id FROM ${shares} WHERE ${idColumn} = ? AND invited_email_normalized = ? AND revoked_at IS NULL`)
      .get(id, emailNormalized) as { id: number } | undefined;

    let shareId: number;
    if (existing) {
      await db
        .prepare(`UPDATE ${shares} SET invited_email = ?, permission = ?, token_hash = ?, accepted_user_id = NULL, last_accepted_at = NULL, updated_at = ? WHERE id = ?`)
        .run(email, parseResult.data.permission, tokenHash, now, existing.id);
      shareId = existing.id;
    } else {
      const result = await db
        .prepare(
          `INSERT INTO ${shares} (${idColumn}, owner_user_id, invited_email, invited_email_normalized, permission, token_hash, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, user.id, email, emailNormalized, parseResult.data.permission, tokenHash, now, now);
      shareId = Number(result.lastInsertRowid);
    }

    return res.status(existing ? 200 : 201).json({
      ok: true,
      share: {
        id: shareId,
        email,
        emailNormalized,
        permission: parseResult.data.permission,
        status: "pending",
        link: shareLinkForRequest(req, type, token),
        createdAt: now,
        updatedAt: now,
      },
    });
  });

  router.patch("/:shareId", async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" });
    const id = resourceId(req);
    const shareId = Number(req.params.shareId);
    if (Number.isNaN(id) || Number.isNaN(shareId)) return respondNotFound(res);
    const ownerAccess = await requireOwner(db, type, id, user);
    if (!ownerAccess) return respondNotFound(res);

    const parseResult = shareUpdateSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ ok: false, error: "Invalid request", code: "INVALID_INPUT", issues: parseResult.error.issues });
    }

    const result = await db
      .prepare(`UPDATE ${shares} SET permission = ?, updated_at = ? WHERE id = ? AND ${idColumn} = ? AND revoked_at IS NULL`)
      .run(parseResult.data.permission, new Date().toISOString(), shareId, id);
    if (result.changes === 0) return respondNotFound(res);
    return res.status(200).json({ ok: true });
  });

  router.delete("/:shareId", async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" });
    const id = resourceId(req);
    const shareId = Number(req.params.shareId);
    if (Number.isNaN(id) || Number.isNaN(shareId)) return respondNotFound(res);
    const ownerAccess = await requireOwner(db, type, id, user);
    if (!ownerAccess) return respondNotFound(res);

    const now = new Date().toISOString();
    const result = await db
      .prepare(`UPDATE ${shares} SET revoked_at = ?, updated_at = ? WHERE id = ? AND ${idColumn} = ? AND revoked_at IS NULL`)
      .run(now, now, shareId, id);
    if (result.changes === 0) return respondNotFound(res);
    return res.status(200).json({ ok: true });
  });

  return router;
}

export function createLockRouter(db: Database, type: ResourceType) {
  const router = express.Router({ mergeParams: true });

  function resourceId(req: Request): number {
    return Number(req.params.id);
  }

  router.post("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" });
    const id = resourceId(req);
    if (Number.isNaN(id)) return respondNotFound(res);
    const access = await getResourceAccess(db, type, id, user);
    if (!access) return respondNotFound(res);
    if (!access.access.canEdit) return respondForbidden(res);

    const active = await getActiveLock(db, type, id);
    if (active && active.holder_user_id !== user.id) {
      return respondLockRequired(res, `${active.holder_first_name} is editing this item.`, lockToResponse(active));
    }

    const token = active?.holder_user_id === user.id ? active.token : createLockToken();
    const expiresAt = new Date(Date.now() + LOCK_LEASE_MS).toISOString();
    const now = new Date().toISOString();

    if (active) {
      await db
        .prepare("UPDATE edit_locks SET token = ?, expires_at = ?, updated_at = ? WHERE id = ?")
        .run(token, expiresAt, now, active.id);
    } else {
      await db
        .prepare(
          "INSERT INTO edit_locks (resource_type, resource_id, holder_user_id, token, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(type, id, user.id, token, expiresAt, now, now);
    }

    return res.status(200).json({
      ok: true,
      lock: {
        resourceType: type,
        resourceId: id,
        token,
        holder: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
        },
        expiresAt,
        updatedAt: now,
      },
    });
  });

  router.delete("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" });
    const id = resourceId(req);
    if (Number.isNaN(id)) return respondNotFound(res);
    const token = typeof req.body?.token === "string" ? req.body.token : undefined;
    if (!token) return res.status(400).json({ ok: false, error: "Lock token required", code: "INVALID_INPUT" });
    await db
      .prepare("DELETE FROM edit_locks WHERE resource_type = ? AND resource_id = ? AND holder_user_id = ? AND token = ?")
      .run(type, id, user.id, token);
    return res.status(200).json({ ok: true });
  });

  router.post("/force-release", async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" });
    const id = resourceId(req);
    if (Number.isNaN(id)) return respondNotFound(res);
    const access = await getResourceAccess(db, type, id, user);
    if (!access) return respondNotFound(res);
    if (!access.access.isOwner && !access.access.canDelete) return respondForbidden(res);
    await db.prepare("DELETE FROM edit_locks WHERE resource_type = ? AND resource_id = ?").run(type, id);
    return res.status(200).json({ ok: true });
  });

  return router;
}

export function createLeaveShareHandler(db: Database, type: ResourceType) {
  const shares = shareTable(type);
  const idColumn = resourceIdColumn(type);
  return async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" });
    const id = Number(req.params.id);
    if (Number.isNaN(id)) return respondNotFound(res);
    const email = normalizeEmail(user.email);
    const now = new Date().toISOString();
    const result = await db
      .prepare(`UPDATE ${shares} SET revoked_at = ?, updated_at = ? WHERE ${idColumn} = ? AND invited_email_normalized = ? AND revoked_at IS NULL`)
      .run(now, now, id, email);
    if (result.changes === 0) return respondNotFound(res);
    return res.status(200).json({ ok: true });
  };
}

export function createShareLinksRouter(db: Database) {
  const router = express.Router();

  router.get("/:token", async (req, res) => {
    const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
    const tokenHash = hashShareToken(token);
    const row = await db.prepare(
      `SELECT 'play' AS resource_type, p.name, s.invited_email, s.permission
       FROM play_shares s JOIN plays p ON p.id=s.play_id
       WHERE s.token_hash=? AND s.revoked_at IS NULL AND p.deleted_at IS NULL
       UNION ALL
       SELECT 'playbook' AS resource_type, b.name, s.invited_email, s.permission
       FROM playbook_shares s JOIN playbooks b ON b.id=s.playbook_id
       WHERE s.token_hash=? AND s.revoked_at IS NULL AND b.deleted_at IS NULL
       LIMIT 1`,
    ).get(tokenHash, tokenHash) as { resource_type: ResourceType; name: string; invited_email: string; permission: SharePermission } | undefined;
    if (!row) return respondNotFound(res);
    return res.json({ ok:true, resourceType:row.resource_type, resourceName:row.name, invitedEmail:row.invited_email, permission:row.permission });
  });

  router.post("/:token", async (req: AuthenticatedRequest, res: Response) => {
    const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
    const tokenHash = hashShareToken(token);
    const row = await db
      .prepare(
        `SELECT 'play' AS resource_type, p.id AS resource_id, p.name, s.invited_email, s.invited_email_normalized, s.permission
         FROM play_shares s
         JOIN plays p ON p.id = s.play_id
         WHERE s.token_hash = ? AND s.revoked_at IS NULL AND p.deleted_at IS NULL
         UNION ALL
         SELECT 'playbook' AS resource_type, b.id AS resource_id, b.name, s.invited_email, s.invited_email_normalized, s.permission
         FROM playbook_shares s
         JOIN playbooks b ON b.id = s.playbook_id
         WHERE s.token_hash = ? AND s.revoked_at IS NULL AND b.deleted_at IS NULL
         LIMIT 1`,
      )
      .get(tokenHash, tokenHash) as
      | {
          resource_type: ResourceType;
          resource_id: number;
          name: string;
          invited_email: string;
          invited_email_normalized: string;
          permission: SharePermission;
        }
      | undefined;

    if (!row) return respondNotFound(res);
    if (!req.user) {
      return res.status(401).json({
        ok: false,
        error: `Sign in as ${row.invited_email} to open this share.`,
        code: "SIGN_IN_REQUIRED",
        invitedEmail: row.invited_email,
        resourceType: row.resource_type,
        resourceName: row.name,
      });
    }

    if (normalizeEmail(req.user.email) !== row.invited_email_normalized) {
      return res.status(403).json({
        ok: false,
        error: `This share is for ${row.invited_email}.`,
        code: "WRONG_ACCOUNT",
        invitedEmail: row.invited_email,
        resourceType: row.resource_type,
        resourceName: row.name,
      });
    }

    const shares = shareTable(row.resource_type);
    await db
      .prepare(`UPDATE ${shares} SET accepted_user_id = ?, last_accepted_at = ?, updated_at = ? WHERE token_hash = ? AND revoked_at IS NULL`)
      .run(req.user.id, new Date().toISOString(), new Date().toISOString(), tokenHash);

    return res.status(200).json({
      ok: true,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      resourceName: row.name,
      permission: row.permission,
    });
  });

  return router;
}
