import { useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from "react";
import type { User } from "./Auth";
import { canCreatePlaybookInVault, type Vault } from "./OrganizationsScreen";
import { ImportChoicesDialog } from "./ImportChoicesDialog";
import { PlayPreview, type PlayPreviewData } from "./PlayCard";
import { loadPlayIntoEditor, type ApiPlay, type SavedPlayData } from "./savedPlays";
import {
  PLAYBOOK_CODE_COLORS,
  PLAYBOOK_MAX_COLUMNS,
  PLAYBOOK_MAX_PAGES,
  PLAYBOOK_MAX_ROWS,
  PLAYBOOK_MAX_SLOTS_PER_PAGE,
  PLAYBOOK_MIN_COLUMNS,
  PLAYBOOK_MIN_ROWS,
  callCodeForSlot,
  createDefaultPlaybookData,
  generateRandomStarts,
  normalizePlaybookData,
  playbookSlotsPerPage,
  resizePlaybookLayout,
  resizePlaybookSlots,
  type ApiPlaybook,
  type PlaybookCodeColor,
  type PlaybookData,
  type PlaybookLayout,
  type PlaybookSlot,
} from "./playbooks";
import {
  downloadJsonFile,
  readJsonFile,
  type ImportConflict,
  type ImportPreview,
  type ImportResolution,
} from "./importExport";
import {
  ShareDialog,
  SharedBadge,
  accessLabel,
  acquireEditLock,
  forceReleaseEditLock,
  releaseEditLock,
  type EditLock,
  type SharingAccess,
} from "./sharing";

interface PlaybooksScreenProps {
  user: User | null;
  initialPlaybookId?: number | null;
  onInitialPlaybookLoaded?: () => void;
  vault?: Vault;
}

type ApiResponse = { ok?: boolean; error?: string; [key: string]: unknown };
type SnapshotExportChoice = "stored" | "refresh";

interface PlaybookImportDraft {
  envelope: unknown;
  conflicts: ImportConflict[];
  resolutions: Record<string, ImportResolution>;
  submitting: boolean;
  error: string | null;
}

async function fetchJson(url: string): Promise<ApiResponse> {
  const response = await fetch(url, { credentials: "same-origin" });
  return await response.json();
}

function responseError(result: PromiseSettledResult<ApiResponse>, fallback: string): string {
  if (result.status === "rejected") return "Network error";
  return result.value.error ?? fallback;
}

export function PlaybooksScreen({ user, initialPlaybookId = null, onInitialPlaybookLoaded, vault = { kind: "personal" } }: PlaybooksScreenProps) {
  const [playbooks, setPlaybooks] = useState<ApiPlaybook[]>([]);
  const [plays, setPlays] = useState<ApiPlay[]>([]);
  const [activePlaybookId, setActivePlaybookId] = useState<number | null>(null);
  const [activePlaybookAccess, setActivePlaybookAccess] = useState<SharingAccess | null>(null);
  const [activePlaybookLock, setActivePlaybookLock] = useState<EditLock | null>(null);
  const [activePlaybookLockError, setActivePlaybookLockError] = useState<string | null>(null);
  const [name, setName] = useState("Big Bowl");
  const [draft, setDraft] = useState<PlaybookData>(() => createDefaultPlaybookData());
  const [pageCountInput, setPageCountInput] = useState(() => String(createDefaultPlaybookData().pageCount));
  const [selectedSlotIndex, setSelectedSlotIndex] = useState(0);
  const [selectedPlayId, setSelectedPlayId] = useState<number | null>(null);
  const [playSearch, setPlaySearch] = useState("");
  const [showPlayDetails, setShowPlayDetails] = useState(false);
  const [showStarredOnly, setShowStarredOnly] = useState(false);
  const [enlargedPageIndex, setEnlargedPageIndex] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [isSetupOpen, setIsSetupOpen] = useState(true);
  const [exportChoiceOpen, setExportChoiceOpen] = useState(false);
  const [exportChoice, setExportChoice] = useState<SnapshotExportChoice | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importDraft, setImportDraft] = useState<PlaybookImportDraft | null>(null);
  const [sharingPlaybook, setSharingPlaybook] = useState<ApiPlaybook | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const loadData = async () => {
      const [playbookResponse, playResponse] = await Promise.allSettled([
        fetchJson(vault.kind === "organization" ? `/api/playbooks?organizationId=${vault.organization.id}${vault.teamId ? `&teamId=${vault.teamId}` : ""}${vault.archive ? "&archive=true" : ""}` : "/api/playbooks"),
        fetchJson(vault.kind === "organization" ? `/api/plays?organizationId=${vault.organization.id}${vault.teamId ? `&teamId=${vault.teamId}` : ""}${vault.archive ? "&archive=true" : ""}` : "/api/plays"),
      ]);
      if (cancelled) return;

      if (playResponse.status === "fulfilled" && playResponse.value.ok) {
        setPlays((playResponse.value.plays ?? []) as ApiPlay[]);
      } else {
        setPlays([]);
        setError(responseError(playResponse, "Failed to load plays"));
      }

      if (playbookResponse.status === "fulfilled" && playbookResponse.value.ok) {
        const playbookData = playbookResponse.value;
        if (cancelled) return;
        const nextPlaybooks = (playbookData.playbooks ?? []) as ApiPlaybook[];
        setPlaybooks(nextPlaybooks);
        const target = initialPlaybookId
          ? nextPlaybooks.find((playbook) => playbook.id === initialPlaybookId) ?? nextPlaybooks[0]
          : nextPlaybooks[0];
        if (target) {
          loadPlaybook(target);
          if (initialPlaybookId) onInitialPlaybookLoaded?.();
        }
      } else {
        setPlaybooks([]);
        setActivePlaybookId(null);
      }
    };

    loadData()
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Network error");
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, initialPlaybookId, vault]);

  useEffect(() => {
    if (!activePlaybookId || !activePlaybookAccess?.canEdit) {
      setActivePlaybookLock(null);
      setActivePlaybookLockError(null);
      return;
    }

    let cancelled = false;
    let token: string | null = null;
    const renew = async () => {
      try {
        const lock = await acquireEditLock("playbook", activePlaybookId);
        if (cancelled) return;
        token = lock.token;
        setActivePlaybookLock(lock);
        setActivePlaybookLockError(null);
      } catch (err) {
        if (cancelled) return;
        setActivePlaybookLock(null);
        setActivePlaybookLockError(err instanceof Error ? err.message : "Edit lock unavailable");
      }
    };

    void renew();
    const interval = window.setInterval(() => {
      void renew();
    }, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      if (token) void releaseEditLock("playbook", activePlaybookId, token);
    };
  }, [activePlaybookId, activePlaybookAccess?.canEdit]);

  useEffect(() => {
    setPageCountInput(String(draft.pageCount));
  }, [draft.pageCount]);

  const duplicatePlayIds = useMemo(() => {
    const counts = new Map<number, number>();
    for (const slot of draft.slots) {
      if (slot.sourcePlayId) counts.set(slot.sourcePlayId, (counts.get(slot.sourcePlayId) ?? 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id));
  }, [draft.slots]);

  const slotsPerPage = playbookSlotsPerPage(draft.layout);
  const selectedSlot = draft.slots[selectedSlotIndex] ?? draft.slots[0];
  const selectedPageIndex = Math.min(
    Math.floor(selectedSlotIndex / slotsPerPage),
    Math.max(draft.pageCount - 1, 0),
  );
  const visibleSlots = draft.slots.slice(
    selectedPageIndex * slotsPerPage,
    (selectedPageIndex + 1) * slotsPerPage,
  );
  const selectedPlay = plays.find((play) => play.id === selectedPlayId) ?? null;
  const needsSharedPlaybookLock = activePlaybookId !== null && Boolean(activePlaybookAccess?.canEdit && !activePlaybookAccess.isOwner);
  const playbookReadOnly = activePlaybookId !== null && activePlaybookAccess
    ? !activePlaybookAccess.canEdit || Boolean(activePlaybookLockError) || (needsSharedPlaybookLock && !activePlaybookLock)
    : false;
  const activePlaybookMatchesVault = activePlaybookId === null || !activePlaybookAccess?.vault
    || (activePlaybookAccess.vault === "personal" && vault.kind === "personal")
    || (activePlaybookAccess.vault === "organization" && vault.kind === "organization"
      && activePlaybookAccess.organizationId === vault.organization.id
      && (vault.archive
        ? activePlaybookAccess.owningTeamId === null
        : activePlaybookAccess.owningTeamId !== null && (vault.teamId === null || vault.teamId === activePlaybookAccess.owningTeamId)));
  const activePlaybookIsInOtherVault = !activePlaybookMatchesVault;
  const canCreateInActiveVault = canCreatePlaybookInVault(vault);
  const builderReadOnly = playbookReadOnly || !canCreateInActiveVault;
  const canCopyPersonalPlaybookToActiveTeam = activePlaybookAccess?.vault === "personal" && vault.kind === "organization" && canCreateInActiveVault;
  const visiblePlays = useMemo(() => {
    const basePlays = showStarredOnly ? plays.filter((play) => play.isStarred) : plays;
    const query = playSearch.trim().toLowerCase();
    if (!query) return basePlays;
    return basePlays.filter((play) =>
      `${play.name} ${play.description ?? ""}`.toLowerCase().includes(query),
    );
  }, [playSearch, plays, showStarredOnly]);

  const loadPlaybook = (playbook: ApiPlaybook) => {
    setActivePlaybookId(playbook.id);
    setActivePlaybookAccess(playbook.access ?? null);
    setActivePlaybookLock(null);
    setActivePlaybookLockError(null);
    setName(playbook.name);
    setDraft(normalizePlaybookData(playbook.playbookData));
    setSelectedSlotIndex(0);
  };

  const applyPageCount = (nextPageCount: number) => {
    if (builderReadOnly) return;
    const resized = resizePlaybookSlots(draft, nextPageCount);
    setDraft(resized);
    setSelectedSlotIndex(Math.min(selectedSlotIndex, resized.slots.length - 1));
    setPageCountInput(String(resized.pageCount));
  };

  const applyLayout = (layout: PlaybookLayout) => {
    if (builderReadOnly) return;
    try {
      const resized = resizePlaybookLayout(draft, layout);
      setDraft(resized);
      setSelectedSlotIndex(Math.min(selectedSlotIndex, resized.slots.length - 1));
      setPageCountInput(String(resized.pageCount));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Layout is too small for this playbook");
    }
  };

  const updatePageCountInput = (value: string) => {
    if (!/^\d*$/.test(value)) return;
    setPageCountInput(value);
    if (value !== "") applyPageCount(Number(value));
  };

  const commitPageCount = (value: string) => {
    const trimmed = value.trim();
    const parsedPageCount = Number(trimmed);
    applyPageCount(trimmed === "" || !Number.isFinite(parsedPageCount) ? draft.pageCount : parsedPageCount);
  };

  const startNew = () => {
    setActivePlaybookId(null);
    setActivePlaybookAccess(null);
    setActivePlaybookLock(null);
    setActivePlaybookLockError(null);
    setName("Big Bowl");
    setDraft(createDefaultPlaybookData());
    setSelectedSlotIndex(0);
    setSelectedPlayId(null);
  };

  const assignPlayToSlot = async (play: ApiPlay, slotIndex: number) => {
    let playData = play.playData;
    if (!playData) {
      const response = await fetch(`/api/plays/${play.id}`, { credentials: "same-origin" });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setError(data.error ?? "Failed to load play");
        return false;
      }
      playData = data.play.playData;
    }

    setDraft((current) => ({
      ...current,
      slots: current.slots.map((slot) =>
        slot.index === slotIndex
          ? {
              ...slot,
              sourcePlayId: play.id,
              sourcePlayName: play.name,
              playData,
            }
          : slot,
      ),
    }));
    return true;
  };

  const assignSelectedPlay = async () => {
    if (!selectedPlay || builderReadOnly) return;
    if (await assignPlayToSlot(selectedPlay, selectedSlotIndex)) {
      setSelectedPlayId(null);
    }
  };

  const selectSlot = (slotIndex: number) => {
    const targetSlotIndex = selectedSlotIndex;
    setSelectedSlotIndex(slotIndex);
    if (selectedPlay && !builderReadOnly) {
      void assignPlayToSlot(selectedPlay, targetSlotIndex).then((assigned) => {
        if (assigned) setSelectedPlayId(null);
      });
    }
  };

  const selectPage = (pageIndex: number) => {
    const slotOffset = selectedSlotIndex % slotsPerPage;
    setSelectedSlotIndex(Math.min(pageIndex * slotsPerPage + slotOffset, draft.slots.length - 1));
  };

  const clearSelectedSlot = () => {
    if (builderReadOnly) return;
    setDraft((current) => ({
      ...current,
      slots: current.slots.map((slot) =>
        slot.index === selectedSlotIndex
          ? { index: slot.index, sourcePlayId: null, sourcePlayName: "", customLabel: slot.customLabel, playData: null }
          : slot,
      ),
    }));
  };

  const handleStarPlay = async (play: ApiPlay) => {
    if (play.access && !play.access.canStar) return;
    const nextStarred = !play.isStarred;
    setPlays((current) =>
      current.map((existing) =>
        existing.id === play.id ? { ...existing, isStarred: nextStarred } : existing,
      ),
    );

    try {
      const response = await fetch(`/api/plays/${play.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ isStarred: nextStarred }),
      });
      if (!response.ok) {
        setPlays((current) =>
          current.map((existing) =>
            existing.id === play.id ? { ...existing, isStarred: play.isStarred } : existing,
          ),
        );
        return;
      }

      const data = await response.json();
      const persistedStarred =
        typeof data?.play?.isStarred === "boolean" ? data.play.isStarred : undefined;

      if (persistedStarred !== undefined) {
        setPlays((current) =>
          current.map((existing) =>
            existing.id === play.id
              ? { ...existing, ...data.play, isStarred: persistedStarred }
              : existing,
          ),
        );
        return;
      }

      const listResponse = await fetch("/api/plays", { credentials: "same-origin" });
      if (!listResponse.ok) {
        setPlays((current) =>
          current.map((existing) =>
            existing.id === play.id ? { ...existing, isStarred: nextStarred } : existing,
          ),
        );
        return;
      }

      const listData = await listResponse.json();
      const refreshed = (listData?.plays ?? []).find(
        (candidate: { id: number; isStarred?: boolean }) => candidate.id === play.id,
      );
      if (refreshed) {
        setPlays((current) =>
          current.map((existing) =>
            existing.id === play.id
              ? {
                  ...existing,
                  ...refreshed,
                  isStarred:
                    typeof refreshed.isStarred === "boolean" ? refreshed.isStarred : nextStarred,
                }
              : existing,
          ),
        );
        return;
      }

      setPlays((current) =>
        current.map((existing) =>
          existing.id === play.id ? { ...existing, isStarred: nextStarred } : existing,
        ),
      );
    } catch {
      setPlays((current) =>
        current.map((existing) =>
          existing.id === play.id ? { ...existing, isStarred: play.isStarred } : existing,
        ),
      );
    }
  };

  const savePlaybook = async () => {
    if (builderReadOnly) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Playbook name is required");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (activePlaybookIsInOtherVault && !canCopyPersonalPlaybookToActiveTeam) {
        setError("This organization playbook can only be updated in its owning team or All accessible.");
        return;
      }
      const updating = Boolean(activePlaybookId && !canCopyPersonalPlaybookToActiveTeam);
      const creatingInOrganization = vault.kind === "organization" && !updating;
      if (creatingInOrganization && !canCreatePlaybookInVault(vault)) { setError("Choose a team where you can manage playbooks before saving organization content."); return; }
      const body = JSON.stringify(creatingInOrganization ? {
        organizationId: vault.organization.id, owningTeamId: vault.teamId, name: trimmedName, playbookData: normalizePlaybookData(draft),
      } : { name: trimmedName, playbookData: normalizePlaybookData(draft), lockToken: activePlaybookLock?.token });
      const response = await fetch(updating ? `/api/playbooks/${activePlaybookId}` : "/api/playbooks", {
        method: updating ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body,
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setError(data.error ?? "Save failed");
        if (response.status === 423) setActivePlaybookLockError(data.error ?? "Edit lock unavailable");
        return;
      }
      const saved = (data.playbook ?? (data.id ? { id: data.id, stableId: String(data.id), name: trimmedName, schemaVersion: 1, playbookData: normalizePlaybookData(draft), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), access: { vault: "organization", canView: true, canEdit: true, canDelete: false, canShare: false, canDuplicate: false, canExport: false, canLeave: false, canStar: false, isOwner: false, level: "owner", shareId: null, permission: null, owner: { id: 0, email: "organization", firstName: "Organization" } } } : null)) as ApiPlaybook | null;
      if (!saved) { setError("Save failed"); return; }
      setActivePlaybookId(saved.id);
      setActivePlaybookAccess(saved.access ?? null);
      setName(saved.name);
      setDraft(normalizePlaybookData(saved.playbookData));
      setPlaybooks((current) => {
        const withoutSaved = current.filter((playbook) => playbook.id !== saved.id);
        return [saved, ...withoutSaved];
      });
    } catch {
      setError("Network error");
    } finally {
      setSaving(false);
    }
  };

  const duplicateActive = async () => {
    if (!activePlaybookId) return;
    const response = await fetch(`/api/playbooks/${activePlaybookId}/duplicate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ name: `${name} Copy` }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      setError(data.error ?? "Duplicate failed");
      return;
    }
    const copy = data.playbook as ApiPlaybook;
    setPlaybooks((current) => [copy, ...current]);
    loadPlaybook(copy);
  };

  const deleteActive = async () => {
    if (!activePlaybookId) return;
    const response = await fetch(`/api/playbooks/${activePlaybookId}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (!response.ok) {
      setError("Delete failed");
      return;
    }
    setPlaybooks((current) => current.filter((playbook) => playbook.id !== activePlaybookId));
    startNew();
  };

  const leaveActive = async () => {
    if (!activePlaybookId) return;
    const response = await fetch(`/api/playbooks/${activePlaybookId}/leave`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (!response.ok) {
      setError("Leave share failed");
      return;
    }
    setPlaybooks((current) => current.filter((playbook) => playbook.id !== activePlaybookId));
    startNew();
  };

  const forceUnlockActive = async () => {
    if (!activePlaybookId || !activePlaybookAccess?.canDelete) return;
    try {
      await forceReleaseEditLock("playbook", activePlaybookId);
      setActivePlaybookLockError(null);
      setActivePlaybookLock(null);
      setActivePlaybookLock(await acquireEditLock("playbook", activePlaybookId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Force unlock failed");
    }
  };

  const reloadPlays = async () => {
    const response = await fetch("/api/plays", { credentials: "same-origin" });
    const data = await response.json();
    if (response.ok && data.ok) {
      setPlays((data.plays ?? []) as ApiPlay[]);
    }
  };

  const exportActive = async (snapshotMode: SnapshotExportChoice) => {
    if (!activePlaybookId) return;
    setExporting(true);
    setError(null);
    try {
      const response = await fetch(`/api/playbooks/${activePlaybookId}/export?snapshotMode=${snapshotMode}`, {
        credentials: "same-origin",
      });
      const envelope = await response.json();
      if (!response.ok) {
        setError(envelope.error ?? "Export failed");
        return;
      }
      downloadJsonFile(envelope, name || "playbook", "ffplaybook.json");
      setExportChoiceOpen(false);
      setExportChoice(null);
    } catch {
      setError("Export failed");
    } finally {
      setExporting(false);
    }
  };

  const submitPlaybookImport = async (
    envelope: unknown,
    resolutions: Record<string, ImportResolution>,
  ) => {
    const response = await fetch("/api/playbooks/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ envelope, resolutions }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data.error ?? "Import failed");
    }
    const imported = data.playbook as ApiPlaybook;
    setPlaybooks((current) => [imported, ...current.filter((playbook) => playbook.id !== imported.id)]);
    loadPlaybook(imported);
    await reloadPlays();
    setError(null);
  };

  const handleImportPlaybookFile = async (file: File) => {
    try {
      const envelope = await readJsonFile(file);
      const response = await fetch("/api/playbooks/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ envelope }),
      });
      const preview = (await response.json()) as ImportPreview;
      if (!response.ok || !preview.ok) {
        setError(preview.error ?? "Import preview failed");
        return;
      }
      const conflicts = preview.conflicts ?? [];
      if (conflicts.length === 0) {
        await submitPlaybookImport(envelope, {});
        return;
      }
      setImportDraft({
        envelope,
        conflicts,
        resolutions: {},
        submitting: false,
        error: null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    }
  };

  const confirmPlaybookImport = async () => {
    if (!importDraft) return;
    setImportDraft((current) => current ? { ...current, submitting: true, error: null } : current);
    try {
      await submitPlaybookImport(importDraft.envelope, importDraft.resolutions);
      setImportDraft(null);
    } catch (err) {
      setImportDraft((current) =>
        current
          ? {
              ...current,
              submitting: false,
              error: err instanceof Error ? err.message : "Import failed",
            }
          : current,
      );
    }
  };

  if (!user) {
    return (
      <main className="playbooks-screen" aria-label="Playbooks screen">
        <section className="plays-screen__hero">
          <div>
            <p className="eyebrow">Wrist coach</p>
            <h2>Playbooks</h2>
            <p>Sign up or log in from the sidebar to build printable wrist-coach pages.</p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="playbooks-screen" aria-label="Playbooks screen">
      <section className="plays-screen__hero no-print">
        <div>
          <p className="eyebrow">Wrist coach</p>
          <h2>Playbooks</h2>
          <p>Build printable play sheets for wrist coaches.</p>
        </div>
        <div className="plays-screen__hero-actions">
          <button className="button button-secondary" onClick={startNew} disabled={!canCreateInActiveVault}>New</button>
          <button className="button button-secondary" onClick={duplicateActive} disabled={!activePlaybookId || !(activePlaybookAccess?.canDuplicate ?? true)}>Duplicate</button>
          <button
            className="button button-secondary"
            onClick={() => {
              const playbook = playbooks.find((item) => item.id === activePlaybookId);
              if (playbook) setSharingPlaybook(playbook);
            }}
            disabled={!activePlaybookId || !(activePlaybookAccess?.canShare ?? true)}
          >
            Share
          </button>
          <input
            ref={importInputRef}
            className="file-input-hidden"
            type="file"
            accept=".ffplaybook.json,application/json"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void handleImportPlaybookFile(file);
              event.currentTarget.value = "";
            }}
            aria-label="Choose playbook import file"
          />
          <button className="button button-secondary" onClick={() => importInputRef.current?.click()} disabled={vault.kind === "organization"}>
            {vault.kind === "organization" ? "Import unavailable in organization vault" : "Import playbook"}
          </button>
          <button
            className="button button-secondary"
            onClick={() => {
              setExportChoice(null);
              setExportChoiceOpen(true);
            }}
            disabled={!activePlaybookId || !(activePlaybookAccess?.canExport ?? true)}
          >
            Export
          </button>
          <button
            className="button button-quiet danger"
            onClick={deleteActive}
            disabled={!activePlaybookId || !(activePlaybookAccess?.canDelete ?? true)}
          >
            Delete
          </button>
          {activePlaybookAccess?.canLeave && (
            <button className="button button-quiet danger" onClick={leaveActive} disabled={!activePlaybookId}>
              Leave share
            </button>
          )}
          <button className="button button-primary" onClick={() => window.print()} disabled={activePlaybookAccess?.vault === "organization" && !activePlaybookAccess.canPrint}>Print</button>
        </div>
      </section>

      {loading && <p className="empty-state no-print">Loading…</p>}
      {error && <p className="auth-error no-print" role="alert">{error}</p>}
      {activePlaybookAccess && (
        <p className="save-blocked-hint no-print">
          {accessLabel(activePlaybookAccess)}
          {!activePlaybookAccess.isOwner && activePlaybookAccess.vault !== "organization" && activePlaybookAccess.owner ? ` from ${activePlaybookAccess.owner.firstName}` : ""}
        </p>
      )}
      {playbookReadOnly && (
        <p className="save-blocked-hint no-print" role="alert">
          {activePlaybookLockError ?? (activePlaybookAccess?.vault === "organization" ? "This organization playbook is read-only." : "This shared playbook is read-only. Duplicate it to make your own copy.")}
          {activePlaybookAccess?.canDelete && activePlaybookLockError && (
            <button type="button" className="button button-secondary" onClick={forceUnlockActive}>
              Force unlock
            </button>
          )}
        </p>
      )}

      <div className="playbooks-layout">
        <aside className="playbook-list no-print" aria-label="Saved playbooks">
          <h3>Saved playbooks</h3>
          {playbooks.length === 0 ? (
            <p className="empty-state">No playbooks yet.</p>
          ) : (
            <div className="playbook-list__items">
              {playbooks.map((playbook) => (
                <button
                  key={playbook.id}
                  type="button"
                  className={`playbook-list__item ${activePlaybookId === playbook.id ? "playbook-list__item--active" : ""}`}
                  onClick={() => loadPlaybook(playbook)}
                >
                  <span>
                    {playbook.name} <SharedBadge access={playbook.access} />
                  </span>
                  <small>
                    {playbook.playbookData.pageCount} pg -{" "}
                    {normalizePlaybookData(playbook.playbookData).layout.rows} x{" "}
                    {normalizePlaybookData(playbook.playbookData).layout.columns}
                  </small>
                </button>
              ))}
            </div>
          )}
        </aside>

        <section className="playbook-builder no-print" aria-label="Playbook builder">
          <div className="playbook-setup">
            <div className="playbook-setup__summary">
              <div>
                <h3>Playbook setup</h3>
                <p>
                  {name || "Untitled"} - {draft.pageCount} {draft.pageCount === 1 ? "page" : "pages"} -{" "}
                  {draft.layout.rows} x {draft.layout.columns} - {draft.dimensions.widthCm} x {draft.dimensions.heightCm} cm
                </p>
              </div>
              <button
                type="button"
                className="button button-secondary"
                aria-expanded={isSetupOpen}
                aria-controls="playbook-setup-fields"
                onClick={() => setIsSetupOpen((current) => !current)}
              >
                {isSetupOpen ? "Hide setup" : "Show setup"}
              </button>
            </div>

            {isSetupOpen && (
              <div id="playbook-setup-fields">
                <div className="playbook-controls">
                  <label>
                    Playbook name
                  <input value={name} onChange={(event) => setName(event.target.value)} maxLength={255} disabled={builderReadOnly} />
                  </label>
                  <label>
                    Pages
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      min="1"
                      max={PLAYBOOK_MAX_PAGES}
                      value={pageCountInput}
                      disabled={builderReadOnly}
                      onChange={(event) => {
                        updatePageCountInput(event.target.value);
                      }}
                      onBlur={(event) => commitPageCount(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          commitPageCount(event.currentTarget.value);
                          event.currentTarget.blur();
                        }
                      }}
                    />
                  </label>
                  <label>
                    Rows
                    <input
                      type="number"
                      min={PLAYBOOK_MIN_ROWS}
                      max={Math.min(PLAYBOOK_MAX_ROWS, Math.floor(PLAYBOOK_MAX_SLOTS_PER_PAGE / draft.layout.columns))}
                      step="1"
                      value={draft.layout.rows}
                      disabled={builderReadOnly}
                      onChange={(event) => applyLayout({ ...draft.layout, rows: Number(event.target.value) })}
                    />
                  </label>
                  <label>
                    Columns
                    <input
                      type="number"
                      min={PLAYBOOK_MIN_COLUMNS}
                      max={Math.min(PLAYBOOK_MAX_COLUMNS, Math.floor(PLAYBOOK_MAX_SLOTS_PER_PAGE / draft.layout.rows))}
                      step="1"
                      value={draft.layout.columns}
                      disabled={builderReadOnly}
                      onChange={(event) => applyLayout({ ...draft.layout, columns: Number(event.target.value) })}
                    />
                  </label>
                  <label>
                    Width cm
                    <input
                      type="number"
                      min="1"
                      max="30"
                      step="0.1"
                      value={draft.dimensions.widthCm}
                      disabled={builderReadOnly}
                      onChange={(event) =>
                        setDraft((current) => normalizePlaybookData({
                          ...current,
                          dimensions: { ...current.dimensions, widthCm: Number(event.target.value) },
                        }))
                      }
                    />
                  </label>
                  <label>
                    Height cm
                    <input
                      type="number"
                      min="1"
                      max="30"
                      step="0.1"
                      value={draft.dimensions.heightCm}
                      disabled={builderReadOnly}
                      onChange={(event) =>
                        setDraft((current) => normalizePlaybookData({
                          ...current,
                          dimensions: { ...current.dimensions, heightCm: Number(event.target.value) },
                        }))
                      }
                    />
                  </label>
                </div>

                <div className="code-starts" aria-label="Call-code starts">
                  {PLAYBOOK_CODE_COLORS.map((color) => (
                    <label key={color}>
                      {color}
                      <input
                        type="number"
                        min="1"
                        max="99"
                        value={draft.codeStarts[color]}
                        disabled={builderReadOnly}
                        onChange={(event) => updateCodeStart(color, Number(event.target.value), setDraft)}
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => setDraft((current) => ({ ...current, codeStarts: generateRandomStarts() }))}
                    disabled={builderReadOnly}
                  >
                    Regenerate codes
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="slot-editor">
            <div>
              <div className="slot-editor__heading">
                <div className="slot-editor__title">
                  <h3>Slots</h3>
                  <button type="button" className="info-tip" aria-label="How slot assignment works">
                    i
                    <span className="info-tip__bubble" role="tooltip">
                      Select a slot first, then choose a play. Click Add play or another slot to save that play to the selected slot.
                    </span>
                  </button>
                </div>
                <div className="page-picker" aria-label="Playbook pages">
                  {Array.from({ length: draft.pageCount }, (_, pageIndex) => (
                    <button
                      key={pageIndex}
                      type="button"
                      className={`page-picker__button ${selectedPageIndex === pageIndex ? "page-picker__button--selected" : ""}`}
                      onClick={() => selectPage(pageIndex)}
                      aria-pressed={selectedPageIndex === pageIndex}
                    >
                      Page {pageIndex + 1}
                    </button>
                  ))}
                </div>
              </div>
              <div
                className="slot-picker"
                role="list"
                aria-label="Playbook slots"
                style={playbookGridStyle(draft.layout)}
              >
                {visibleSlots.map((slot) => {
                  const pageSlotNumber = (slot.index % slotsPerPage) + 1;
                  return (
                    <button
                      key={slot.index}
                      type="button"
                      className={`slot-picker__slot ${selectedSlotIndex === slot.index ? "slot-picker__slot--selected" : ""} ${slot.sourcePlayId && duplicatePlayIds.has(slot.sourcePlayId) ? "slot-picker__slot--duplicate" : ""}`}
                      onClick={() => selectSlot(slot.index)}
                      aria-label={
                        selectedPlay
                          ? `Save ${selectedPlay.name || `Play ${selectedPlay.id}`} to selected slot and select page ${selectedPageIndex + 1} slot ${pageSlotNumber}`
                          : `Select page ${selectedPageIndex + 1} slot ${pageSlotNumber}`
                      }
                    >
                      {pageSlotNumber}
                      {slot.sourcePlayId && <span>{slot.sourcePlayName}</span>}
                    </button>
                  );
                })}
              </div>
              {selectedSlot?.sourcePlayId && duplicatePlayIds.has(selectedSlot.sourcePlayId) && (
                <p className="duplicate-warning" role="status">This play is used more than once.</p>
              )}
              <label className="custom-label-field">
                Custom slot label
                <input
                  value={selectedSlot?.customLabel ?? ""}
                  maxLength={80}
                  disabled={builderReadOnly}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDraft((current) => ({
                      ...current,
                      slots: current.slots.map((slot) =>
                        slot.index === selectedSlotIndex ? { ...slot, customLabel: value } : slot,
                      ),
                    }));
                  }}
                />
              </label>
              <button type="button" className="button button-quiet" onClick={clearSelectedSlot} disabled={builderReadOnly}>
                Clear selected slot
              </button>
            </div>
          </div>

          <div className="playbook-save-row">
            <button className="button button-secondary" onClick={assignSelectedPlay} disabled={!selectedPlay || builderReadOnly}>
              Add play
            </button>
            <button className="button button-primary" onClick={savePlaybook} disabled={saving || !canCreateInActiveVault || playbookReadOnly || (activePlaybookIsInOtherVault && !canCopyPersonalPlaybookToActiveTeam)}>
              {saving ? "Saving…" : canCopyPersonalPlaybookToActiveTeam ? "Save copy to active team" : "Save playbook"}
            </button>
          </div>
        </section>

        <PlaybookPrintPreview
          name={name}
          data={draft}
          duplicatePlayIds={duplicatePlayIds}
          onEnlargePage={setEnlargedPageIndex}
        />
      </div>

      {enlargedPageIndex !== null && (
        <PlaybookEnlargedPreview
          name={name}
          data={draft}
          duplicatePlayIds={duplicatePlayIds}
          initialPageIndex={enlargedPageIndex}
          onClose={() => setEnlargedPageIndex(null)}
        />
      )}

      <section className="playbook-play-library no-print" aria-label="Available saved plays">
        <div className="playbook-play-library__header">
          <div>
            <h3>Available plays</h3>
            <p>Select a play, then click Add play or click a slot number.</p>
          </div>
          <div className="playbook-play-library__tools">
            <label className="playbook-search">
              Search plays
              <input
                value={playSearch}
                onChange={(event) => setPlaySearch(event.target.value)}
                placeholder="Name or description"
              />
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                className="toggle__input"
                checked={showStarredOnly}
                onChange={(event) => setShowStarredOnly(event.target.checked)}
                aria-label="Show starred only"
              />
              <span className="toggle__switch" aria-hidden />
              <span className="toggle__label">Show starred only</span>
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                className="toggle__input"
                checked={showPlayDetails}
                onChange={(event) => setShowPlayDetails(event.target.checked)}
                aria-label="Show play details in playbook library"
              />
              <span className="toggle__switch" aria-hidden />
              <span className="toggle__label">Show details</span>
            </label>
          </div>
        </div>
        {plays.length === 0 ? (
          <p className="empty-state">No saved plays yet. Open Plays to review saved plays, or save a play from the designer.</p>
        ) : showStarredOnly && visiblePlays.length === 0 ? (
          <p className="empty-state">No starred plays yet. Star plays from this screen so they appear here.</p>
        ) : visiblePlays.length === 0 ? (
          <p className="empty-state">No plays match that search.</p>
        ) : (
          <ul className="plays-grid playbook-play-grid" role="list">
            {visiblePlays.map((play) => (
              <PlaybookPlayCard
                key={play.id}
                play={play}
                selected={selectedPlayId === play.id}
                showDetails={showPlayDetails}
                duplicate={duplicatePlayIds.has(play.id)}
                onStar={() => handleStarPlay(play)}
                onSelect={() => setSelectedPlayId(play.id)}
              />
            ))}
          </ul>
        )}
      </section>

      {exportChoiceOpen && (
        <PlaybookExportDialog
          selected={exportChoice}
          exporting={exporting}
          onSelect={setExportChoice}
          onCancel={() => {
            setExportChoiceOpen(false);
            setExportChoice(null);
          }}
          onConfirm={() => {
            if (exportChoice) void exportActive(exportChoice);
          }}
        />
      )}

      {importDraft && (
        <ImportChoicesDialog
          title="Import playbook"
          conflicts={importDraft.conflicts}
          resolutions={importDraft.resolutions}
          submitting={importDraft.submitting}
          error={importDraft.error}
          onChoose={(key, resolution) =>
            setImportDraft((current) =>
              current
                ? { ...current, resolutions: { ...current.resolutions, [key]: resolution } }
                : current,
            )
          }
          onCancel={() => setImportDraft(null)}
          onConfirm={confirmPlaybookImport}
        />
      )}

      {sharingPlaybook && (
        <ShareDialog
          resourceType="playbook"
          resourceId={sharingPlaybook.id}
          resourceName={sharingPlaybook.name}
          onClose={() => setSharingPlaybook(null)}
        />
      )}
    </main>
  );
}

function PlaybookExportDialog({
  selected,
  exporting,
  onSelect,
  onCancel,
  onConfirm,
}: {
  selected: SnapshotExportChoice | null;
  exporting: boolean;
  onSelect: (choice: SnapshotExportChoice) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="dialog-backdrop no-print" role="presentation">
      <div className="dialog dialog--narrow" role="dialog" aria-label="Export playbook">
        <h2>Export playbook</h2>
        <div className="export-choice-group" role="radiogroup" aria-label="Playbook export mode">
          <button
            type="button"
            className="button button-secondary"
            aria-pressed={selected === "stored"}
            onClick={() => onSelect("stored")}
          >
            Preserve snapshots
          </button>
          <button
            type="button"
            className="button button-secondary"
            aria-pressed={selected === "refresh"}
            onClick={() => onSelect("refresh")}
          >
            Refresh sources
          </button>
        </div>
        <div className="auth-form-actions">
          <button className="button button-primary" onClick={onConfirm} disabled={!selected || exporting}>
            {exporting ? "Exporting..." : "Export"}
          </button>
          <button className="button button-secondary" onClick={onCancel} disabled={exporting}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

function updateCodeStart(
  color: PlaybookCodeColor,
  value: number,
  setDraft: Dispatch<SetStateAction<PlaybookData>>,
) {
  setDraft((current) =>
    normalizePlaybookData({
      ...current,
      codeStarts: { ...current.codeStarts, [color]: value },
    }),
  );
}

function PlaybookPlayCard({
  play,
  selected,
  showDetails,
  duplicate,
  onStar,
  onSelect,
}: {
  play: ApiPlay;
  selected: boolean;
  showDetails: boolean;
  duplicate: boolean;
  onStar: () => void;
  onSelect: () => void;
}) {
  const preview = useMemo(() => buildPreviewFromPlayData(play.playData), [play.playData]);
  const starLabel = play.isStarred
    ? `Unstar play ${play.name || `Play #${play.id}`}`
    : `Star play ${play.name || `Play #${play.id}`}`;

  return (
    <li className={`play-card ${selected ? "play-card--active" : ""} ${duplicate ? "playbook-play-card--duplicate" : ""}`}>
      <button
        type="button"
        className={`play-card__star-button ${play.isStarred ? "play-card__star-button--active" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          onStar();
        }}
        aria-label={starLabel}
        title={starLabel}
      >
        {play.isStarred ? "★" : "☆"}
      </button>
      <button
        type="button"
        className="play-card__body"
        onClick={onSelect}
        aria-pressed={selected}
        aria-label={`Select play ${play.name || `Play #${play.id}`}`}
      >
        <div className="play-card__preview">
          <PlayPreview preview={preview} />
        </div>
        {showDetails && (
          <div className="play-card__details">
            <span className="play-card__name">{play.name || `Play #${play.id}`}</span>
            {play.description && <span className="play-card__description">{play.description}</span>}
            <span className="play-card__date">Updated {formatPlaybookDate(play.updatedAt)}</span>
          </div>
        )}
        {duplicate && <span className="playbook-play-card__warning">Already used in this playbook</span>}
      </button>
    </li>
  );
}

