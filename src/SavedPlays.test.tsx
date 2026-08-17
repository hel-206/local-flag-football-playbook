import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

beforeEach(() => {
  (window.SVGElement.prototype as unknown as { getScreenCTM: () => SVGMatrix | null }).getScreenCTM =
    vi.fn(() => null);
  (window.Element.prototype as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect =
    vi.fn(
      () =>
        ({
          left: 0,
          top: 0,
          width: 1000,
          height: 1000,
        }) as DOMRect,
    );
  (window.Element.prototype as unknown as { setPointerCapture: () => void }).setPointerCapture =
    vi.fn(() => {});
  (window.Element.prototype as unknown as { releasePointerCapture: () => void }).releasePointerCapture =
    vi.fn(() => {});
});

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

const isGet = (init?: RequestInit) => !init?.method || init.method === "GET";
const isPost = (init?: RequestInit) => init?.method === "POST";
const isPut = (init?: RequestInit) => init?.method === "PUT";
const isDelete = (init?: RequestInit) => init?.method === "DELETE";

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

const anonMe = () => jsonResponse({ ok: true, user: null });
const signedInMe = () =>
  jsonResponse({
    ok: true,
    user: {
      id: 1,
      email: "test@example.com",
      firstName: "Test",
      role: "user",
    },
  });

describe("saved plays UI", () => {
  it("anonymous Save opens auth prompt with Sign up primary", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([() => anonMe()]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    expect(
      screen.getByRole("dialog", { name: "Sign in to save" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign up" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Save your play" })).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it("signing up preserves the current play and triggers save dialog", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => url === "/api/me" && isGet(init) ? anonMe() : undefined,
        (url, init) => (url === "/api/auth/signup" && isPost(init) ? jsonResponse({ ok: true, user: { id: 1, email: "test@example.com", firstName: "Test", role: "user" } }, { status: 201 }) : undefined),
        (url, init) => (url === "/api/plays" && isPost(init)
          ? jsonResponse({
              ok: true,
              play: {
                id: 42,
                name: "Test play",
                description: null,
                schemaVersion: 1,
                playData: { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: "cover-1-normal" } } },
                createdAt: "2026-06-14T20:00:00.000Z",
                updatedAt: "2026-06-14T20:00:00.000Z",
              },
            }, { status: 201 })
          : undefined),
      ]),
    );

    render(<App />);

    // Select a player and accept the route so Save is enabled.
    fireEvent.pointerUp(await screen.findByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByRole("dialog", { name: "Sign in to save" });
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

    await screen.findByRole("dialog", { name: "Save play" });
    fireEvent.change(screen.getByLabelText("Play name (optional)"), {
      target: { value: "Test play" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save play" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Save play" }),
      ).not.toBeInTheDocument();
    });

    expect(screen.getByText("Editing: Test play")).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it("signed-in Save updates an existing active play", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => url === "/api/me" && isGet(init) ? signedInMe() : undefined,
        (url, init) => (url === "/api/plays" && isGet(init) ? jsonResponse({ ok: true, plays: [{ id: 7, name: "Existing", description: "", schemaVersion: 1, createdAt: "2026-06-14T20:00:00.000Z", updatedAt: "2026-06-14T20:00:00.000Z" }] }) : undefined),
        (url, init) => (url === "/api/plays/7" && isGet(init) ? jsonResponse({ ok: true, play: { id: 7, name: "Existing", description: "", schemaVersion: 1, playData: { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: "cover-1-normal" } } }, createdAt: "2026-06-14T20:00:00.000Z", updatedAt: "2026-06-14T20:00:00.000Z" } }) : undefined),
        (url, init) => (url === "/api/plays/7" && isPut(init) ? jsonResponse({ ok: true, play: { id: 7, name: "Existing", description: "", schemaVersion: 1, playData: { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: "cover-1-normal" } } }, createdAt: "2026-06-14T20:00:00.000Z", updatedAt: "2026-06-14T20:00:00.000Z" } }) : undefined),
      ]),
    );

    render(<App />);

    await screen.findByText("Test");
    fireEvent.click(screen.getByRole("button", { name: "Plays" }));

    fireEvent.click(
      (await screen.findAllByRole("button", { name: /Open play/ }))[0],
    );

    await waitFor(() => {
      expect(screen.getByText("Editing: Existing")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", { name: "Update play" });
    fireEvent.click(screen.getByRole("button", { name: "Update play" }));

    await waitFor(() => {
      expect(window.fetch).toHaveBeenLastCalledWith(
        "/api/plays/7",
        expect.objectContaining({ method: "PUT" }),
      );
    });

    vi.unstubAllGlobals();
  });

  it("Save is blocked while a draft route is active", async () => {
    vi.stubGlobal("fetch", buildFetch([() => anonMe()]));

    render(<App />);
    fireEvent.pointerUp(await screen.findByLabelText("X offensive player"), {
      pointerId: 1,
    });

    const saveButton = screen.getByRole("button", { name: "Save" });
    expect(saveButton).toBeDisabled();
    expect(
      screen.getByText("Accept or cancel the current route before saving."),
    ).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it("shows dirty warning before loading another play", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => url === "/api/me" && isGet(init) ? signedInMe() : undefined,
        (url, init) => (url === "/api/plays" && isGet(init) ? jsonResponse({ ok: true, plays: [{ id: 7, name: "First", description: "", schemaVersion: 1, createdAt: "2026-06-14T20:00:00.000Z", updatedAt: "2026-06-14T20:00:00.000Z" }, { id: 8, name: "Second", description: "", schemaVersion: 1, createdAt: "2026-06-14T20:00:00.000Z", updatedAt: "2026-06-14T20:00:00.000Z" }] }) : undefined),
        (url, init) => (url === "/api/plays/7" && isGet(init) ? jsonResponse({ ok: true, play: { id: 7, name: "First", description: "", schemaVersion: 1, playData: { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: "cover-1-normal" } } }, createdAt: "2026-06-14T20:00:00.000Z", updatedAt: "2026-06-14T20:00:00.000Z" } }) : undefined),
      ]),
    );

    render(<App />);
    await screen.findByText("Test");

    fireEvent.click(screen.getByRole("button", { name: "Plays" }));
    fireEvent.click(
      (await screen.findAllByRole("button", { name: /Open play/ }))[0],
    );

    await waitFor(() => {
      expect(screen.getByText("Editing: First")).toBeInTheDocument();
    });

    // Make a change to become dirty: move a player.
    fireEvent.pointerDown(screen.getByLabelText("X offensive player"), {
      clientX: 80,
      clientY: 799,
      pointerId: 1,
    });
    fireEvent.pointerMove(screen.getByLabelText("X offensive player"), {
      clientX: 100,
      clientY: 750,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    // Re-open library and try to load second.
    fireEvent.click(screen.getByRole("button", { name: "Plays" }));
    const openButtons = await screen.findAllByRole("button", { name: /Open play/ });
    fireEvent.click(openButtons[1]);

    expect(
      screen.getByRole("dialog", { name: "Load another play?" }),
    ).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it("displays the error message when Plays fails to load", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => url === "/api/me" && isGet(init) ? signedInMe() : undefined,
        (url, init) => (url === "/api/plays" && isGet(init) ? jsonResponse({ ok: false, error: "Failed to load plays" }, { status: 500 }) : undefined),
      ]),
    );

    render(<App />);
    await screen.findByText("Test");

    fireEvent.click(screen.getByRole("button", { name: "Plays" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Failed to load plays");
    });

    vi.unstubAllGlobals();
  });

  it("renders saved plays as cards with route previews, details hidden by default", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => url === "/api/me" && isGet(init) ? signedInMe() : undefined,
        (url, init) => (url === "/api/plays" && isGet(init)
          ? jsonResponse({
              ok: true,
              plays: [
                {
                  id: 1,
                  name: "Mesh",
                  description: "Quick crossing routes",
                  schemaVersion: 1,
                  playData: {
                    schemaVersion: 1,
                    play: { players: {}, routes: {}, metadata: { defaultDefenseId: "cover-1-normal" } },
                  },
                  createdAt: "2026-06-14T20:00:00.000Z",
                  updatedAt: "2026-06-14T20:00:00.000Z",
                },
                {
                  id: 2,
                  name: "",
                  description: null,
                  schemaVersion: 1,
                  playData: {
                    schemaVersion: 1,
                    play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } },
                  },
                  createdAt: "2026-06-14T20:00:00.000Z",
                  updatedAt: "2026-06-14T20:00:00.000Z",
                },
              ],
            })
          : undefined),
      ]),
    );

    render(<App />);
    await screen.findByText("Test");
    fireEvent.click(screen.getByRole("button", { name: "Plays" }));

    const cards = await screen.findAllByTestId("play-card");
    expect(cards).toHaveLength(2);
    // Details hidden by default: no card name text.
    expect(screen.queryByText("Mesh")).not.toBeInTheDocument();
    // Each card has the route preview SVG.
    cards.forEach((card) => {
      expect(card.querySelector(".play-card__preview-svg")).toBeInTheDocument();
    });

    // Toggle on, the name appears.
    fireEvent.click(screen.getByRole("checkbox", { name: "Show play details" }));
    expect(await screen.findByText("Mesh")).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it("opens the three-dot menu and triggers rename / delete", async () => {
    const fetchMock = vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
      const urlString = typeof url === "string" ? url : url.toString();
      if (urlString === "/api/me" && (!init?.method || init.method === "GET")) {
        return signedInMe();
      }
      if (urlString === "/api/plays" && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          ok: true,
          plays: [
            {
              id: 11,
              name: "Test play",
              description: null,
              schemaVersion: 1,
              playData: {
                schemaVersion: 1,
                play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } },
              },
              createdAt: "2026-06-14T20:00:00.000Z",
              updatedAt: "2026-06-14T20:00:00.000Z",
            },
          ],
        });
      }
      if (urlString === "/api/plays/11" && init?.method === "PUT") {
        return jsonResponse({
          ok: true,
          play: {
            id: 11,
            name: "Renamed play",
            description: "A new description",
            schemaVersion: 1,
            playData: { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } } },
            createdAt: "2026-06-14T20:00:00.000Z",
            updatedAt: "2026-06-14T20:00:00.000Z",
          },
        });
      }
      if (urlString === "/api/plays/11" && init?.method === "DELETE") {
        return jsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<App />);
    await screen.findByText("Test");
    fireEvent.click(screen.getByRole("button", { name: "Plays" }));

    await screen.findByTestId("play-card");
    const menuButton = screen.getByRole("button", { name: /Actions for play/ });
    fireEvent.click(menuButton);

    // Menu is open with all three actions.
    const rename = await screen.findByRole("menuitem", { name: "Rename" });
    const deleteItem = screen.getByRole("menuitem", { name: "Delete" });
    expect(rename).toBeInTheDocument();
    expect(deleteItem).toBeInTheDocument();

    // Rename opens the edit form and a submit calls PUT.
    fireEvent.click(rename);
    const nameInput = screen.getByLabelText("Play name") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "Renamed play" } });
    fireEvent.change(screen.getByLabelText("Play description"), {
      target: { value: "A new description" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/plays/11",
        expect.objectContaining({ method: "PUT" }),
      );
    });

    // After rename, the menu button is still in the DOM (still only one card).
    const menuButtonAfterRename = screen.getByRole("button", {
      name: /Actions for play/,
    });
    fireEvent.click(menuButtonAfterRename);
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/plays/11",
        expect.objectContaining({ method: "DELETE" }),
      );
    });

    vi.unstubAllGlobals();
  });

  it("shows shared play badges and gates viewer actions", async () => {
    const fetchMock = vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
      const urlString = typeof url === "string" ? url : url.toString();
      if (urlString === "/api/me" && isGet(init)) return signedInMe();
      if (urlString === "/api/plays" && isGet(init)) {
        return jsonResponse({
          ok: true,
          plays: [
            {
              id: 21,
              name: "Shared play",
              description: null,
              schemaVersion: 1,
              isStarred: false,
              playData: {
                schemaVersion: 1,
                play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } },
              },
              createdAt: "2026-06-14T20:00:00.000Z",
              updatedAt: "2026-06-14T20:00:00.000Z",
              access: {
                level: "viewer",
                isOwner: false,
                shareId: 3,
                permission: "viewer",
                owner: { id: 2, email: "owner@example.com", firstName: "Owner" },
                canView: true,
                canEdit: false,
                canDelete: false,
                canShare: false,
                canDuplicate: true,
                canExport: true,
                canLeave: true,
                canStar: false,
              },
            },
          ],
        });
      }
      if (urlString === "/api/plays/21/leave" && isPost(init)) return jsonResponse({ ok: true });
      throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<App />);
    await screen.findByText("Test");
    fireEvent.click(screen.getByRole("button", { name: "Plays" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Show play details" }));

    expect(await screen.findByText("Shared viewer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Star play Shared play" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Actions for play/ }));
    expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Share" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Duplicate" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Export" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Leave share" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/plays/21/leave",
        expect.objectContaining({ method: "POST" }),
      );
    });

    vi.unstubAllGlobals();
  });

  it("opens the three-dot menu and triggers duplicate", async () => {
    const fetchMock = vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
      const urlString = typeof url === "string" ? url : url.toString();
      if (urlString === "/api/me" && (!init?.method || init.method === "GET")) {
        return signedInMe();
      }
      if (urlString === "/api/plays" && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          ok: true,
          plays: [
            {
              id: 12,
              name: "Original",
              description: null,
              schemaVersion: 1,
              playData: {
                schemaVersion: 1,
                play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } },
              },
              createdAt: "2026-06-14T20:00:00.000Z",
              updatedAt: "2026-06-14T20:00:00.000Z",
            },
          ],
        });
      }
      if (urlString === "/api/plays/12/duplicate" && init?.method === "POST") {
        return jsonResponse({
          ok: true,
          play: {
            id: 13,
            name: "Original (copy)",
            description: null,
            schemaVersion: 1,
            playData: {
              schemaVersion: 1,
              play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } },
            },
            createdAt: "2026-06-14T20:00:00.000Z",
            updatedAt: "2026-06-14T20:00:00.000Z",
          },
        });
      }
      throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<App />);
    await screen.findByText("Test");
    fireEvent.click(screen.getByRole("button", { name: "Plays" }));

    await screen.findByTestId("play-card");
    fireEvent.click(screen.getByRole("button", { name: /Actions for play/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/plays/12/duplicate",
        expect.objectContaining({ method: "POST" }),
      );
    });

    // The duplicate card appears in the list, giving us two cards.
    const cards = await screen.findAllByTestId("play-card");
    expect(cards).toHaveLength(2);

    vi.unstubAllGlobals();
  });

  it("exports a saved play from the card menu", async () => {
    const createObjectURL = vi.fn(() => "blob:play-export");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
      const urlString = typeof url === "string" ? url : url.toString();
      if (urlString === "/api/me" && (!init?.method || init.method === "GET")) {
        return signedInMe();
      }
      if (urlString === "/api/plays" && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          ok: true,
          plays: [
            {
              id: 21,
              stableId: "play-stable-21",
              name: "Export Me",
              description: null,
              schemaVersion: 1,
              isStarred: false,
              playData: { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } } },
              createdAt: "2026-06-14T20:00:00.000Z",
              updatedAt: "2026-06-14T20:00:00.000Z",
            },
          ],
        });
      }
      if (urlString === "/api/plays/21/export" && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          kind: "flag-football-play",
          version: 1,
          exportedAt: "2026-06-29T00:00:00.000Z",
          play: {
            stableId: "play-stable-21",
            name: "Export Me",
            description: null,
            isStarred: false,
            schemaVersion: 1,
            playData: { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } } },
          },
        });
      }
      throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<App />);
    await screen.findByText("Test");
    fireEvent.click(screen.getByRole("button", { name: "Plays" }));
    await screen.findByTestId("play-card");
    fireEvent.click(screen.getByRole("button", { name: /Actions for play/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/plays/21/export", { credentials: "same-origin" });
    });
    expect(createObjectURL).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:play-export");

    vi.unstubAllGlobals();
  });

  it("imports a play only after each conflict has a chosen resolution", async () => {
    const envelope = {
      kind: "flag-football-play",
      version: 1,
      exportedAt: "2026-06-29T00:00:00.000Z",
      play: {
        stableId: "play-stable-31",
        name: "Imported Mesh",
        description: null,
        isStarred: true,
        schemaVersion: 1,
        playData: { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: null } } },
      },
    };
    let importBody: { resolutions?: Record<string, string> } | null = null;
    const fetchMock = vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
      const urlString = typeof url === "string" ? url : url.toString();
      if (urlString === "/api/me" && (!init?.method || init.method === "GET")) {
        return signedInMe();
      }
      if (urlString === "/api/plays" && (!init?.method || init.method === "GET")) {
        return jsonResponse({ ok: true, plays: [] });
      }
      if (urlString === "/api/plays/import/preview" && init?.method === "POST") {
        return jsonResponse({
          ok: true,
          item: { kind: "play", stableId: "play-stable-31", name: "Imported Mesh" },
          conflicts: [
            {
              kind: "play",
              stableId: "play-stable-31",
              name: "Imported Mesh",
              existing: {
                id: 31,
                stableId: "play-stable-31",
                name: "Existing Mesh",
                deleted: false,
                updatedAt: "2026-06-20T00:00:00.000Z",
              },
            },
          ],
        });
      }
      if (urlString === "/api/plays/import" && init?.method === "POST") {
        importBody = JSON.parse(String(init.body));
        return jsonResponse({
          ok: true,
          play: {
            id: 31,
            stableId: "play-stable-31",
            name: "Imported Mesh",
            description: null,
            schemaVersion: 1,
            isStarred: true,
            playData: envelope.play.playData,
            createdAt: "2026-06-29T00:00:00.000Z",
            updatedAt: "2026-06-29T00:00:00.000Z",
          },
        }, { status: 201 });
      }
      throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<App />);
    await screen.findByText("Test");
    fireEvent.click(screen.getByRole("button", { name: "Plays" }));
    await screen.findByText("No saved plays yet. Draw a play and click Save to get started.");

    const file = new File([JSON.stringify(envelope)], "mesh.ffplay.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("Choose play import file"), { target: { files: [file] } });

    const dialog = await screen.findByRole("dialog", { name: "Import play" });
    expect(within(dialog).getByRole("button", { name: "Import" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Overwrite/Restore" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    await waitFor(() => {
      expect(importBody?.resolutions).toEqual({ "play:play-stable-31": "overwrite" });
    });
    expect(await screen.findAllByTestId("play-card")).toHaveLength(1);

    vi.unstubAllGlobals();
  });
});
