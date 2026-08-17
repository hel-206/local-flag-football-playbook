import express, { type Response } from "express";
import { z } from "zod";
import { type AuthenticatedRequest } from "../auth/session.js";
import type { Database } from "../db.js";
import {
  EXPORT_VERSION,
  PLAYBOOK_EXPORT_KIND,
  conflictFromPlay,
  conflictFromPlaybook,
  createStableId,
  importPlayRecord,
  importPlaybookRecord,
  parsePlaybookEnvelope,
  parseResolutionMap,
  playResolutionKey,
  playbookResolutionKey,
  readPlayByStableId,
  readPlaybookByStableId,
  type ExportedPlay,
  type ImportConflict,
  type PlaybookExportEnvelope,
  type SnapshotMode,
  type StoredPlayRow,
  type StoredPlaybookRow,
} from "../importExport.js";
import { validatePlayData } from "../plays/schema.js";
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
import { validatePlaybookData, type PlaybookData } from "./schema.js";
import { organizationCapability } from "../organizations.js";

interface PlaybookRow {
  id: number;
  stable_id: string;
  name: string;
  schema_version: number;
  playbook_data_json: string;
  created_at: string;
  updated_at: string;
  owner_user_id: number;
  owner_email: string;
  owner_first_name: string;
  share_id: number | null;
  share_permission: SharePermission | null;
}

