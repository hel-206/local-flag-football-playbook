import { useEffect, useMemo, useState } from "react";
import type { User } from "./Auth";
import { createInitialPlayers, DEFAULT_PLAY_CONTEXT } from "./editor";
import { PlayPreview, type PlayPreviewData } from "./PlayCard";
import type { PlayerId } from "./types";
import {
  DEFAULT_PLAYER_CONFIG,
  DEFAULT_PLAYER_CONFIG_EXTRAS,
  PLAYER_CONFIG_STANDARD_COLORS,
  type FullPlayerConfig,
  type PlayerConfig,
  type PlayerConfigExtras,
  type PlayerPositionConfig,
  applyPlayerConfig,
  deriveFillFromColor,
  savePlayerConfig,
  validatePlayerConfig,
  validatePlayerConfigExtras,
} from "./playerConfig";

const CONFIGURABLE_PLAYER_IDS = ["X", "Y", "C", "Z", "Q"] as const;

type ConfigApplyScope = "new-only" | "all-plays";

interface ConfigurationScreenProps {
  user: User | null;
  initialConfig: FullPlayerConfig;
  onConfigChange: (config: FullPlayerConfig) => void;
}

export function ConfigurationScreen({
  user,
  initialConfig,
  onConfigChange,
}: ConfigurationScreenProps) {
  const sourceUrl = import.meta.env.VITE_SOURCE_URL?.trim();
  const [draft, setDraft] = useState<PlayerConfig>(initialConfig.players);
  const [extras, setExtras] = useState<PlayerConfigExtras>(initialConfig.extras);
  const [selectedPlayerId, setSelectedPlayerId] = useState<PlayerId>("X");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [showScopeDialog, setShowScopeDialog] = useState(false);
  const [scope, setScope] = useState<ConfigApplyScope>("new-only");

  useEffect(() => {
    setDraft(initialConfig.players);
    setExtras(initialConfig.extras);
  }, [initialConfig]);

  const preview = useMemo<PlayPreviewData>(() => {
    const editor = applyPlayerConfig(
      {
        context: DEFAULT_PLAY_CONTEXT,
        players: createInitialPlayers(DEFAULT_PLAY_CONTEXT),
        routes: {},
        draft: null,
        setup: {
          snapRecipient: "Q",
          immediatePitchTarget: null,
          alternateQbs: [],
          motions: {},
          twoPlusQbStrategy: "single-blitzer",
        },
      },
      draft,
    );
    return {
      context: DEFAULT_PLAY_CONTEXT,
      players: editor.players,
      routes: editor.routes,
      setup: editor.setup,
      audibleColor: extras.audibleColor,
    };
  }, [draft, extras]);

  const duplicateLabels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of CONFIGURABLE_PLAYER_IDS) {
      const label = draft[id].label.trim().toLowerCase();
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const duplicates = new Set<string>();
    for (const [label, count] of counts) {
      if (count > 1 && label !== "") duplicates.add(label);
    }
    return duplicates;
  }, [draft]);

  const blankLabels = useMemo(() => {
    return CONFIGURABLE_PLAYER_IDS.filter((id) => draft[id].label.trim() === "");
  }, [draft]);

  if (!user) {
    return (
      <main className="configuration-screen" aria-label="Configuration screen">
        <section className="plays-screen__hero">
          <div>
            <p className="eyebrow">Club settings</p>
            <h2>Configuration</h2>
            <p>Sign up or log in from the sidebar to customize player labels and colors.</p>
          </div>
        </section>
      </main>
    );
  }

  const updatePosition = (
    id: (typeof CONFIGURABLE_PLAYER_IDS)[number],
    patch: Partial<PlayerPositionConfig>,
  ) => {
    setDraft((current) => ({
      ...current,
      [id]: { ...current[id], ...patch },
    }));
  };

  const handleColorSelect = (
    id: (typeof CONFIGURABLE_PLAYER_IDS)[number],
    color: string,
  ) => {
    updatePosition(id, { color, fill: deriveFillFromColor(color) });
  };

  const handleSave = async () => {
    if (!validatePlayerConfig(draft) || !validatePlayerConfigExtras(extras)) return;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    const result = await savePlayerConfig(draft, extras, scope === "all-plays");
    setSaving(false);
    if (result) {
      onConfigChange(result);
      setSaved(true);
      setShowScopeDialog(false);
    } else {
      setSaveError("Failed to save configuration.");
    }
  };

  const openSaveDialog = () => {
    if (!validatePlayerConfig(draft) || !validatePlayerConfigExtras(extras)) return;
    setScope("new-only");
    setShowScopeDialog(true);
  };

  const resetToDefaults = () => {
    setDraft({ ...DEFAULT_PLAYER_CONFIG });
    setExtras({ ...DEFAULT_PLAYER_CONFIG_EXTRAS });
  };

  return (
    <main className="configuration-screen" aria-label="Configuration screen">
      <section className="plays-screen__hero">
        <div>
          <p className="eyebrow">Club settings</p>
          <h2>Configuration</h2>
          <p>Customize how your organization labels players and the colors used on the field.</p>
        </div>
      </section>

      <section className="configuration-panel">
        {saveError && (
          <p className="auth-error" role="alert">{saveError}</p>
        )}
        {saved && (
          <p className="configuration-success" role="status">Configuration saved.</p>
        )}

        <div className="configuration-preview">
          <div className="configuration-preview__field">
            <PlayPreview preview={preview} />
          </div>
        </div>

        <div className="configuration-position-tabs" role="tablist" aria-label="Select a position to configure">
          {CONFIGURABLE_PLAYER_IDS.map((id) => {
            const position = draft[id];
            const isSelected = selectedPlayerId === id;
            const isBlank = position.label.trim() === "";
            const isDuplicate = duplicateLabels.has(
              position.label.trim().toLowerCase(),
            );
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-label={`Configure ${id}`}
                aria-selected={isSelected}
                aria-controls="configuration-editor"
                className={`configuration-position-tab ${isSelected ? "configuration-position-tab--active" : ""} ${isBlank || isDuplicate ? "configuration-position-tab--warning" : ""}`}
                onClick={() => setSelectedPlayerId(id)}
                title={`Configure ${id}`}
              >
                <span
                  className="configuration-position-tab__dot"
                  style={{ background: position.color }}
                  aria-hidden="true"
                />
                <span className="configuration-position-tab__id">{id}</span>
              </button>
            );
          })}
        </div>

        <div
          id="configuration-editor"
          role="tabpanel"
          className="configuration-position-editor"
        >
          {(() => {
            const id = selectedPlayerId;
            const position = draft[id];
            const label = position.label;
            const isBlank = label.trim() === "";
            const isDuplicate = duplicateLabels.has(
              label.trim().toLowerCase(),
            );
            return (
              <>
                <label className="configuration-field">
                  <span>{id} label</span>
                  <input
                    type="text"
                    value={label}
                    maxLength={20}
                    onChange={(event) =>
                      updatePosition(id, { label: event.target.value })
                    }
                    aria-label={`${id} label`}
                    aria-describedby={`${id}-hint`}
                  />
                </label>
                <div className="configuration-color">
                  <span>Color</span>
                  <div className="configuration-color__swatches" role="group" aria-label={`${id} color`}>
                    {PLAYER_CONFIG_STANDARD_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className={`configuration-color__swatch ${position.color.toLowerCase() === color.toLowerCase() ? "configuration-color__swatch--active" : ""}`}
                        style={{ background: color }}
                        onClick={() => handleColorSelect(id, color)}
                        aria-label={`Choose color ${color}`}
                        aria-pressed={position.color.toLowerCase() === color.toLowerCase()}
                      />
                    ))}
                    <label className="configuration-color__custom">
                      <input
                        type="color"
                        value={position.color}
                        onChange={(event) =>
                          handleColorSelect(id, event.target.value)
                        }
                        aria-label={`${id} custom color`}
                      />
                      <span className="configuration-color__custom-preview" style={{ background: position.color }} aria-hidden="true" />
                    </label>
                  </div>
                </div>
                <p id={`${id}-hint`} className="configuration-hint">
                  {isBlank
                    ? "Blank label falls back to the position ID."
                    : isDuplicate
                      ? "This label is used for more than one position."
                      : "Changes appear in the preview above."}
                </p>
              </>
            );
          })()}
        </div>

        <div className="configuration-extras">
          <div className="configuration-color">
            <span>Audible route color</span>
            <div className="configuration-color__swatches" role="group" aria-label="Audible route color">
              {PLAYER_CONFIG_STANDARD_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`configuration-color__swatch ${extras.audibleColor.toLowerCase() === color.toLowerCase() ? "configuration-color__swatch--active" : ""}`}
                  style={{ background: color }}
                  onClick={() => setExtras((current) => ({ ...current, audibleColor: color }))}
                  aria-label={`Choose audible color ${color}`}
                  aria-pressed={extras.audibleColor.toLowerCase() === color.toLowerCase()}
                />
              ))}
              <label className="configuration-color__custom">
                <input
                  type="color"
                  value={extras.audibleColor}
                  onChange={(event) =>
                    setExtras((current) => ({
                      ...current,
                      audibleColor: event.target.value,
                    }))
                  }
                  aria-label="Audible route custom color"
                />
                <span className="configuration-color__custom-preview" style={{ background: extras.audibleColor }} aria-hidden="true" />
              </label>
            </div>
          </div>
        </div>

        {user.role === "admin" && sourceUrl && (
          <div className="configuration-extras" aria-label="Source code">
            <div className="configuration-color">
              <span>Source code</span>
              <p className="configuration-hint">
                <a href={sourceUrl} target="_blank" rel="noreferrer">
                  View the project source code
                </a>
              </p>
            </div>
          </div>
        )}

        {blankLabels.length > 0 && (
          <p className="configuration-warning" role="status">
            {blankLabels.map((id) => `${id} label is blank`).join("; ")}.
          </p>
        )}

        <div className="configuration-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={resetToDefaults}
            disabled={saving}
          >
            Reset to defaults
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={openSaveDialog}
            disabled={saving}
          >
            Save configuration
          </button>
        </div>
      </section>

      {showScopeDialog && (
        <div className="dialog-backdrop" role="presentation">
          <div className="dialog dialog--narrow" role="dialog" aria-modal="true" aria-labelledby="scope-title">
            <h3 id="scope-title">Apply configuration to…</h3>
            <p>Choose how this change affects your saved plays.</p>
            <div className="configuration-scope">
              <label className={`configuration-scope__option ${scope === "new-only" ? "configuration-scope__option--selected" : ""}`}>
                <input
                  type="radio"
                  name="scope"
                  value="new-only"
                  checked={scope === "new-only"}
                  onChange={() => setScope("new-only")}
                />
                <span>Use for new plays only</span>
                <span className="configuration-scope__description">Existing plays keep their current labels and colors.</span>
              </label>
              <label className={`configuration-scope__option ${scope === "all-plays" ? "configuration-scope__option--selected" : ""}`}>
                <input
                  type="radio"
                  name="scope"
                  value="all-plays"
                  checked={scope === "all-plays"}
                  onChange={() => setScope("all-plays")}
                />
                <span>Apply to entire playbook</span>
                <span className="configuration-scope__description">Update every saved play with these labels and colors.</span>
              </label>
            </div>
            <div className="configuration-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setShowScopeDialog(false)}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? "Saving…" : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
