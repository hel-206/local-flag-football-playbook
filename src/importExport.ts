export type ImportResolution = "overwrite" | "copy";

export interface ImportConflict {
  kind: "play" | "playbook";
  stableId: string;
  name: string;
  existing: {
    id: number;
    stableId: string;
    name: string;
    deleted: boolean;
    updatedAt: string;
  };
}

export interface ImportPreview {
  ok?: boolean;
  error?: string;
  item?: {
    kind: "play" | "playbook";
    stableId: string;
    name: string;
  };
  conflicts?: ImportConflict[];
}

export function playResolutionKey(stableId: string): string {
  return `play:${stableId}`;
}

export function playbookResolutionKey(stableId: string): string {
  return `playbook:${stableId}`;
}

export function conflictChoiceKey(conflict: ImportConflict): string {
  return conflict.kind === "play"
    ? playResolutionKey(conflict.stableId)
    : playbookResolutionKey(conflict.stableId);
}

export async function readJsonFile(file: File): Promise<unknown> {
  if (typeof file.text === "function") {
    return JSON.parse(await file.text()) as unknown;
  }
  return JSON.parse(await readFileWithReader(file)) as unknown;
}

export function downloadJsonFile(value: unknown, fallbackName: string, extension: string): void {
  const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = safeDownloadName(fallbackName, extension);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
}

function safeDownloadName(value: string, extension: string): string {
  const base = value
    .trim()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return `${base || "export"}.${extension}`;
}

function readFileWithReader(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsText(file);
  });
}
