import express, { type Response } from "express";
import { z } from "zod";
import { type AuthenticatedRequest } from "../auth/session.js";
import type { Database } from "../db.js";

export interface PlayerPositionConfig {
  label: string;
  color: string;
  fill: string;
}

export interface PlayerConfigExtras {
  audibleColor: string;
}

export type PlayerConfig = Record<string, PlayerPositionConfig>;

export const DEFAULT_PLAYER_CONFIG: PlayerConfig = {
  X: { label: "X", color: "#e83d43", fill: "#ffe8e8" },
  Y: { label: "Y", color: "#5c9f31", fill: "#edf8e6" },
  C: { label: "C", color: "#ef7b28", fill: "#fff0e5" },
  Z: { label: "Z", color: "#336f9f", fill: "#e8f2f9" },
  Q: { label: "Q", color: "#41464d", fill: "#f0f1f2" },
};

export const DEFAULT_PLAYER_CONFIG_EXTRAS: PlayerConfigExtras = {
  audibleColor: "#7c3aed",
};

const KNOWN_PLAYER_IDS = ["X", "Y", "C", "Z", "Q"] as const;

const playerPositionConfigSchema = z.object({
  label: z.string().max(20),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

const playerConfigExtrasSchema = z.object({
  audibleColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

const playerConfigSchema = z.record(z.string(), playerPositionConfigSchema).superRefine((config, context) => {
  for (const playerId of KNOWN_PLAYER_IDS) {
    if (!config[playerId]) {
      context.addIssue({
        code: "custom",
        message: `Missing config for ${playerId}`,
        path: [playerId],
      });
    }
  }
});

const updateSettingsSchema = z.object({
  playerConfig: playerConfigSchema,
  playerConfigExtras: playerConfigExtrasSchema.default({ audibleColor: DEFAULT_PLAYER_CONFIG_EXTRAS.audibleColor }),
  applyToAllPlays: z.boolean().default(false),
});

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

export function parsePlayerConfig(json: string | null | undefined): PlayerConfig {
  if (!json) return { ...DEFAULT_PLAYER_CONFIG };
  try {
    const parsed = JSON.parse(json) as unknown;
    const result = playerConfigSchema.safeParse(parsed);
    if (result.success) return result.data;
  } catch {
    // fall through to default
  }
  return { ...DEFAULT_PLAYER_CONFIG };
}

export function parsePlayerConfigExtras(
  json: string | null | undefined,
): PlayerConfigExtras {
  if (!json) return { ...DEFAULT_PLAYER_CONFIG_EXTRAS };
  try {
    const parsed = JSON.parse(json) as unknown;
    const result = playerConfigExtrasSchema.safeParse(parsed);
    if (result.success) return result.data;
  } catch {
    // fall through to default
  }
  return { ...DEFAULT_PLAYER_CONFIG_EXTRAS };
}

export function serializePlayerConfig(config: PlayerConfig): string {
  return JSON.stringify(config);
}

export function serializePlayerConfigExtras(extras: PlayerConfigExtras): string {
  return JSON.stringify(extras);
}

export function createSettingsRouter(db: Database) {
  const router = express.Router();

  router.get("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const row = await db
      .prepare(
        "SELECT player_config_json, player_config_extras_json FROM user_settings WHERE user_id = ?",
      )
      .get(user.id) as
      | { player_config_json: string; player_config_extras_json: string }
      | undefined;

    const playerConfig = parsePlayerConfig(row?.player_config_json);
    const playerConfigExtras = parsePlayerConfigExtras(
      row?.player_config_extras_json,
    );

    return res.status(200).json({
      ok: true,
      settings: { playerConfig, playerConfigExtras },
    });
  });

  router.put("/", async (req: AuthenticatedRequest, res: Response) => {
    const user = requireUser(req, res);
    if (!user) return;

    const parseResult = updateSettingsSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid request",
        code: "INVALID_INPUT",
        issues: parseResult.error.issues,
      });
    }

    const { playerConfig, playerConfigExtras, applyToAllPlays } = parseResult.data;
    const configJson = serializePlayerConfig(playerConfig);
    const extrasJson = serializePlayerConfigExtras(playerConfigExtras);
    const now = new Date().toISOString();

    await db.prepare(
      `INSERT INTO user_settings (user_id, player_config_json, player_config_extras_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         player_config_json = excluded.player_config_json,
         player_config_extras_json = excluded.player_config_extras_json,
         updated_at = excluded.updated_at`,
    ).run(user.id, configJson, extrasJson, now);

    if (applyToAllPlays) {
      const plays = await db
        .prepare(
          "SELECT id, play_data_json FROM plays WHERE owner_user_id = ? AND deleted_at IS NULL",
        )
        .all(user.id) as { id: number; play_data_json: string }[];

      const updatePlay = db.prepare(
        "UPDATE plays SET play_data_json = ?, schema_version = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?",
      );

      for (const play of plays) {
        try {
          const data = JSON.parse(play.play_data_json) as {
            schemaVersion?: number;
            play?: { playerConfig?: PlayerConfig } & Record<string, unknown>;
          };
          if (!data.play) continue;
          data.play = {
            ...data.play,
            playerConfig,
            playerConfigExtras,
          };
          const schemaVersion = Math.max(data.schemaVersion ?? 5, 6);
          await updatePlay.run(
            JSON.stringify(data),
            schemaVersion,
            now,
            play.id,
            user.id,
          );
        } catch {
          // Skip plays with malformed JSON.
        }
      }
    }

    return res.status(200).json({
      ok: true,
      settings: { playerConfig, playerConfigExtras },
    });
  });

  return router;
}
