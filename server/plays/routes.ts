import express, { type Response } from "express";
import { z } from "zod";
import { type AuthenticatedRequest } from "../auth/session.js";
import type { Database } from "../db.js";
import {
  conflictFromPlay,
  createStableId,
  importPlayRecord,
  parsePlayEnvelope,
  parseResolutionMap,
  playResolutionKey,
  playToEnvelope,
  readPlayByStableId,
  type StoredPlayRow,
} from "../importExport.js";
import { parsePlayerConfig, serializePlayerConfig, type PlayerConfig } from "../settings/routes.js";
import {
  accessFromRow,
  createLeaveShareHandler,
  createLockRouter,
  createShareManagementRouter,
  getResourceAccess,
  respondForbidden,
  respondLockRequired,
  respondNotFound,
  validateWriteLock,
  type AccessSummary,
  type SharePermission,
} from "../sharing.js";
import { validatePlayData } from "./schema.js";
import { organizationCapability } from "../organizations.js";

interface PlayListRow {
  id: number;
  stable_id: string;
  name: string;
  description: string | null;
  schema_version: number;
  play_data_json: string;
  is_starred: number;
  created_at: string;
  updated_at: string;
  owner_user_id: number;
  owner_email: string;
  owner_first_name: string;
  share_id: number | null;
  share_permission: SharePermission | null;
}

interface PlayRow extends PlayListRow {
  // Same shape as PlayListRow; PlayRow exists to convey that callers of
  // rowToResponse are working with the full row, including play_data_json.
}

interface PlayResponse {
  id: number;
  stableId: string;
  name: string;
  description: string | null;
  schemaVersion: number;
  playData: unknown;
  isStarred: boolean;
  createdAt: string;
  updatedAt: string;
  access: AccessSummary;
}

function ownerAccess(user: { id: number; email: string; firstName: string }): AccessSummary {
  return accessFromRow({
    owner_user_id: user.id,
    owner_email: user.email,
    owner_first_name: user.firstName,
    share_id: null,
    share_permission: null,
  });
}

function rowToResponse(row: PlayRow, access: AccessSummary): PlayResponse {
  return {
    id: row.id,
    stableId: row.stable_id,
    name: row.name,
    description: row.description,
    schemaVersion: row.schema_version,
    playData: JSON.parse(row.play_data_json),
    isStarred: row.is_starred === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    access,
  };
}

function rowToListResponse(row: PlayListRow): PlayResponse {
  // The library list view now renders route previews, so each card needs
  // the full play data. The list response is the same shape as the detail
  // response — the "list" naming is kept for clarity at the call site.
  return rowToResponse(row, accessFromRow(row));
}

function requireUser(
  req: AuthenticatedRequest,
  res: Response,
): { id: number; email: string; firstName: string; role: string } | null {
  if (!req.user) {
    res.status(401).json({
      ok: false,
      error: "Sign in required",
      code: "UNAUTHORIZED",
    });
    return null;
  }
  return req.user;
}

const createPlaySchema = z.object({
  name: z.string().trim().max(255).optional().or(z.literal("")),
  description: z.string().trim().max(1000).optional().or(z.literal("")),
  playData: z.unknown(),
  isStarred: z.boolean().optional(),
  organizationId: z.number().int().positive().optional(),
  owningTeamId: z.number().int().positive().optional(),
});

const updatePlaySchema = z.object({
  name: z.string().trim().max(255).optional().or(z.literal(""))
    .optional(),
  description: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .or(z.literal(""))
    .optional(),
  playData: z.unknown().optional(),
  isStarred: z.boolean().optional(),
  lockToken: z.string().optional(),
});

const importRequestSchema = z.object({
  envelope: z.unknown(),
  resolutions: z.unknown().optional(),
});

function safeDownloadName(value: string, fallback: string, extension: string): string {
  const base = value
    .trim()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return `${base || fallback}.${extension}`;
}

async function readUserPlayerConfig(db: Database, userId: number): Promise<PlayerConfig> {
  const row = await db
    .prepare("SELECT player_config_json FROM user_settings WHERE user_id = ?")
    .get(userId) as { player_config_json: string } | undefined;
  return parsePlayerConfig(row?.player_config_json);
}

function injectPlayerConfig(
  value: unknown,
  config: PlayerConfig,
): { json: string; schemaVersion: number } {
  const data = value as {
    schemaVersion?: number;
    play?: { playerConfig?: PlayerConfig } & Record<string, unknown>;
  };
  const play = data.play ? { ...data.play, playerConfig: config } : data.play;
  const withConfig = { ...data, play };
  const validated = validatePlayData(withConfig);
  return { json: JSON.stringify(validated), schemaVersion: validated.schemaVersion };
}