function buildPreviewFromPlayData(playData: SavedPlayData): PlayPreviewData {
  const loaded = loadPlayIntoEditor(playData);
  if (!loaded) return { players: {}, routes: {} };
  return {
    context: loaded.editor.context,
    players: loaded.editor.players,
    routes: loaded.editor.routes,
    setup: loaded.editor.setup,
  };
}

function formatPlaybookDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(value));
}

function playbookGridStyle(layout: PlaybookLayout): CSSProperties {
  return {
    "--playbook-columns": layout.columns,
    "--playbook-rows": layout.rows,
  } as CSSProperties;
}

function PlaybookPrintPreview({
  name,
  data,
  duplicatePlayIds,
  onEnlargePage,
}: {
  name: string;
  data: PlaybookData;
  duplicatePlayIds: Set<number>;
  onEnlargePage?: (pageIndex: number) => void;
}) {
  const slotsPerPage = playbookSlotsPerPage(data.layout);
  const pages = Array.from({ length: data.pageCount }, (_, pageIndex) =>
    data.slots.slice(pageIndex * slotsPerPage, (pageIndex + 1) * slotsPerPage),
  );

  return (
    <section className="playbook-preview" aria-label="Printable playbook preview">
      {pages.map((slots, pageIndex) => (
        <button
          key={pageIndex}
          type="button"
          className="wrist-page-button"
          onClick={() => onEnlargePage?.(pageIndex)}
          aria-label={`Enlarge ${name.trim() || "Playbook"} page ${pageIndex + 1}`}
        >
          <WristPage
            name={name}
            data={data}
            slots={slots}
            pageIndex={pageIndex}
            duplicatePlayIds={duplicatePlayIds}
          />
        </button>
      ))}
    </section>
  );
}

