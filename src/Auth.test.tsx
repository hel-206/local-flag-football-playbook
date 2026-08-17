import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthPanel, PasswordResetPage, type User, useAuth } from "./Auth";

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response> | undefined;

function buildFetch(handlers: FetchHandler[]): typeof fetch {
  return vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
    const urlString = typeof url === "string" ? url : url.toString();
    for (const handler of handlers) {
      const result = handler(urlString, init);
      if (result !== undefined) {
        return await result;
      }
    }
    throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
  }) as unknown as typeof fetch;
}

const isGet = (init?: RequestInit) => !init?.method || init.method === "GET";
const isPost = (init?: RequestInit) => init?.method === "POST";

function AuthWrapper() {
  const { user, loading, setUser } = useAuth();
  return (
    <AuthPanel
      user={user}
      loading={loading}
      onUserChange={setUser}
    />
  );
}

function ControlledAuth({ initial, promptSignup }: { initial?: User | null; promptSignup?: boolean }) {
  const [user, setUser] = useState<User | null | undefined>(initial);
  return <AuthPanel user={user} onUserChange={setUser} promptSignup={promptSignup} />;
}

describe("AuthPanel", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  it("shows loading state initially", () => {
    vi.stubGlobal("fetch", buildFetch([(url, init) => url === "/api/me" && isGet(init) ? jsonResponse({ ok: true, user: null }) : undefined]));
    render(<AuthWrapper />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows sign up and log in actions when signed out", async () => {
    vi.stubGlobal("fetch", buildFetch([(url, init) => url === "/api/me" && isGet(init) ? jsonResponse({ ok: true, user: null }) : undefined]));

    render(<AuthWrapper />);

    expect(await screen.findByRole("button", { name: "Sign up" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
  });

  it("updates identity after successful signup", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => url === "/api/me" && isGet(init) ? jsonResponse({ ok: true, user: null }) : undefined,
        (url, init) => url === "/api/auth/signup" && isPost(init)
            ? jsonResponse(
                {
                  ok: true,
                  user: {
                    id: 1,
                    email: "test@example.com",
                    firstName: "Test",
                    role: "user",
                  },
                },
                { status: 201 },
              )
            : undefined,
      ]),
    );

    render(<AuthWrapper />);

    fireEvent.click(await screen.findByRole("button", { name: "Sign up" }));
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "test@example.com" },
    });
    fireEvent.change(screen.getByLabelText("First name"), {
      target: { value: "Test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByText("Test")).toBeInTheDocument();
    expect(window.fetch).toHaveBeenLastCalledWith(
      "/api/auth/signup",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
      }),
    );
  });

  it("updates identity after successful login and clears it on logout", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => url === "/api/me" && isGet(init) ? jsonResponse({ ok: true, user: null }) : undefined,
        (url, init) =>
          url === "/api/auth/login" && isPost(init)
            ? jsonResponse({
                ok: true,
                user: {
                  id: 2,
                  email: "login@example.com",
                  firstName: "Login",
                  role: "user",
                },
              })
            : undefined,
        (url, init) => url === "/api/auth/logout" && isPost(init) ? jsonResponse({ ok: true }) : undefined,
      ]),
    );

    render(<AuthWrapper />);

    fireEvent.click(await screen.findByRole("button", { name: "Log in" }));
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "login@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByText("Login")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Sign up" })).toBeInTheDocument();
    });
  });

  it("prompts signup when controlled promptSignup is true", () => {
    render(<ControlledAuth initial={null} promptSignup />);

    expect(
      screen.getByRole("button", { name: "Create account" }),
    ).toBeInTheDocument();
  });

  it("provides a signed-out forgot-password request flow", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) =>
          url === "/api/auth/password-reset/status" && isGet(init)
            ? jsonResponse({ available: true })
            : undefined,
        (url, init) =>
          url === "/api/auth/password-reset/request" && isPost(init)
            ? jsonResponse({ ok: true })
            : undefined,
      ]),
    );
    render(<ControlledAuth initial={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Forgot password?" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "coach@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("status")).toHaveTextContent("If an account exists");
    expect(screen.getByRole("button", { name: "Back to login" })).toBeInTheDocument();
  });

  it("hides password recovery when email is not configured", async () => {
    window.history.replaceState({}, "", "/?auth=forgot");
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) =>
          url === "/api/auth/password-reset/status" && isGet(init)
            ? jsonResponse({ available: false })
            : undefined,
      ]),
    );

    render(<ControlledAuth initial={null} />);
    expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Forgot password?" }))
        .not.toBeInTheDocument();
    });
  });

  it("removes the fragment token and submits a matching reset password", async () => {
    window.history.replaceState({}, "", "/reset-password#token=raw-token");
    vi.stubGlobal("fetch", buildFetch([
      (url, init) => url === "/api/auth/password-reset/confirm" && isPost(init) ? jsonResponse({ ok: true }) : undefined,
    ]));
    render(<PasswordResetPage />);
    expect(window.location.hash).toBe("");
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "newpassword123" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "newpassword123" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(await screen.findByRole("status")).toHaveTextContent("has been reset");
    expect(screen.getByRole("link", { name: "Return to login" })).toHaveAttribute(
      "href",
      "/?auth=login",
    );
    expect(window.fetch).toHaveBeenCalledWith(
      "/api/auth/password-reset/confirm",
      expect.objectContaining({
        body: JSON.stringify({
          token: "raw-token",
          password: "newpassword123",
          passwordConfirmation: "newpassword123",
        }),
      }),
    );
  });

  it("offers a new request when the reset token is invalid", async () => {
    window.history.replaceState({}, "", "/reset-password#token=expired-token");
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) =>
          url === "/api/auth/password-reset/confirm" && isPost(init)
            ? jsonResponse(
                {
                  ok: false,
                  error: "This reset link is invalid or expired",
                  code: "INVALID_RESET_TOKEN",
                },
                { status: 400 },
              )
            : undefined,
      ]),
    );

    render(<PasswordResetPage />);
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "newpassword123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "newpassword123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("invalid or expired");
    expect(screen.getByRole("link", { name: "Request another reset link" }))
      .toHaveAttribute("href", "/?auth=forgot");
  });

  it("rejects mismatched reset passwords before requesting the API", () => {
    window.history.replaceState({}, "", "/reset-password#token=raw-token");
    render(<PasswordResetPage />);
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "newpassword123" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "different123" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Passwords do not match");
  });
});
