import { useEffect, useState } from "react";

export type User = {
  id: number;
  email: string;
  firstName: string;
  role: string;
};

type AuthView = "menu" | "signup" | "login" | "forgot";

function requestedAuthView(): AuthView {
  const requested = new URLSearchParams(window.location.search).get("auth");
  return requested === "login" || requested === "forgot" ? requested : "menu";
}

export function useAuth() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/me", { credentials: "same-origin" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        setUser(data.user ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        setUser(null);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { user, loading, setUser };
}

interface AuthPanelProps {
  user: User | null | undefined;
  loading?: boolean;
  onUserChange?: (user: User | null) => void;
  /** When true, the panel opens directly to the signup form with Sign up as the primary action. */
  promptSignup?: boolean;
  /** Called when the user successfully authenticates. */
  onAuthSuccess?: (user: User) => void;
  /** Called when the user cancels the signup/login prompt. */
  onCancelPrompt?: () => void;
}

export function AuthPanel({
  user,
  loading = false,
  onUserChange,
  promptSignup = false,
  onAuthSuccess,
  onCancelPrompt,
}: AuthPanelProps) {
  const requestedView = requestedAuthView();
  const [view, setView] = useState<AuthView>(
    promptSignup ? "signup" : requestedView,
  );
  const [passwordResetAvailable, setPasswordResetAvailable] = useState(false);

  useEffect(() => {
    fetch("/api/auth/password-reset/status")
      .then(async (response) => response.ok && (await response.json()).available === true)
      .then(setPasswordResetAvailable)
      .catch(() => setPasswordResetAvailable(false));
  }, []);

  useEffect(() => {
    setView(promptSignup ? "signup" : requestedView);
  }, [promptSignup, requestedView]);

  const handleSuccess = (nextUser: User) => {
    onUserChange?.(nextUser);
    onAuthSuccess?.(nextUser);
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    });
    onUserChange?.(null);
  };

  if (loading || user === undefined) {
    return <div className="auth-panel">Loading…</div>;
  }

  if (user) {
    return (
      <div className="auth-panel auth-panel--signed-in">
        <span className="auth-identity" title={user.email}>
          {user.firstName}
        </span>
        <button className="button button-quiet" onClick={handleLogout}>
          Log out
        </button>
      </div>
    );
  }

  if (view === "signup") {
    return (
      <SignupForm
        onCancel={() => {
          setView("menu");
          onCancelPrompt?.();
        }}
        onSuccess={handleSuccess}
        onSwitch={() => setView("login")}
      />
    );
  }

  const visibleView = view === "forgot" && !passwordResetAvailable ? "login" : view;

  if (visibleView === "login") {
    return (
      <LoginForm
        onCancel={() => {
          setView("menu");
          onCancelPrompt?.();
        }}
        onSuccess={handleSuccess}
        onSwitch={() => setView("signup")}
        onForgot={passwordResetAvailable ? () => setView("forgot") : undefined}
      />
    );
  }

  if (visibleView === "forgot") {
    return <ForgotPasswordForm onCancel={() => setView("login")} />;
  }

  return (
    <div className="auth-panel auth-panel--signed-out">
      <div className="auth-actions">
        <button
          className="button button-primary"
          onClick={() => setView("signup")}
        >
          Sign up
        </button>
        <button
          className="button button-secondary"
          onClick={() => setView("login")}
        >
          Log in
        </button>
      </div>
    </div>
  );
}

function SignupForm({
  onCancel,
  onSuccess,
  onSwitch,
}: {
  onCancel: () => void;
  onSuccess: (user: User) => void;
  onSwitch: () => void;
}) {
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, firstName, password }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Signup failed");
      } else {
        onSuccess(data.user);
      }
    } catch {
      setError("Network error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      <h3>Sign up</h3>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <label htmlFor="signup-email">Email</label>
      <input
        id="signup-email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        autoComplete="email"
      />
      <label htmlFor="signup-first-name">First name</label>
      <input
        id="signup-first-name"
        type="text"
        value={firstName}
        onChange={(e) => setFirstName(e.target.value)}
        required
        autoComplete="given-name"
      />
      <label htmlFor="signup-password">Password</label>
      <input
        id="signup-password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        minLength={8}
        autoComplete="new-password"
      />
      <div className="auth-form-actions">
        <button
          type="submit"
          className="button button-primary"
          disabled={submitting}
          aria-label="Create account"
        >
          Sign up
        </button>
        <button type="button" className="button button-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="auth-switch">
        Already have an account?{" "}
        <button type="button" className="button-link" onClick={onSwitch}>
          Log in
        </button>
      </p>
    </form>
  );
}

