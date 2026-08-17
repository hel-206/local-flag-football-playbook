import { useEffect, useState } from "react";

export type ResourceType = "play" | "playbook";
export type SharePermission = "viewer" | "editor";
export type AccessLevel = "owner" | SharePermission;

export interface OwnerSummary {
  id: number;
  email: string;
  firstName: string;
}

export interface SharingAccess {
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
  canPrint?: boolean;
  vault?: "personal" | "organization";
  organizationId?: number | null;
  owningTeamId?: number | null;
}

export interface EditLock {
  resourceType: ResourceType;
  resourceId: number;
  token: string;
  holder: OwnerSummary;
  expiresAt: string;
  updatedAt: string;
}

export interface BlockingLock {
  resourceType: ResourceType;
  resourceId: number;
  holder: OwnerSummary;
  expiresAt: string;
  updatedAt: string;
}

interface ShareRecord {
  id: number;
  email: string;
  permission: SharePermission;
  status: "pending" | "accepted";
  acceptedUser: OwnerSummary | null;
  lastAcceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function resourcePath(resourceType: ResourceType): "plays" | "playbooks" {
  return resourceType === "play" ? "plays" : "playbooks";
}

export function isSharedAccess(access: SharingAccess | undefined): boolean {
  return Boolean(access && !access.isOwner);
}

export function accessLabel(access: SharingAccess | undefined): string {
  if (access?.vault === "organization") return access.owningTeamId ? "Organization team content" : "Organization archive content";
  if (!access || access.isOwner) return "Owner";
  return access.level === "editor" ? "Shared editor" : "Shared viewer";
}

export async function acquireEditLock(resourceType: ResourceType, id: number): Promise<EditLock> {
  const response = await fetch(`/api/${resourcePath(resourceType)}/${id}/lock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: "{}",
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    const error = new Error(data.error ?? "Edit lock unavailable") as Error & { lock?: BlockingLock };
    error.lock = data.lock;
    throw error;
  }
  return data.lock as EditLock;
}

export async function releaseEditLock(resourceType: ResourceType, id: number, token: string): Promise<void> {
  await fetch(`/api/${resourcePath(resourceType)}/${id}/lock`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ token }),
  });
}

export async function forceReleaseEditLock(resourceType: ResourceType, id: number): Promise<void> {
  const response = await fetch(`/api/${resourcePath(resourceType)}/${id}/lock/force-release`, {
    method: "POST",
    credentials: "same-origin",
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error ?? "Force unlock failed");
  }
}

export function SharedBadge({ access }: { access?: SharingAccess }) {
  if (access?.vault === "organization") return <span className="shared-badge">Organization {access.owningTeamId ? "team" : "archive"}</span>;
  if (!access || access.isOwner) return null;
  return (
    <span className="shared-badge" title={`Shared by ${access.owner.firstName}`}>
      Shared {access.level === "editor" ? "editor" : "viewer"}
    </span>
  );
}

export function ShareDialog({
  resourceType,
  resourceId,
  resourceName,
  onClose,
}: {
  resourceType: ResourceType;
  resourceId: number;
  resourceName: string;
  onClose: () => void;
}) {
  const [shares, setShares] = useState<ShareRecord[]>([]);
  const [email, setEmail] = useState("");
  const [permission, setPermission] = useState<SharePermission>("viewer");
  const [link, setLink] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadShares = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/${resourcePath(resourceType)}/${resourceId}/shares`, {
        credentials: "same-origin",
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setError(data.error ?? "Failed to load collaborators");
        return;
      }
      setShares((data.shares ?? []) as ShareRecord[]);
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadShares();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resourceType, resourceId]);

  const createShare = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setCopyStatus("");
    try {
      const response = await fetch(`/api/${resourcePath(resourceType)}/${resourceId}/shares`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, permission }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setError(data.error ?? "Share failed");
        return;
      }
      setLink(data.share.link);
      setEmail("");
      await loadShares();
    } catch {
      setError("Network error");
    } finally {
      setSubmitting(false);
    }
  };

  const updateShare = async (share: ShareRecord, nextPermission: SharePermission) => {
    setError(null);
    const response = await fetch(`/api/${resourcePath(resourceType)}/${resourceId}/shares/${share.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ permission: nextPermission }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setError(data.error ?? "Permission update failed");
      return;
    }
    setShares((current) => current.map((item) => item.id === share.id ? { ...item, permission: nextPermission } : item));
  };

  const revokeShare = async (share: ShareRecord) => {
    setError(null);
    const response = await fetch(`/api/${resourcePath(resourceType)}/${resourceId}/shares/${share.id}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setError(data.error ?? "Revoke failed");
      return;
    }
    setShares((current) => current.filter((item) => item.id !== share.id));
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopyStatus("Link copied.");
    } catch {
      setCopyStatus("Select the link and copy it manually.");
    }
  };

  return (
    <div className="dialog-backdrop" role="presentation">
      <div className="dialog share-dialog" role="dialog" aria-label={`Share ${resourceName}`}>
        <h2>Share {resourceType}</h2>
        <p className="dialog-subtitle">{resourceName || `Untitled ${resourceType}`}</p>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <form className="share-form" onSubmit={createShare}>
          <label>
            Collaborator email
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              placeholder="coach@example.com"
            />
          </label>
          <label>
            Permission
            <select value={permission} onChange={(event) => setPermission(event.target.value as SharePermission)}>
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </select>
          </label>
          <button type="submit" className="button button-primary" disabled={submitting}>
            {submitting ? "Sharing..." : "Create link"}
          </button>
        </form>

        {link && (
          <div className="share-link-box">
            <label>
              Copyable link
              <input value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
            </label>
            <button type="button" className="button button-secondary" onClick={copyLink}>
              Copy
            </button>
            {copyStatus && <p className="share-copy-status">{copyStatus}</p>}
          </div>
        )}

        <div className="share-list" aria-label="Collaborators">
          <h3>Collaborators</h3>
          {loading ? (
            <p className="empty-state">Loading...</p>
          ) : shares.length === 0 ? (
            <p className="empty-state">No collaborators yet.</p>
          ) : (
            <ul>
              {shares.map((share) => (
                <li key={share.id}>
                  <div>
                    <strong>{share.email}</strong>
                    <span>{share.status === "accepted" ? "Accepted" : "Pending"}</span>
                  </div>
                  <select
                    value={share.permission}
                    onChange={(event) => void updateShare(share, event.target.value as SharePermission)}
                    aria-label={`Permission for ${share.email}`}
                  >
                    <option value="viewer">Viewer</option>
                    <option value="editor">Editor</option>
                  </select>
                  <button type="button" className="button button-quiet danger" onClick={() => void revokeShare(share)}>
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="auth-form-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
