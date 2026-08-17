import {
  conflictChoiceKey,
  type ImportConflict,
  type ImportResolution,
} from "./importExport";

interface ImportChoicesDialogProps {
  title: string;
  conflicts: ImportConflict[];
  resolutions: Record<string, ImportResolution>;
  submitting: boolean;
  error: string | null;
  onChoose: (key: string, resolution: ImportResolution) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ImportChoicesDialog({
  title,
  conflicts,
  resolutions,
  submitting,
  error,
  onChoose,
  onCancel,
  onConfirm,
}: ImportChoicesDialogProps) {
  const complete = conflicts.every((conflict) => resolutions[conflictChoiceKey(conflict)]);

  return (
    <div className="dialog-backdrop" role="presentation">
      <div className="dialog dialog--wide" role="dialog" aria-label={title}>
        <h2>{title}</h2>
        <ul className="import-conflicts" role="list">
          {conflicts.map((conflict) => {
            const key = conflictChoiceKey(conflict);
            const selected = resolutions[key];
            return (
              <li className="import-conflict" key={key}>
                <div>
                  <strong>{conflict.name || "Untitled"}</strong>
                  <span>
                    Existing {conflict.kind} “{conflict.existing.name || "Untitled"}”
                    {conflict.existing.deleted ? " is deleted" : " already exists"}.
                  </span>
                </div>
                <div className="import-conflict__actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-pressed={selected === "overwrite"}
                    onClick={() => onChoose(key, "overwrite")}
                  >
                    Overwrite/Restore
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-pressed={selected === "copy"}
                    onClick={() => onChoose(key, "copy")}
                  >
                    Create copy
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="auth-form-actions">
          <button className="button button-primary" onClick={onConfirm} disabled={!complete || submitting}>
            {submitting ? "Importing..." : "Import"}
          </button>
          <button className="button button-secondary" onClick={onCancel} disabled={submitting}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