function LoginForm({
  onCancel,
  onSuccess,
  onSwitch,
  onForgot,
}: {
  onCancel: () => void;
  onSuccess: (user: User) => void;
  onSwitch: () => void;
  onForgot?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, password }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Login failed");
      } else {
        onSuccess(data.user);
      }
    } catch {
      setError("Network error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      <h3>Log in</h3>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <label htmlFor="login-email">Email</label>
      <input
        id="login-email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        autoComplete="email"
      />
      <label htmlFor="login-password">Password</label>
      <input
        id="login-password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        autoComplete="current-password"
      />
      <div className="auth-form-actions">
        <button
          type="submit"
          className="button button-primary"
          disabled={submitting}
          aria-label="Log in"
        >
          Log in
        </button>
        <button type="button" className="button button-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="auth-switch">
        No account?{" "}
        <button type="button" className="button-link" onClick={onSwitch}>
          Sign up
        </button>
      </p>
      {onForgot && (
        <p className="auth-switch">
          <button type="button" className="button-link" onClick={onForgot}>
            Forgot password?
          </button>
        </p>
      )}
    </form>
  );
}

function ForgotPasswordForm({ onCancel }: { onCancel: () => void }) {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await response.json();
      if (!response.ok) setError(data.error ?? "Password reset is unavailable");
      else setSent(true);
    } catch {
      setError("Network error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={submit}>
      <h3>Reset password</h3>
      {sent ? (
        <p role="status">
          If an account exists for that email, a password reset link has been sent.
        </p>
      ) : (
        <>
          <label htmlFor="reset-email">Email</label>
          <input
            id="reset-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button
            type="submit"
            className="button button-primary"
            disabled={submitting}
          >
            Send reset link
          </button>
        </>
      )}
      <p className="auth-switch">
        <button type="button" className="button-link" onClick={onCancel}>
          Back to login
        </button>
      </p>
    </form>
  );
}

export function PasswordResetPage() {
  const [token] = useState(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    window.history.replaceState({}, "", "/reset-password");
    return value;
  });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [invalidToken, setInvalidToken] = useState(!token);
  const [success, setSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password !== confirmation) {
      setMessage("Passwords do not match");
      return;
    }
    setSubmitting(true);
    setMessage(null);
    try {
      const response = await fetch("/api/auth/password-reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          password,
          passwordConfirmation: confirmation,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setMessage(data.error ?? "Unable to reset password");
        setInvalidToken(data.code === "INVALID_RESET_TOKEN");
      } else {
        setSuccess(true);
      }
    } catch {
      setMessage("Network error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="password-reset-page">
      <form className="auth-form" onSubmit={submit}>
        <h1>Reset password</h1>
        {success ? (
          <>
            <p role="status">Your password has been reset. Please log in.</p>
            <a className="button button-primary" href="/?auth=login">
              Return to login
            </a>
          </>
        ) : (
          <>
            <label htmlFor="new-password">New password</label>
            <input
              id="new-password"
              type="password"
              minLength={8}
              required
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <label htmlFor="confirm-password">Confirm new password</label>
            <input
              id="confirm-password"
              type="password"
              minLength={8}
              required
              autoComplete="new-password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
            {message && <p className="auth-error" role="alert">{message}</p>}
            <button
              type="submit"
              className="button button-primary"
              disabled={submitting || invalidToken}
            >
              Reset password
            </button>
            {invalidToken && (
              <a className="button-link" href="/?auth=forgot">
                Request another reset link
              </a>
            )}
          </>
        )}
      </form>
    </main>
  );
}
