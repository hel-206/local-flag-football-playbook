import type { EditorState, PlayerId } from "./types";

const KNOWN_PLAYER_IDS: PlayerId[] = ["X", "Y", "C", "Z", "Q"];

export interface PlayerPositionConfig {
  label: string;
  color: string;
  fill: string;
}

export type PlayerConfig = Record<PlayerId, PlayerPositionConfig>;

export interface PlayerConfigExtras {
  audibleColor: string;
}

export interface FullPlayerConfig {
  players: PlayerConfig;
  extras: PlayerConfigExtras;
}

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

export const PLAYER_CONFIG_STANDARD_COLORS = [
  "#e83d43",
  "#5c9f31",
  "#ef7b28",
  "#336f9f",
  "#41464d",
  "#f3c300",
  "#7c3aed",
  "#e84e91",
];

export function applyPlayerConfig(
  editor: EditorState,
  config: PlayerConfig,
): EditorState {
  const players = { ...editor.players };
  for (const id of KNOWN_PLAYER_IDS) {
    const position = config[id];
    if (!position) continue;
    players[id] = {
      ...players[id],
      label: position.label.trim() || id,
      color: position.color,
      fill: position.fill,
    };
  }
  return { ...editor, players };
}

export function deriveFillFromColor(color: string): string {
  // ponytail: simple fixed tints for standard colors; for custom colors
  // we fall back to a very light gray so the marker remains readable.
  const tints: Record<string, string> = {
    "#e83d43": "#ffe8e8",
    "#5c9f31": "#edf8e6",
    "#ef7b28": "#fff0e5",
    "#336f9f": "#e8f2f9",
    "#41464d": "#f0f1f2",
    "#f3c300": "#fff9e0",
    "#7c3aed": "#f3edff",
    "#e84e91": "#ffebf2",
  };
  return tints[color.toLowerCase()] ?? "#f4f4f4";
}

export function normalizePlayerConfigExtras(
  extras: Partial<PlayerConfigExtras> | undefined,
): PlayerConfigExtras {
  return {
    audibleColor:
      extras?.audibleColor && /^#[0-9a-fA-F]{6}$/.test(extras.audibleColor)
        ? extras.audibleColor
        : DEFAULT_PLAYER_CONFIG_EXTRAS.audibleColor,
  };
}

export function isDefaultPlayerConfig(players: PlayerConfig): boolean {
  return Object.entries(players).every(
    ([id, position]) =>
      DEFAULT_PLAYER_CONFIG[id as PlayerId].label === position.label &&
      DEFAULT_PLAYER_CONFIG[id as PlayerId].color === position.color &&
      DEFAULT_PLAYER_CONFIG[id as PlayerId].fill === position.fill,
  );
}

export function isDefaultFullPlayerConfig(
  players: PlayerConfig,
  extras: PlayerConfigExtras,
): boolean {
  return (
    extras.audibleColor === DEFAULT_PLAYER_CONFIG_EXTRAS.audibleColor &&
    isDefaultPlayerConfig(players)
  );
}

export function validatePlayerConfig(config: PlayerConfig): boolean {
  const requiredIds: PlayerId[] = ["X", "Y", "C", "Z", "Q"];
  return requiredIds.every(
    (id) =>
      config[id] != null &&
      typeof config[id].label === "string" &&
      typeof config[id].color === "string" &&
      typeof config[id].fill === "string",
  );
}

export function validatePlayerConfigExtras(
  extras: PlayerConfigExtras,
): boolean {
  return (
    typeof extras.audibleColor === "string" &&
    /^#[0-9a-fA-F]{6}$/.test(extras.audibleColor)
  );
}

export async function fetchPlayerConfig(): Promise<FullPlayerConfig | null> {
  try {
    const response = await fetch("/api/settings", { credentials: "same-origin" });
    const data = (await response.json()) as {
      ok?: boolean;
      settings?: {
        playerConfig?: PlayerConfig;
        playerConfigExtras?: Partial<PlayerConfigExtras>;
      };
    };
    if (response.ok && data.ok && data.settings?.playerConfig) {
      return {
        players: data.settings.playerConfig,
        extras: normalizePlayerConfigExtras(data.settings.playerConfigExtras),
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function savePlayerConfig(
  players: PlayerConfig,
  extras: PlayerConfigExtras,
  applyToAllPlays: boolean,
): Promise<FullPlayerConfig | null> {
  const response = await fetch("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      playerConfig: players,
      playerConfigExtras: extras,
      applyToAllPlays,
    }),
  });
  const data = (await response.json()) as {
    ok?: boolean;
    settings?: {
      playerConfig?: PlayerConfig;
      playerConfigExtras?: Partial<PlayerConfigExtras>;
    };
  };
  if (response.ok && data.ok && data.settings?.playerConfig) {
    return {
      players: data.settings.playerConfig,
      extras: normalizePlayerConfigExtras(data.settings.playerConfigExtras),
    };
  }
  return null;
}