function PlaybookEnlargedPreview({
  name,
  data,
  duplicatePlayIds,
  initialPageIndex,
  onClose,
}: {
  name: string;
  data: PlaybookData;
  duplicatePlayIds: Set<number>;
  initialPageIndex: number;
  onClose: () => void;
}) {
  const initialPageRef = useRef<HTMLDivElement | null>(null);
  const slotsPerPage = playbookSlotsPerPage(data.layout);
  const pages = Array.from({ length: data.pageCount }, (_, pageIndex) =>
    data.slots.slice(pageIndex * slotsPerPage, (pageIndex + 1) * slotsPerPage),
  );

  useEffect(() => {
    initialPageRef.current?.scrollIntoView({ block: "center" });
  }, [initialPageIndex]);

  return (
    <div className="playbook-lightbox no-print" role="dialog" aria-modal="true" aria-label="Enlarged playbook preview">
      <div className="playbook-lightbox__panel">
        <div className="playbook-lightbox__header">
          <div>
            <p className="eyebrow">Preview</p>
            <h3>{name.trim() || "Playbook"}</h3>
          </div>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="playbook-lightbox__scroller">
          {pages.map((slots, pageIndex) => (
            <div
              key={pageIndex}
              ref={pageIndex === initialPageIndex ? initialPageRef : null}
              className="playbook-lightbox__page"
            >
              <WristPage
                name={name}
                data={data}
                slots={slots}
                pageIndex={pageIndex}
                duplicatePlayIds={duplicatePlayIds}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function WristPage({
  name,
  data,
  slots,
  pageIndex,
  duplicatePlayIds,
}: {
  name: string;
  data: PlaybookData;
  slots: PlaybookSlot[];
  pageIndex: number;
  duplicatePlayIds: Set<number>;
}) {
  return (
    <div
      className="wrist-page"
      style={{
        width: `${data.dimensions.widthCm}cm`,
        height: `${data.dimensions.heightCm}cm`,
        aspectRatio: `${data.dimensions.widthCm} / ${data.dimensions.heightCm}`,
      }}
    >
      <div className="wrist-page__title">{name.trim() || "Playbook"} pg{pageIndex + 1}</div>
      <div className="wrist-page__grid" style={playbookGridStyle(data.layout)}>
        {slots.map((slot) => (
          <WristSlot key={slot.index} slot={slot} data={data} duplicate={!!slot.sourcePlayId && duplicatePlayIds.has(slot.sourcePlayId)} />
        ))}
      </div>
    </div>
  );
}

function WristSlot({ slot, data, duplicate }: { slot: PlaybookSlot; data: PlaybookData; duplicate: boolean }) {
  return (
    <div className={`wrist-slot ${duplicate ? "wrist-slot--duplicate" : ""}`}>
      <div className="wrist-slot__codes">
        {PLAYBOOK_CODE_COLORS.map((color) => (
          <span key={color} className={`wrist-code wrist-code--${color.toLowerCase()}`}>
            {callCodeForSlot(data.codeStarts[color], slot.index)}
          </span>
        ))}
      </div>
      {slot.customLabel && <div className="wrist-slot__custom-label">{slot.customLabel}</div>}
      {slot.playData ? (
        <div className="wrist-slot__preview">
          <PlayPreview preview={slot.playData.play} />
        </div>
      ) : (
        <div className="wrist-slot__empty">Empty</div>
      )}
    </div>
  );
}
