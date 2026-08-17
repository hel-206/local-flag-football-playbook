import { useEffect, useMemo, useState } from "react";

export type AdminUser = {
  id: number;
  email: string;
  firstName: string;
  role: string;
};

type AdminState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "empty" }
  | { status: "ready"; users: AdminUser[] };

type ModalState =
  | { open: false }
  | { open: true; userId: number; firstName: string }
  | { open: true; userId: number; temporaryPassword: string; firstName: string };

type EmailStatus = {
  configured: boolean;
  host: string | null;
  from: string | null;
  baseUrl: string | null;
};

export function AdminPanel() {
  const [state, setState] = useState<AdminState>({ status: "loading" });
  const [modal, setModal] = useState<ModalState>({ open: false });
  const [emailFilter, setEmailFilter] = useState("");
  const [emailStatus, setEmailStatus] = useState<EmailStatus | null>(null);
  const [emailStatusError, setEmailStatusError] = useState(false);
  const [emailTestMessage, setEmailTestMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/users", { credentials: "same-origin" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setState({
            status: "error",
            message: data?.error ?? `Failed to load users (${res.status})`,
          });
          return;
        }
        const users: AdminUser[] = data?.users ?? [];
        if (users.length === 0) {
          setState({ status: "empty" });
        } else {
          setState({ status: "ready", users });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setState({ status: "error", message: "Network error" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/email-status", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to load email status");
        const data = await response.json() as EmailStatus;
        if (!cancelled) setEmailStatus(data);
      })
      .catch(() => {
        if (!cancelled) setEmailStatusError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const sendEmailTest = async () => {
    setEmailTestMessage(null);
    try {
      const response = await fetch("/api/admin/email-test", {
        method: "POST",
        credentials: "same-origin",
      });
      const data = await response.json();
      setEmailTestMessage(
        response.ok ? "Test email sent." : (data.error ?? "Unable to send test email"),
      );
    } catch {
      setEmailTestMessage("Network error");
    }
  };

  const openResetModal = (user: AdminUser) => {
    setModal({ open: true, userId: user.id, firstName: user.firstName });
  };

  const confirmReset = async (userId: number) => {
    setModal((current) =>
      current.open && "userId" in current && !("temporaryPassword" in current)
        ? { ...current, userId }
        : current,
    );

    try {
      const res = await fetch(`/api/admin/users/${userId}/reset-password`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setModal({ open: false });
        setState((current) =>
          current.status === "ready"
            ? {
                status: "error",
                message: data?.error ?? `Reset failed (${res.status})`,
              }
            : current,
        );
        return;
      }
      setModal((current) =>
        current.open && "userId" in current && current.userId === userId
          ? {
              open: true,
              userId,
              temporaryPassword: data.temporaryPassword,
              firstName: current.firstName,
            }
          : current,
      );
    } catch {
      setModal({ open: false });
      setState((current) =>
        current.status === "ready"
          ? { status: "error", message: "Network error" }
          : current,
      );
    }
  };

  const closeModal = () => setModal({ open: false });

  const filteredUsers = useMemo(
    () =>
      state.status === "ready"
        ? state.users.filter((user) =>
            user.email.toLowerCase().includes(emailFilter.trim().toLowerCase()),
          )
        : [],
    [emailFilter, state],
  );

  const panel = (
    <div className="admin-panel">
      <div className="admin-panel__header">
        <h1>Admin panel</h1>
      </div>
      <section aria-labelledby="email-recovery-heading" className="admin-email-recovery">
        <h2 id="email-recovery-heading">Email &amp; password recovery</h2>
        {emailStatusError ? (
          <p className="admin-error" role="status">
            Unable to load email configuration.
          </p>
        ) : emailStatus ? (
          <>
            <p>
              Email recovery:{" "}
              <strong>{emailStatus.configured ? "Configured" : "Not configured"}</strong>
            </p>
            {emailStatus.configured && (
              <p>
                SMTP host: {emailStatus.host}
                <br />
                From: {emailStatus.from}
                <br />
                App URL: {emailStatus.baseUrl}
              </p>
            )}
            {emailStatus.configured && (
              <button
                type="button"
                className="button button-secondary"
                onClick={sendEmailTest}
              >
                Send test email to me
              </button>
            )}
            {emailTestMessage && <p role="status">{emailTestMessage}</p>}
          </>
        ) : (
          <p>Checking email configuration…</p>
        )}
      </section>

      {state.status === "loading" && <p className="admin-loading">Loading users…</p>}

      {state.status === "error" && (
        <p className="admin-error" role="alert">
          {state.message}
        </p>
      )}

      {state.status === "empty" && (
        <p className="admin-empty">No users found.</p>
      )}

      {state.status === "ready" && (
        <>
          <div className="admin-filter">
            <label htmlFor="admin-email-filter">Search by email</label>
            <input
              id="admin-email-filter"
              type="search"
              value={emailFilter}
              onChange={(event) => setEmailFilter(event.target.value)}
              placeholder="Search email addresses"
            />
          </div>

          {filteredUsers.length === 0 ? (
            <p className="admin-empty">No users match that email address.</p>
          ) : (
            <table className="admin-users-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((user) => (
                  <tr key={user.id}>
                    <td>{user.firstName}</td>
                    <td>{user.email}</td>
                    <td>{user.role}</td>
                    <td>
                      {user.role !== "admin" && (
                        <button
                          className="button button-tool"
                          onClick={() => openResetModal(user)}
                        >
                          Reset password
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {modal.open && !("temporaryPassword" in modal) && (
        <div className="dialog-backdrop" role="presentation">
          <div className="dialog dialog--narrow" role="dialog" aria-label="Reset password">
            <h2>Reset password</h2>
            <p>
              Generate a temporary password for{" "}
              <strong>{modal.firstName}</strong>?
            </p>
            <div className="auth-form-actions">
              <button
                className="button button-primary"
                onClick={() => confirmReset(modal.userId)}
              >
                Reset
              </button>
              <button
                className="button button-secondary"
                onClick={closeModal}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {modal.open && "temporaryPassword" in modal && (
        <div className="dialog-backdrop" role="presentation">
          <div
            className="dialog dialog--narrow"
            role="dialog"
            aria-label="Temporary password"
          >
            <h2>Temporary password</h2>
            <p>
              The temporary password for <strong>{modal.firstName}</strong> is:
            </p>
            <p className="admin-temp-password" role="status">
              {modal.temporaryPassword}
            </p>
            <p className="admin-password-warning">
              This password is shown once and is not stored.
            </p>
            <div className="auth-form-actions">
              <button className="button button-primary" onClick={closeModal}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return panel;
}
