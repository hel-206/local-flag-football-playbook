import crypto from "node:crypto";
import { z } from "zod";
import type { Database } from "./db.js";
import { validatePlayData } from "./plays/schema.js";
import { validatePlaybookData } from "./playbooks/schema.js";

export const PLAY_EXPORT_KIND = "flag-football-play";
export const PLAYBOOK_EXPORT_KIND = "flag-football-playbook";
export const EXPORT_VERSION = 1;

const stableIdSchema = z.string().trim().min(1).max(200);
const importResolutionSchema = z.enum(["overwrite", "copy"]);

export type ImportResolution = z.infer<typeof importResolutionSchema>;

const exportedPlaySchema = z.object({
  stableId: stableIdSchema,
  name: z.string().max(255),
  description: z.string().max(1000).nullable(),
  isStarred: z.boolean(),
  schemaVersion: z.number().int().min(1),
  playData: z.unknown(),
});

const playEnvelopeSchema = z.object({
  kind: z.literal(PLAY_EXPORT_KIND),
  version: z.literal(EXPORT_VERSION),
  exportedAt: z.string().min(1),
  play: exportedPlaySchema,
});

const exportedPlaybookSchema = z.object({
  stableId: stableIdSchema,
  name: z.string().trim().min(1).max(255),
  schemaVersion: z.number().int().min(1),
  playbookData: z.unknown(),
});

const playbookEnvelopeSchema = z.object({
  kind: z.literal(PLAYBOOK_EXPORT_KIND),
  version: z.literal(EXPORT_VERSION),
  exportedAt: z.string().min(1),
  snapshotMode: z.enum(["stored", "refresh"]),
  playbook: exportedPlaybookSchema,
  plays: z.array(exportedPlaySchema).max(120),
  slotSources: z.array(z.object({
    slotIndex: z.number().int().min(0).max(119),
    playStableId: stableIdSchema,
  })).max(120),
});

export type ExportedPlay = z.infer<typeof exportedPlaySchema>;
export type PlayExportEnvelope = z.infer<typeof playEnvelopeSchema>;
export type PlaybookExportEnvelope = z.infer<typeof playbookEnvelopeSchema>;
export type SnapshotMode = PlaybookExportEnvelope["snapshotMode"];

export interface StableMatch {
  id: number;
  stableId: string;
  name: string;
  deleted: boolean;
  updatedAt: string;
}

export interface ImportConflict {
  kind: "play" | "playbook";
  stableId: string;
  name: string;
  existing: StableMatch;
}