export function createPlaysRouter(db: Database) {
  const router = express.Router();

  router.use("/:id/shares", createShareManagementRouter(db, "play"));
  router.use("/:id/lock", createLockRouter(db, "play"));
  router.post("/:id/leave", createLeaveShareHandler(db, "play"));

  router.get("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;
    const organizationParam = req.query.organizationId;
    if (organizationParam !== undefined) {
      const organizationId = Number(organizationParam);
      const teamParam = req.query.teamId;
      const teamId = teamParam === undefined ? undefined : Number(teamParam);
      const archive = req.query.archive === "true";
      if (!Number.isInteger(organizationId) || organizationId <= 0 || (teamId !== undefined && (!Number.isInteger(teamId) || teamId <= 0))) return res.status(400).json({ok:false,error:"Invalid vault filter",code:"INVALID_INPUT"});
      const cap = await organizationCapability(db, organizationId, user);
      if (!cap) return respondNotFound(res);
      const filter = archive ? "p.owning_team_id IS NULL" : teamId ? "(p.owning_team_id = ? OR EXISTS (SELECT 1 FROM play_team_access ta WHERE ta.play_id=p.id AND ta.team_id=?))" : "p.owning_team_id IS NOT NULL";
      const rows = await db.prepare(`SELECT p.id,p.stable_id,p.name,p.description,p.schema_version,p.play_data_json,p.is_starred,p.created_at,p.updated_at,p.owner_user_id,u.email AS owner_email,u.first_name AS owner_first_name,NULL::integer AS share_id,NULL::text AS share_permission FROM plays p LEFT JOIN users u ON u.id=p.owner_user_id WHERE p.organization_id=? AND p.deleted_at IS NULL AND ${filter} ORDER BY p.updated_at DESC`).all(...(teamId && !archive ? [organizationId,teamId,teamId] : [organizationId])) as PlayListRow[];
      const accessible = await Promise.all(rows.map(async row => ({ row, access: await getResourceAccess(db,"play",row.id,user) })));
      return res.json({ok:true,plays:accessible.filter((item)=>item.access).map((item)=>rowToResponse(item.row,item.access!.access))});
    }
    const email = user.email.trim().toLowerCase();

    const ownedRows = await db
      .prepare(
        `SELECT p.id, p.stable_id, p.name, p.description, p.schema_version, p.play_data_json,
                p.is_starred, p.created_at, p.updated_at, p.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                NULL::integer AS share_id, NULL::text AS share_permission
         FROM plays p
         LEFT JOIN users u ON u.id = p.owner_user_id
         WHERE p.owner_user_id = ? AND p.deleted_at IS NULL`,
      )
      .all(user.id) as PlayListRow[];
    const sharedRows = await db
      .prepare(
        `SELECT p.id, p.stable_id, p.name, p.description, p.schema_version, p.play_data_json,
                p.is_starred, p.created_at, p.updated_at, p.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                s.id AS share_id, s.permission AS share_permission
         FROM play_shares s
         JOIN plays p ON p.id = s.play_id
         LEFT JOIN users u ON u.id = p.owner_user_id
         WHERE s.invited_email_normalized = ?
           AND s.revoked_at IS NULL
           AND s.accepted_user_id = ?
           AND p.deleted_at IS NULL
           AND p.owner_user_id <> ?`,
      )
      .all(email, user.id, user.id) as PlayListRow[];

    const rows = [...ownedRows, ...sharedRows].sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    );

    return res.status(200).json({
      ok: true,
      plays: rows.map(rowToListResponse),
    });
  });

  router.post("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const parseResult = createPlaySchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid request",
        code: "INVALID_INPUT",
        issues: parseResult.error.issues,
      });
    }

    const { name, playData } = parseResult.data;
    const description = parseResult.data.description || null;
    const isStarred = parseResult.data.isStarred ? 1 : 0;

    let serialized: { json: string; schemaVersion: number };
    try {
      const config = await readUserPlayerConfig(db, user.id);
      serialized = injectPlayerConfig(playData, config);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "Invalid play data",
        code: "INVALID_PLAY_DATA",
      });
    }

    const now = new Date().toISOString();
    if (parseResult.data.organizationId !== undefined || parseResult.data.owningTeamId !== undefined) {
      const organizationId = parseResult.data.organizationId;
      const owningTeamId = parseResult.data.owningTeamId;
      if (!organizationId || !owningTeamId) return res.status(400).json({ ok:false,error:"Organization and owning team are required together",code:"INVALID_INPUT" });
      const capability = await organizationCapability(db, organizationId, user, owningTeamId);
      const team = await db.prepare("SELECT id FROM teams WHERE id=? AND organization_id=? AND archived_at IS NULL").get(owningTeamId, organizationId);
      if (!capability?.canCreatePlay || !team) return respondForbidden(res);
      const result = await db.prepare("INSERT INTO plays (owner_user_id, organization_id, owning_team_id, creator_user_id, stable_id, name, description, play_data_json, schema_version, is_starred, created_at, updated_at) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(organizationId, owningTeamId, user.id, createStableId(), name, description, serialized.json, serialized.schemaVersion, isStarred, now, now);
      const id = Number(result.lastInsertRowid);
      const access = await getResourceAccess(db, "play", id, user);
      const row = await db.prepare(`SELECT p.id,p.stable_id,p.name,p.description,p.schema_version,p.play_data_json,p.is_starred,p.created_at,p.updated_at,p.owner_user_id,u.email AS owner_email,u.first_name AS owner_first_name,NULL::integer AS share_id,NULL::text AS share_permission FROM plays p LEFT JOIN users u ON u.id=p.owner_user_id WHERE p.id=?`).get(id) as PlayRow;
      return res.status(201).json({ ok:true, play: rowToResponse(row, access!.access) });
    }
    const result = await db
      .prepare(
        "INSERT INTO plays (owner_user_id, stable_id, name, description, play_data_json, schema_version, is_starred, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(user.id, createStableId(), name, description, serialized.json, serialized.schemaVersion, isStarred, now, now);

    const id = Number(result.lastInsertRowid);
    const row = await db
      .prepare(
        `SELECT p.id, p.stable_id, p.name, p.description, p.schema_version, p.play_data_json,
                p.is_starred, p.created_at, p.updated_at, p.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                NULL::integer AS share_id, NULL::text AS share_permission
         FROM plays p
         LEFT JOIN users u ON u.id = p.owner_user_id
         WHERE p.id = ?`,
      )
      .get(id) as PlayRow;

    return res.status(201).json({ ok: true, play: rowToResponse(row, ownerAccess(user)) });
  });

  router.get("/:id/export", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (Number.isNaN(id)) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const access = await getResourceAccess(db, "play", id, user);
    if (!access) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }
    if (!access.access.canExport) return respondForbidden(res);

    const row = await db
      .prepare(
        "SELECT id, stable_id, name, description, schema_version, play_data_json, is_starred, created_at, updated_at, deleted_at FROM plays WHERE id = ? AND deleted_at IS NULL",
      )
      .get(id) as StoredPlayRow | undefined;

    if (!row) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    res.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName(row.name, "play", "ffplay.json")}"`);
    return res.status(200).json(playToEnvelope(row));
  });

  router.post("/import/preview", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const parseResult = importRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ ok: false, error: "Invalid request", code: "INVALID_INPUT" });
    }

    try {
      const envelope = parsePlayEnvelope(parseResult.data.envelope);
      const existing = await readPlayByStableId(db, user.id, envelope.play.stableId);
      return res.status(200).json({
        ok: true,
        item: {
          kind: "play",
          stableId: envelope.play.stableId,
          name: envelope.play.name,
        },
        conflicts: existing ? [conflictFromPlay(existing, envelope.play.name)] : [],
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "Invalid play import file",
        code: "INVALID_IMPORT_FILE",
      });
    }
  });

  router.post("/import", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const parseResult = importRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ ok: false, error: "Invalid request", code: "INVALID_INPUT" });
    }

    try {
      const envelope = parsePlayEnvelope(parseResult.data.envelope);
      const resolutions = parseResolutionMap(parseResult.data.resolutions);
      const existing = await readPlayByStableId(db, user.id, envelope.play.stableId);
      const resolution = existing ? resolutions[playResolutionKey(envelope.play.stableId)] : undefined;
      if (existing && !resolution) {
        return res.status(400).json({
          ok: false,
          error: "Import choice required",
          code: "IMPORT_CHOICE_REQUIRED",
          conflicts: [conflictFromPlay(existing, envelope.play.name)],
        });
      }

      const importOne = db.transaction(() => importPlayRecord(db, user.id, envelope.play, resolution));
      const row = await importOne();
      return res.status(201).json({ ok: true, play: rowToResponse(row as unknown as PlayRow, ownerAccess(user)) });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "Import failed",
        code: "INVALID_IMPORT_FILE",
      });
    }
  });

  router.get("/:id", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (Number.isNaN(id)) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const access = await getResourceAccess(db, "play", id, user);
    if (!access) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const row = await db
      .prepare(
        `SELECT p.id, p.stable_id, p.name, p.description, p.schema_version, p.play_data_json,
                p.is_starred, p.created_at, p.updated_at, p.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                ?::integer AS share_id, ?::text AS share_permission
         FROM plays p
         LEFT JOIN users u ON u.id = p.owner_user_id
         WHERE p.id = ? AND p.deleted_at IS NULL`,
      )
      .get(access.access.shareId, access.access.permission, id) as PlayRow | undefined;

    if (!row) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    return res.status(200).json({ ok: true, play: rowToResponse(row, access.access) });
  });

  router.put("/:id", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (Number.isNaN(id)) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const parseResult = updatePlaySchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid request",
        code: "INVALID_INPUT",
        issues: parseResult.error.issues,
      });
    }

    const access = await getResourceAccess(db, "play", id, user);
    if (!access) return respondNotFound(res);
    if (!access.access.canEdit) return respondForbidden(res);
    if (parseResult.data.isStarred !== undefined && !access.access.canStar) return respondForbidden(res);

    const lock = await validateWriteLock(db, "play", id, user, access.access, parseResult.data.lockToken);
    if (!lock.ok) return respondLockRequired(res, lock.error, lock.lock);

    const updates: string[] = [];
    const params: (string | number | null)[] = [];
    const now = new Date().toISOString();
    updates.push("updated_at = ?");
    params.push(now);

    if (parseResult.data.name !== undefined) {
      updates.push("name = ?");
      params.push(parseResult.data.name);
    }
    if (parseResult.data.description !== undefined) {
      updates.push("description = ?");
      params.push(parseResult.data.description || null);
    }
    if (parseResult.data.playData !== undefined) {
      let serialized: { json: string; schemaVersion: number };
      try {
        const config = await readUserPlayerConfig(db, user.id);
        serialized = injectPlayerConfig(parseResult.data.playData, config);
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : "Invalid play data",
          code: "INVALID_PLAY_DATA",
        });
      }
      updates.push("play_data_json = ?, schema_version = ?");
      params.push(serialized.json, serialized.schemaVersion);
    }
    if (parseResult.data.isStarred !== undefined) {
      updates.push("is_starred = ?");
      params.push(parseResult.data.isStarred ? 1 : 0);
    }

    params.push(id);
    await db.prepare(
      `UPDATE plays SET ${updates.join(", ")} WHERE id = ? AND deleted_at IS NULL`,
    ).run(...params);

    const row = await db
      .prepare(
        `SELECT p.id, p.stable_id, p.name, p.description, p.schema_version, p.play_data_json,
                p.is_starred, p.created_at, p.updated_at, p.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                ?::integer AS share_id, ?::text AS share_permission
         FROM plays p
         LEFT JOIN users u ON u.id = p.owner_user_id
         WHERE p.id = ?`,
      )
      .get(access.access.shareId, access.access.permission, id) as PlayRow;

    return res.status(200).json({ ok: true, play: rowToResponse(row, access.access) });
  });

  router.delete("/:id", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (Number.isNaN(id)) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const access = await getResourceAccess(db, "play", id, user);
    if (!access) return respondNotFound(res);
    if (!access.access.canDelete) return respondForbidden(res);

    await db.prepare(
      "UPDATE plays SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
    ).run(id);

    return res.status(200).json({ ok: true });
  });

  router.post("/:id/duplicate", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (Number.isNaN(id)) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const access = await getResourceAccess(db, "play", id, user);
    if (!access) return respondNotFound(res);
    if (!access.access.canDuplicate) return respondForbidden(res);

    const row = await db
      .prepare(
        "SELECT name, description, play_data_json, schema_version FROM plays WHERE id = ? AND deleted_at IS NULL",
      )
      .get(id) as
      | { name: string; description: string | null; play_data_json: string; schema_version: number }
      | undefined;

    if (!row) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const nameSchema = z.string().trim().min(1).max(255).optional();
    const parsedName = nameSchema.safeParse(req.body?.name);
    const newName = parsedName.success && parsedName.data ? parsedName.data : `${row.name} Copy`;

    const now = new Date().toISOString();
    const result = await db
      .prepare(
        "INSERT INTO plays (owner_user_id, stable_id, name, description, play_data_json, schema_version, is_starred, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(user.id, createStableId(), newName, row.description, row.play_data_json, row.schema_version, 0, now, now);

    const newId = Number(result.lastInsertRowid);
    const newRow = await db
      .prepare(
        `SELECT p.id, p.stable_id, p.name, p.description, p.schema_version, p.play_data_json,
                p.is_starred, p.created_at, p.updated_at, p.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                NULL::integer AS share_id, NULL::text AS share_permission
         FROM plays p
         JOIN users u ON u.id = p.owner_user_id
         WHERE p.id = ?`,
      )
      .get(newId) as PlayRow;

    return res.status(201).json({ ok: true, play: rowToResponse(newRow, ownerAccess(user)) });
  });

  return router;
}