interface PlaybookResponse {
  id: number;
  stableId: string;
  name: string;
  schemaVersion: number;
  playbookData: unknown;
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

function rowToResponse(row: PlaybookRow, access: AccessSummary): PlaybookResponse {
  return {
    id: row.id,
    stableId: row.stable_id,
    name: row.name,
    schemaVersion: row.schema_version,
    playbookData: JSON.parse(row.playbook_data_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    access,
  };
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

const createPlaybookSchema = z.object({
  name: z.string().trim().min(1).max(255),
  playbookData: z.unknown(),
  organizationId: z.number().int().positive().optional(),
  owningTeamId: z.number().int().positive().optional(),
});

const updatePlaybookSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  playbookData: z.unknown().optional(),
  lockToken: z.string().optional(),
});

const importRequestSchema = z.object({
  envelope: z.unknown(),
  resolutions: z.unknown().optional(),
});

function serializePlaybookData(value: unknown): { json: string; schemaVersion: number } {
  const data = validatePlaybookData(value);
  return { json: JSON.stringify(data), schemaVersion: data.schemaVersion };
}

function safeDownloadName(value: string, fallback: string, extension: string): string {
  const base = value
    .trim()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return `${base || fallback}.${extension}`;
}

async function readSourcePlay(
  db: Database,
  userId: number,
  playId: number,
  activeOnly: boolean,
): Promise<StoredPlayRow | undefined> {
  const deletedClause = activeOnly ? " AND deleted_at IS NULL" : "";
  return await db
    .prepare(
      `SELECT id, stable_id, name, description, schema_version, play_data_json, is_starred, created_at, updated_at, deleted_at FROM plays WHERE id = ? AND owner_user_id = ?${deletedClause}`,
    )
    .get(playId, userId) as StoredPlayRow | undefined;
}

function embeddedStableId(playbookStableId: string, slotIndex: number): string {
  return `embedded:${playbookStableId}:${slotIndex}`;
}

export async function buildPlaybookEnvelope(
  db: Database,
  userId: number,
  row: StoredPlaybookRow,
  snapshotMode: SnapshotMode,
): Promise<PlaybookExportEnvelope> {
  const data = validatePlaybookData(JSON.parse(row.playbook_data_json));
  const exportedPlays = new Map<string, ExportedPlay>();
  const slotSources: PlaybookExportEnvelope["slotSources"] = [];
  const slots: PlaybookData["slots"] = [];

  for (const slot of data.slots) {
    if (!slot.playData || !slot.sourcePlayId) {
      slots.push(slot);
      continue;
    }

    const activeSource = snapshotMode === "refresh"
      ? await readSourcePlay(db, userId, slot.sourcePlayId, true)
      : undefined;
    const anySource = activeSource ?? await readSourcePlay(db, userId, slot.sourcePlayId, false);
    const playData = activeSource
      ? validatePlayData(JSON.parse(activeSource.play_data_json))
      : validatePlayData(slot.playData);
    const stableId = anySource?.stable_id ?? embeddedStableId(row.stable_id, slot.index);
    const name = activeSource?.name ?? anySource?.name ?? (slot.sourcePlayName || `Slot ${slot.index + 1}`);

    if (!exportedPlays.has(stableId)) {
      exportedPlays.set(stableId, {
        stableId,
        name,
        description: anySource?.description ?? null,
        isStarred: anySource?.is_starred === 1,
        schemaVersion: playData.schemaVersion,
        playData,
      });
    }
    slotSources.push({ slotIndex: slot.index, playStableId: stableId });

    slots.push(activeSource
      ? { ...slot, sourcePlayName: activeSource.name, playData }
      : slot);
  }

  const playbookData = validatePlaybookData({ ...data, slots });
  return {
    kind: PLAYBOOK_EXPORT_KIND,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    snapshotMode,
    playbook: {
      stableId: row.stable_id,
      name: row.name,
      schemaVersion: playbookData.schemaVersion,
      playbookData,
    },
    plays: [...exportedPlays.values()],
    slotSources,
  };
}

async function collectImportConflicts(
  db: Database,
  userId: number,
  envelope: PlaybookExportEnvelope,
): Promise<ImportConflict[]> {
  const conflicts: ImportConflict[] = [];
  const playbookMatch = await readPlaybookByStableId(db, userId, envelope.playbook.stableId);
  if (playbookMatch) {
    conflicts.push(conflictFromPlaybook(playbookMatch, envelope.playbook.name));
  }
  for (const play of envelope.plays) {
    const playMatch = await readPlayByStableId(db, userId, play.stableId);
    if (playMatch) {
      conflicts.push(conflictFromPlay(playMatch, play.name));
    }
  }
  return conflicts;
}

function conflictChoiceKey(conflict: ImportConflict): string {
  return conflict.kind === "play"
    ? playResolutionKey(conflict.stableId)
    : playbookResolutionKey(conflict.stableId);
}

function rewriteImportedPlaybookData(
  envelope: PlaybookExportEnvelope,
  importedPlays: Map<string, StoredPlayRow>,
): PlaybookData {
  const data = envelope.playbook.playbookData as PlaybookData;
  const sourcesBySlot = new Map(envelope.slotSources.map((source) => [source.slotIndex, source.playStableId]));
  const slots = data.slots.map((slot) => {
    if (!slot.playData) return slot;
    const playStableId = sourcesBySlot.get(slot.index);
    if (!playStableId) {
      throw new Error(`Missing slot source for slot ${slot.index}`);
    }
    const importedPlay = importedPlays.get(playStableId);
    if (!importedPlay) {
      throw new Error(`Missing imported play for slot ${slot.index}`);
    }
    return {
      ...slot,
      sourcePlayId: importedPlay.id,
      sourcePlayName: importedPlay.name,
    };
  });
  return validatePlaybookData({ ...data, slots });
}

export function createPlaybooksRouter(db: Database) {
  const router = express.Router();

  router.use("/:id/shares", createShareManagementRouter(db, "playbook"));
  router.use("/:id/lock", createLockRouter(db, "playbook"));
  router.post("/:id/leave", createLeaveShareHandler(db, "playbook"));

  router.get("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;
    const organizationParam = req.query.organizationId;
    if (organizationParam !== undefined) {
      const organizationId=Number(organizationParam), teamParam=req.query.teamId, teamId=teamParam===undefined?undefined:Number(teamParam), archive=req.query.archive==="true";
      if(!Number.isInteger(organizationId)||organizationId<=0||(teamId!==undefined&&(!Number.isInteger(teamId)||teamId<=0)))return res.status(400).json({ok:false,error:"Invalid vault filter",code:"INVALID_INPUT"});
      const cap=await organizationCapability(db,organizationId,user);if(!cap)return respondNotFound(res);
      const filter=archive?"b.owning_team_id IS NULL":teamId?"(b.owning_team_id = ? OR EXISTS (SELECT 1 FROM playbook_team_access ta WHERE ta.playbook_id=b.id AND ta.team_id=?))":"b.owning_team_id IS NOT NULL";
      const rows=await db.prepare(`SELECT b.id,b.stable_id,b.name,b.schema_version,b.playbook_data_json,b.created_at,b.updated_at,b.owner_user_id,u.email AS owner_email,u.first_name AS owner_first_name,NULL::integer AS share_id,NULL::text AS share_permission FROM playbooks b LEFT JOIN users u ON u.id=b.owner_user_id WHERE b.organization_id=? AND b.deleted_at IS NULL AND ${filter} ORDER BY b.updated_at DESC`).all(...(teamId&&!archive?[organizationId,teamId,teamId]:[organizationId])) as PlaybookRow[];
      const accessible=await Promise.all(rows.map(async row=>({row,access:await getResourceAccess(db,"playbook",row.id,user)})));
      return res.json({ok:true,playbooks:accessible.filter(item=>item.access).map(item=>rowToResponse(item.row,item.access!.access))});
    }
    const email = user.email.trim().toLowerCase();

    const ownedRows = await db
      .prepare(
        `SELECT b.id, b.stable_id, b.name, b.schema_version, b.playbook_data_json,
                b.created_at, b.updated_at, b.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                NULL::integer AS share_id, NULL::text AS share_permission
         FROM playbooks b
         LEFT JOIN users u ON u.id = b.owner_user_id
         WHERE b.owner_user_id = ? AND b.deleted_at IS NULL`,
      )
      .all(user.id) as PlaybookRow[];
    const sharedRows = await db
      .prepare(
        `SELECT b.id, b.stable_id, b.name, b.schema_version, b.playbook_data_json,
                b.created_at, b.updated_at, b.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                s.id AS share_id, s.permission AS share_permission
         FROM playbook_shares s
         JOIN playbooks b ON b.id = s.playbook_id
         LEFT JOIN users u ON u.id = b.owner_user_id
         WHERE s.invited_email_normalized = ?
           AND s.revoked_at IS NULL
           AND s.accepted_user_id = ?
           AND b.deleted_at IS NULL
           AND b.owner_user_id <> ?`,
      )
      .all(email, user.id, user.id) as PlaybookRow[];

    const rows = [...ownedRows, ...sharedRows].sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    );

    return res.status(200).json({ ok: true, playbooks: rows.map((row) => rowToResponse(row, accessFromRow(row))) });
  });

  router.post("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const parseResult = createPlaybookSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid request",
        code: "INVALID_INPUT",
        issues: parseResult.error.issues,
      });
    }

    let serialized: { json: string; schemaVersion: number };
    try {
      serialized = serializePlaybookData(parseResult.data.playbookData);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "Invalid playbook data",
        code: "INVALID_PLAYBOOK_DATA",
      });
    }

    const now = new Date().toISOString();
    if (parseResult.data.organizationId !== undefined || parseResult.data.owningTeamId !== undefined) {
      const organizationId = parseResult.data.organizationId;
      const owningTeamId = parseResult.data.owningTeamId;
      if (!organizationId || !owningTeamId) return res.status(400).json({ ok:false,error:"Organization and owning team are required together",code:"INVALID_INPUT" });
      const capability = await organizationCapability(db, organizationId, user, owningTeamId);
      const team = await db.prepare("SELECT id FROM teams WHERE id=? AND organization_id=? AND archived_at IS NULL").get(owningTeamId, organizationId);
      if (!capability?.canManageTeam || !team) return respondForbidden(res);
      const result = await db.prepare("INSERT INTO playbooks (owner_user_id,organization_id,owning_team_id,creator_user_id,stable_id,name,playbook_data_json,schema_version,created_at,updated_at) VALUES (NULL,?,?,?,?,?,?,?,?,?)")
        .run(organizationId, owningTeamId, user.id, createStableId(), parseResult.data.name, serialized.json, serialized.schemaVersion, now, now);
      const id=Number(result.lastInsertRowid); const access=await getResourceAccess(db,"playbook",id,user);
      const row=await db.prepare(`SELECT b.id,b.stable_id,b.name,b.schema_version,b.playbook_data_json,b.created_at,b.updated_at,b.owner_user_id,u.email AS owner_email,u.first_name AS owner_first_name,NULL::integer AS share_id,NULL::text AS share_permission FROM playbooks b LEFT JOIN users u ON u.id=b.owner_user_id WHERE b.id=?`).get(id) as PlaybookRow;
      return res.status(201).json({ok:true,playbook:rowToResponse(row,access!.access)});
    }
    const result = await db
      .prepare(
        "INSERT INTO playbooks (owner_user_id, stable_id, name, playbook_data_json, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(user.id, createStableId(), parseResult.data.name, serialized.json, serialized.schemaVersion, now, now);

    const row = await db
      .prepare(
        `SELECT b.id, b.stable_id, b.name, b.schema_version, b.playbook_data_json,
                b.created_at, b.updated_at, b.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                NULL::integer AS share_id, NULL::text AS share_permission
         FROM playbooks b
         LEFT JOIN users u ON u.id = b.owner_user_id
         WHERE b.id = ?`,
      )
      .get(Number(result.lastInsertRowid)) as PlaybookRow;

    return res.status(201).json({ ok: true, playbook: rowToResponse(row, ownerAccess(user)) });
  });

  router.get("/:id/export", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (Number.isNaN(id)) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const snapshotMode = req.query.snapshotMode;
    if (snapshotMode !== "stored" && snapshotMode !== "refresh") {
      return res.status(400).json({
        ok: false,
        error: "Choose stored or refreshed snapshots before export",
        code: "INVALID_SNAPSHOT_MODE",
      });
    }

    const access = await getResourceAccess(db, "playbook", id, user);
    if (!access) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }
    if (!access.access.canExport) return respondForbidden(res);
    if (!access.access.isOwner && snapshotMode === "refresh") {
      return res.status(403).json({
        ok: false,
        error: "Only the owner can export refreshed source plays from a shared playbook",
        code: "FORBIDDEN",
      });
    }

    const row = await db
      .prepare(
        "SELECT id, stable_id, name, schema_version, playbook_data_json, created_at, updated_at, deleted_at FROM playbooks WHERE id = ? AND deleted_at IS NULL",
      )
      .get(id) as StoredPlaybookRow | undefined;

    if (!row) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    try {
      const envelope = await buildPlaybookEnvelope(db, access.ownerUserId, row, snapshotMode);
      res.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName(row.name, "playbook", "ffplaybook.json")}"`);
      return res.status(200).json(envelope);
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "Export failed",
        code: "EXPORT_FAILED",
      });
    }
  });

  router.post("/import/preview", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const parseResult = importRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ ok: false, error: "Invalid request", code: "INVALID_INPUT" });
    }

    try {
      const envelope = parsePlaybookEnvelope(parseResult.data.envelope);
      return res.status(200).json({
        ok: true,
        item: {
          kind: "playbook",
          stableId: envelope.playbook.stableId,
          name: envelope.playbook.name,
        },
        conflicts: await collectImportConflicts(db, user.id, envelope),
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "Invalid playbook import file",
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
      const envelope = parsePlaybookEnvelope(parseResult.data.envelope);
      const resolutions = parseResolutionMap(parseResult.data.resolutions);
      const conflicts = await collectImportConflicts(db, user.id, envelope);
      const missingChoices = conflicts.filter((conflict) => !resolutions[conflictChoiceKey(conflict)]);
      if (missingChoices.length > 0) {
        return res.status(400).json({
          ok: false,
          error: "Import choices required",
          code: "IMPORT_CHOICE_REQUIRED",
          conflicts: missingChoices,
        });
      }

      const importOne = db.transaction(async () => {
        const importedPlays = new Map<string, StoredPlayRow>();
        for (const play of envelope.plays) {
          const existing = await readPlayByStableId(db, user.id, play.stableId);
          const resolution = existing ? resolutions[playResolutionKey(play.stableId)] : undefined;
          importedPlays.set(play.stableId, await importPlayRecord(db, user.id, play, resolution));
        }

        const existingPlaybook = await readPlaybookByStableId(db, user.id, envelope.playbook.stableId);
        const playbookResolution = existingPlaybook
          ? resolutions[playbookResolutionKey(envelope.playbook.stableId)]
          : undefined;
        const playbookData = rewriteImportedPlaybookData(envelope, importedPlays);
        return importPlaybookRecord(db, user.id, envelope.playbook, playbookData, playbookResolution);
      });

      const row = await importOne();
      return res.status(201).json({ ok: true, playbook: rowToResponse(row as unknown as PlaybookRow, ownerAccess(user)) });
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

    const access = await getResourceAccess(db, "playbook", id, user);
    if (!access) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const row = await db
      .prepare(
        `SELECT b.id, b.stable_id, b.name, b.schema_version, b.playbook_data_json,
                b.created_at, b.updated_at, b.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                ?::integer AS share_id, ?::text AS share_permission
         FROM playbooks b
         LEFT JOIN users u ON u.id = b.owner_user_id
         WHERE b.id = ? AND b.deleted_at IS NULL`,
      )
      .get(access.access.shareId, access.access.permission, id) as PlaybookRow | undefined;

    if (!row) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    return res.status(200).json({ ok: true, playbook: rowToResponse(row, access.access) });
  });

  router.put("/:id", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (Number.isNaN(id)) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const parseResult = updatePlaybookSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid request",
        code: "INVALID_INPUT",
        issues: parseResult.error.issues,
      });
    }

    const access = await getResourceAccess(db, "playbook", id, user);
    if (!access) return respondNotFound(res);
    if (!access.access.canEdit) return respondForbidden(res);

    const lock = await validateWriteLock(db, "playbook", id, user, access.access, parseResult.data.lockToken);
    if (!lock.ok) return respondLockRequired(res, lock.error, lock.lock);

    const updates = ["updated_at = ?"];
    const params: (string | number)[] = [new Date().toISOString()];
    if (parseResult.data.name !== undefined) {
      updates.push("name = ?");
      params.push(parseResult.data.name);
    }
    if (parseResult.data.playbookData !== undefined) {
      let serialized: { json: string; schemaVersion: number };
      try {
        serialized = serializePlaybookData(parseResult.data.playbookData);
      } catch (err) {
        return res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message : "Invalid playbook data",
          code: "INVALID_PLAYBOOK_DATA",
        });
      }
      updates.push("playbook_data_json = ?", "schema_version = ?");
      params.push(serialized.json, serialized.schemaVersion);
    }

    params.push(id);
    await db.prepare(
      `UPDATE playbooks SET ${updates.join(", ")} WHERE id = ? AND deleted_at IS NULL`,
    ).run(...params);

    const row = await db
      .prepare(
        `SELECT b.id, b.stable_id, b.name, b.schema_version, b.playbook_data_json,
                b.created_at, b.updated_at, b.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                ?::integer AS share_id, ?::text AS share_permission
         FROM playbooks b
         LEFT JOIN users u ON u.id = b.owner_user_id
         WHERE b.id = ?`,
      )
      .get(access.access.shareId, access.access.permission, id) as PlaybookRow;

    return res.status(200).json({ ok: true, playbook: rowToResponse(row, access.access) });
  });

  router.delete("/:id", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const id = Number(req.params.id);
    if (Number.isNaN(id)) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const access = await getResourceAccess(db, "playbook", id, user);
    if (!access) return respondNotFound(res);
    if (!access.access.canDelete) return respondForbidden(res);

    await db.prepare(
      "UPDATE playbooks SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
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

    const access = await getResourceAccess(db, "playbook", id, user);
    if (!access) return respondNotFound(res);
    if (!access.access.canDuplicate) return respondForbidden(res);

    const row = await db
      .prepare(
        "SELECT name, playbook_data_json, schema_version FROM playbooks WHERE id = ? AND deleted_at IS NULL",
      )
      .get(id) as { name: string; playbook_data_json: string; schema_version: number } | undefined;

    if (!row) {
      return res.status(404).json({ ok: false, error: "Not found", code: "NOT_FOUND" });
    }

    const nameSchema = z.string().trim().min(1).max(255).optional();
    const parsedName = nameSchema.safeParse(req.body?.name);
    const newName = parsedName.success && parsedName.data ? parsedName.data : `${row.name} Copy`;
    const now = new Date().toISOString();
    const result = await db
      .prepare(
        "INSERT INTO playbooks (owner_user_id, stable_id, name, playbook_data_json, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(user.id, createStableId(), newName, row.playbook_data_json, row.schema_version, now, now);

    const newRow = await db
      .prepare(
        `SELECT b.id, b.stable_id, b.name, b.schema_version, b.playbook_data_json,
                b.created_at, b.updated_at, b.owner_user_id,
                u.email AS owner_email, u.first_name AS owner_first_name,
                NULL::integer AS share_id, NULL::text AS share_permission
         FROM playbooks b
         JOIN users u ON u.id = b.owner_user_id
         WHERE b.id = ?`,
      )
      .get(Number(result.lastInsertRowid)) as PlaybookRow;

    return res.status(201).json({ ok: true, playbook: rowToResponse(newRow, ownerAccess(user)) });
  });

  return router;
}