export interface StoredPlayRow {
  id: number;
  stable_id: string;
  name: string;
  description: string | null;
  schema_version: number;
  play_data_json: string;
  is_starred: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface StoredPlaybookRow {
  id: number;
  stable_id: string;
  name: string;
  schema_version: number;
  playbook_data_json: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export function createStableId(): string {
  return crypto.randomUUID();
}

export function playResolutionKey(stableId: string): string {
  return `play:${stableId}`;
}

export function playbookResolutionKey(stableId: string): string {
  return `playbook:${stableId}`;
}

export function parseResolutionMap(value: unknown): Record<string, ImportResolution> {
  if (value === undefined || value === null) return {};
  const result = z.record(z.string(), importResolutionSchema).safeParse(value);
  if (!result.success) {
    throw new Error("Invalid import choices");
  }
  return result.data;
}

export function parsePlayEnvelope(value: unknown): PlayExportEnvelope {
  const result = playEnvelopeSchema.safeParse(value);
  if (!result.success) {
    throw new Error("Invalid play import file");
  }
  const playData = validatePlayData(result.data.play.playData);
  return {
    ...result.data,
    play: {
      ...result.data.play,
      schemaVersion: playData.schemaVersion,
      playData,
    },
  };
}

export function parsePlaybookEnvelope(value: unknown): PlaybookExportEnvelope {
  const result = playbookEnvelopeSchema.safeParse(value);
  if (!result.success) {
    throw new Error("Invalid playbook import file");
  }

  const playbookData = validatePlaybookData(result.data.playbook.playbookData);
  const plays = result.data.plays.map((play) => {
    const playData = validatePlayData(play.playData);
    return { ...play, schemaVersion: playData.schemaVersion, playData };
  });
  const playStableIds = new Set(plays.map((play) => play.stableId));
  const seenSlots = new Set<number>();
  for (const source of result.data.slotSources) {
    if (seenSlots.has(source.slotIndex)) {
      throw new Error(`Duplicate slot source for slot ${source.slotIndex}`);
    }
    seenSlots.add(source.slotIndex);
    if (!playStableIds.has(source.playStableId)) {
      throw new Error(`Missing exported play for slot ${source.slotIndex}`);
    }
  }

  for (const slot of playbookData.slots) {
    if (slot.playData && !seenSlots.has(slot.index)) {
      throw new Error(`Missing slot source for slot ${slot.index}`);
    }
  }

  return {
    ...result.data,
    playbook: {
      ...result.data.playbook,
      schemaVersion: playbookData.schemaVersion,
      playbookData,
    },
    plays,
  };
}

export function playToEnvelope(row: StoredPlayRow): PlayExportEnvelope {
  const playData = validatePlayData(JSON.parse(row.play_data_json));
  return {
    kind: PLAY_EXPORT_KIND,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    play: {
      stableId: row.stable_id,
      name: row.name,
      description: row.description,
      isStarred: row.is_starred === 1,
      schemaVersion: playData.schemaVersion,
      playData,
    },
  };
}

export async function readPlayByStableId(
  db: Database,
  userId: number,
  stableId: string,
): Promise<StoredPlayRow | undefined> {
  return await db
    .prepare(
      "SELECT id, stable_id, name, description, schema_version, play_data_json, is_starred, created_at, updated_at, deleted_at FROM plays WHERE owner_user_id = ? AND stable_id = ?",
    )
    .get(userId, stableId) as StoredPlayRow | undefined;
}

export async function readPlaybookByStableId(
  db: Database,
  userId: number,
  stableId: string,
): Promise<StoredPlaybookRow | undefined> {
  return await db
    .prepare(
      "SELECT id, stable_id, name, schema_version, playbook_data_json, created_at, updated_at, deleted_at FROM playbooks WHERE owner_user_id = ? AND stable_id = ?",
    )
    .get(userId, stableId) as StoredPlaybookRow | undefined;
}

export function conflictFromPlay(row: StoredPlayRow, importedName: string): ImportConflict {
  return {
    kind: "play",
    stableId: row.stable_id,
    name: importedName,
    existing: {
      id: row.id,
      stableId: row.stable_id,
      name: row.name,
      deleted: row.deleted_at !== null,
      updatedAt: row.updated_at,
    },
  };
}

export function conflictFromPlaybook(
  row: StoredPlaybookRow,
  importedName: string,
): ImportConflict {
  return {
    kind: "playbook",
    stableId: row.stable_id,
    name: importedName,
    existing: {
      id: row.id,
      stableId: row.stable_id,
      name: row.name,
      deleted: row.deleted_at !== null,
      updatedAt: row.updated_at,
    },
  };
}

export async function importPlayRecord(
  db: Database,
  userId: number,
  play: ExportedPlay,
  resolution: ImportResolution | undefined,
): Promise<StoredPlayRow> {
  const playData = validatePlayData(play.playData);
  const existing = await readPlayByStableId(db, userId, play.stableId);
  if (existing && !resolution) {
    throw new Error(`Import choice required for ${play.name || "Imported play"}`);
  }

  const serialized = JSON.stringify(playData);
  const schemaVersion = playData.schemaVersion;
  const now = new Date().toISOString();

  if (existing && resolution === "overwrite") {
    await db.prepare(
      "UPDATE plays SET name = ?, description = ?, play_data_json = ?, schema_version = ?, is_starred = ?, deleted_at = NULL, updated_at = ? WHERE id = ? AND owner_user_id = ?",
    ).run(
      play.name,
      play.description,
      serialized,
      schemaVersion,
      play.isStarred ? 1 : 0,
      now,
      existing.id,
      userId,
    );
    return await readPlayByStableId(db, userId, play.stableId) as StoredPlayRow;
  }

  const stableId = existing ? createStableId() : play.stableId;
  const result = await db
    .prepare(
      "INSERT INTO plays (owner_user_id, stable_id, name, description, play_data_json, schema_version, is_starred, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      userId,
      stableId,
      play.name,
      play.description,
      serialized,
      schemaVersion,
      play.isStarred ? 1 : 0,
      now,
      now,
    );

  return await db
    .prepare(
      "SELECT id, stable_id, name, description, schema_version, play_data_json, is_starred, created_at, updated_at, deleted_at FROM plays WHERE id = ?",
    )
    .get(Number(result.lastInsertRowid)) as StoredPlayRow;
}

export async function importPlaybookRecord(
  db: Database,
  userId: number,
  playbook: PlaybookExportEnvelope["playbook"],
  playbookData: unknown,
  resolution: ImportResolution | undefined,
): Promise<StoredPlaybookRow> {
  const validated = validatePlaybookData(playbookData);
  const existing = await readPlaybookByStableId(db, userId, playbook.stableId);
  if (existing && !resolution) {
    throw new Error(`Import choice required for ${playbook.name}`);
  }

  const serialized = JSON.stringify(validated);
  const schemaVersion = validated.schemaVersion;
  const now = new Date().toISOString();

  if (existing && resolution === "overwrite") {
    await db.prepare(
      "UPDATE playbooks SET name = ?, playbook_data_json = ?, schema_version = ?, deleted_at = NULL, updated_at = ? WHERE id = ? AND owner_user_id = ?",
    ).run(playbook.name, serialized, schemaVersion, now, existing.id, userId);
    return await readPlaybookByStableId(db, userId, playbook.stableId) as StoredPlaybookRow;
  }

  const stableId = existing ? createStableId() : playbook.stableId;
  const result = await db
    .prepare(
      "INSERT INTO playbooks (owner_user_id, stable_id, name, playbook_data_json, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(userId, stableId, playbook.name, serialized, schemaVersion, now, now);

  return await db
    .prepare(
      "SELECT id, stable_id, name, schema_version, playbook_data_json, created_at, updated_at, deleted_at FROM playbooks WHERE id = ?",
    )
    .get(Number(result.lastInsertRowid)) as StoredPlaybookRow;
}
