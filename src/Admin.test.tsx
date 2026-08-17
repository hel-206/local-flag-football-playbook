import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminPanel } from "./Admin";

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

type FetchHandler = (
  url: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined;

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

describe("AdminPanel", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) =>
          url === "/api/admin/users" && isGet(init)
            ? jsonResponse({
                ok: true,
                users: [
                  {
                    id: 1,
                    email: "admin@example.com",
                    firstName: "Admin",
                    role: "admin",
                  },
                  {
                    id: 2,
                    email: "jane@example.com",
                    firstName: "Jane",
                    role: "user",
                  },
                  {
                    id: 3,
                    email: "john@example.com",
                    firstName: "John",
                    role: "user",
                  },
                ],
              })
            : undefined,
        (url, init) =>
          url === "/api/admin/users/2/reset-password" && isPost(init)
            ? jsonResponse({
                ok: true,
                temporaryPassword: "temp-password-123",
              })
            : undefined,
        (url, init) =>
          url === "/api/admin/users/3/reset-password" && isPost(init)
            ? jsonResponse(
                { ok: false, error: "User not found" },
                { status: 404 },
              )
            : undefined,
        (url, init) =>
          url === "/api/admin/email-status" && isGet(init)
            ? jsonResponse({
                ok: true,
                configured: false,
                host: null,
                from: null,
                baseUrl: null,
              })
            : undefined,
      ]),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("loads and renders users and opens the reset password flow", async () => {
    const user = userEvent.setup();
    render(<AdminPanel />);

    expect(screen.getByText("Loading users…")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Jane")).toBeInTheDocument();
    });

    expect(screen.getByText("Admin")).toBeInTheDocument();
    expect(screen.getByText("John")).toBeInTheDocument();
    expect(screen.getByText("jane@example.com")).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Search by email" }), "JOHN@");
    expect(screen.queryByText("jane@example.com")).not.toBeInTheDocument();
    expect(screen.getByText("john@example.com")).toBeInTheDocument();

    await user.clear(screen.getByRole("searchbox", { name: "Search by email" }));

    // Admin row has no reset button; regular users have two reset buttons.
    const resetButtons = screen.getAllByRole("button", { name: "Reset password" });
    expect(resetButtons).toHaveLength(2);

    // Start reset for Jane.
    await user.click(resetButtons[0]);
    expect(
      screen.getByRole("heading", { name: "Reset password" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Reset password" }),
    ).toHaveTextContent("Jane");

    await user.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(
        screen.getByRole("dialog", { name: "Temporary password" }),
      ).toBeInTheDocument();
    });

    expect(screen.getByText("temp-password-123")).toBeInTheDocument();
    expect(
      screen.getByText("This password is shown once and is not stored."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a useful empty state when no email matches the filter", async () => {
    const user = userEvent.setup();
    render(<AdminPanel />);

    await waitFor(() => {
      expect(screen.getByText("Jane")).toBeInTheDocument();
    });

    await user.type(screen.getByRole("searchbox", { name: "Search by email" }), "missing@example.com");

    expect(screen.getByText("No users match that email address.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows an empty state when no users are returned", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) =>
          url === "/api/admin/users" && isGet(init)
            ? jsonResponse({ ok: true, users: [] })
            : undefined,
      ]),
    );

    render(<AdminPanel />);

    await waitFor(() => {
      expect(screen.getByText("No users found.")).toBeInTheDocument();
    });
  });

  it("shows an error state when the list request fails", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) =>
          url === "/api/admin/users" && isGet(init)
            ? jsonResponse({ ok: false, error: "Forbidden" }, { status: 403 })
            : undefined,
      ]),
    );

    render(<AdminPanel />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Forbidden");
    });
  });

  it("displays an error when the reset request fails", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) =>
          url === "/api/admin/users" && isGet(init)
            ? jsonResponse({
                ok: true,
                users: [
                  {
                    id: 3,
                    email: "john@example.com",
                    firstName: "John",
                    role: "user",
                  },
                ],
              })
            : undefined,
        (url, init) =>
          url === "/api/admin/users/3/reset-password" && isPost(init)
            ? jsonResponse(
                { ok: false, error: "User not found" },
                { status: 404 },
              )
            : undefined,
      ]),
    );

    render(<AdminPanel />);

    await waitFor(() => {
      expect(screen.getByText("John")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Reset password" }));
    await user.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("User not found");
    });
  });

  it("shows redacted email status and sends a test message", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) =>
          url === "/api/admin/users" && isGet(init)
            ? jsonResponse({ ok: true, users: [] })
            : undefined,
        (url, init) =>
          url === "/api/admin/email-status" && isGet(init)
            ? jsonResponse({
                ok: true,
                configured: true,
                host: "smtp.example",
                from: "no-reply@example.com",
                baseUrl: "https://playbook.example",
              })
            : undefined,
        (url, init) =>
          url === "/api/admin/email-test" && isPost(init)
            ? jsonResponse({ ok: true })
            : undefined,
      ]),
    );

    render(<AdminPanel />);

    expect(await screen.findByText("Configured")).toBeInTheDocument();
    expect(screen.getByText(/smtp\.example/)).toBeInTheDocument();
    expect(screen.queryByText(/provider-secret/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send test email to me" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Test email sent");
    expect(window.fetch).toHaveBeenCalledWith(
      "/api/admin/email-test",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
