import { AuthPanel } from "./Auth";
import type { User } from "./Auth";

type AppView = "editor" | "plays" | "playbooks" | "configuration" | "organizations" | "admin";

interface NavSidebarProps {
  user: User | null;
  loading: boolean;
  isExpanded: boolean;
  isMobileOpen: boolean;
  activeView: AppView;
  onToggleExpanded: () => void;
  onToggleMobile: () => void;
  onOpenEditor: () => void;
  onOpenPlays: () => void;
  onOpenPlaybooks: () => void;
  onOpenConfiguration: () => void;
  onOpenOrganizations: () => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
  onUserChange: (user: User | null) => void;
}

export function NavSidebar({
  user,
  loading,
  isExpanded,
  isMobileOpen,
  activeView,
  onToggleExpanded,
  onToggleMobile,
  onOpenEditor,
  onOpenPlays,
  onOpenPlaybooks,
  onOpenConfiguration,
  onOpenOrganizations,
  onOpenAdmin,
  onLogout,
  onUserChange,
}: NavSidebarProps) {
  return (
    <>
      <button
        className="hamburger-menu"
        onClick={onToggleMobile}
        aria-label={isMobileOpen ? "Close menu" : "Open menu"}
      >
        {isMobileOpen ? "✕" : "☰"}
      </button>

      <aside
        className={`nav-sidebar ${isExpanded ? "nav-sidebar--expanded" : ""} ${
          isMobileOpen ? "nav-sidebar--open" : ""
        }`}
        aria-label="Primary navigation"
      >
        <div className="nav-sidebar__header">
          <span className="nav-sidebar__brand">Local Flag Football Playbook</span>
          <button
            className="nav-toggle"
            onClick={onToggleExpanded}
            aria-label={isExpanded ? "Collapse sidebar" : "Expand sidebar"}
            title={isExpanded ? "Collapse sidebar" : "Expand sidebar"}
          >
            <span aria-hidden="true">◧</span>
          </button>
        </div>

        <nav className="nav-sidebar__menu" aria-label="Playbook sections">
          <button
            type="button"
            className={`nav-item ${activeView === "editor" ? "nav-item--active" : ""}`}
            onClick={onOpenEditor}
            aria-current={activeView === "editor" ? "page" : undefined}
            title="Play Designer"
          >
            <span className="nav-item__icon" aria-hidden="true">✏️</span>
            <span className="nav-item__label">Play Designer</span>
          </button>
          <button
            type="button"
            className={`nav-item ${activeView === "plays" ? "nav-item--active" : ""}`}
            onClick={onOpenPlays}
            aria-current={activeView === "plays" ? "page" : undefined}
            title="Plays"
          >
            <span className="nav-item__icon" aria-hidden="true">📚</span>
            <span className="nav-item__label">Plays</span>
          </button>
          <button
            type="button"
            className={`nav-item ${activeView === "playbooks" ? "nav-item--active" : ""}`}
            onClick={onOpenPlaybooks}
            aria-current={activeView === "playbooks" ? "page" : undefined}
            title="Playbooks"
          >
            <span className="nav-item__icon" aria-hidden="true">▦</span>
            <span className="nav-item__label">Playbooks</span>
          </button>
          {user && (
            <button type="button" className={`nav-item ${activeView === "organizations" ? "nav-item--active" : ""}`} onClick={onOpenOrganizations} aria-current={activeView === "organizations" ? "page" : undefined} title="Organizations">
              <span className="nav-item__icon" aria-hidden="true">👥</span><span className="nav-item__label">Organizations</span>
            </button>
          )}
          {user && (
            <button
              type="button"
              className={`nav-item ${activeView === "configuration" ? "nav-item--active" : ""}`}
              onClick={onOpenConfiguration}
              aria-current={activeView === "configuration" ? "page" : undefined}
              title="Configuration"
            >
              <span className="nav-item__icon" aria-hidden="true">⚙️</span>
              <span className="nav-item__label">Configuration</span>
            </button>
          )}
          {user?.role === "admin" && (
            <button
              type="button"
              className={`nav-item ${activeView === "admin" ? "nav-item--active" : ""}`}
              onClick={onOpenAdmin}
              aria-current={activeView === "admin" ? "page" : undefined}
              title="Admin"
            >
              <span className="nav-item__icon" aria-hidden="true">🛡️</span>
              <span className="nav-item__label">Admin</span>
            </button>
          )}
        </nav>

        <div className="nav-sidebar__footer">
          {user ? (
            <div className="nav-user-card">
              <div className="nav-user-card__avatar" aria-hidden="true">
                {user.firstName.slice(0, 1).toUpperCase()}
              </div>
              <div className="nav-user-card__body">
                <span className="nav-user-card__name">{user.firstName}</span>
                <button className="nav-text-button" onClick={onLogout}>
                  Log out
                </button>
              </div>
            </div>
          ) : (
            <div className="nav-auth-panel">
              <AuthPanel
                user={user}
                loading={loading}
                onUserChange={onUserChange}
                onCancelPrompt={() => {
                  // Only used by embedded auth modal; sidebar auth is always visible.
                }}
              />
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
