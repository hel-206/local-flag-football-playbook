import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
  (window.Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = vi.fn();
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

type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response> | undefined;

function buildFetch(handlers: FetchHandler[]): typeof fetch {
  return vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
    const urlString = typeof url === "string" ? url : url.toString();
    for (const handler of handlers) {
      const result = handler(urlString, init);
      if (result !== undefined) return await result;
    }
    throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
  }) as unknown as typeof fetch;
}

function signedInMe() {
  return jsonResponse({
    ok: true,
    user: {
      id: 1,
      email: "coach@example.com",
      firstName: "Coach",
      role: "user",
    },
  });
}

function samplePlayData(endX = 80) {
  return {
    schemaVersion: 1,
    play: {
      players: {
        X: {
          id: "X",
          label: "X",
          color: "#000",
          fill: "#fff",
          position: { x: 80, y: 799.4 },
          locked: false,
        },
      },
      routes: {
        X: { playerId: "X", segments: [{ start: { x: 80, y: 799.4 }, end: { x: endX, y: 600 } }] },
      },
      metadata: { defaultDefenseId: "cover-1-normal" },
    },
  };
}

function samplePlaybookData() {
  return {
    schemaVersion: 1,
    dimensions: { widthCm: 11.2, heightCm: 5.5 },
    layout: { rows: 2, columns: 4 },
    pageCount: 1,
    codeColors: ["Yellow", "Red", "Blue", "Green", "White"],
    codeStarts: { Yellow: 12, Red: 37, Blue: 3, Green: 58, White: 91 },
    slots: [
      {
        index: 0,
        sourcePlayId: 7,
        sourcePlayName: "Trips Right",
        customLabel: "Opener",
        playData: samplePlayData(),
      },
    ],
  };
}

function createAuthenticatedPlayResponse() {
  const basePlays = [
    {
      id: 7,
      name: "Trips Right",
      description: "",
      schemaVersion: 1,
      isStarred: false,
      playData: samplePlayData(),
      createdAt: "2026-06-14T20:00:00.000Z",
      updatedAt: "2026-06-14T20:00:00.000Z",
    },
    {
      id: 8,
      name: "Double Post",
      description: "",
      schemaVersion: 1,
      isStarred: true,
      playData: samplePlayData(),
      createdAt: "2026-06-14T20:00:00.000Z",
      updatedAt: "2026-06-14T20:00:00.000Z",
    },
  ];

  return {
    plays: [...basePlays],
    updateStarred: (id: number, isStarred: boolean) => {
      const play = basePlays.find((existing) => existing.id === id);
      if (play) play.isStarred = isStarred;
      return play;
    },
  };
}

describe("playbooks UI", () => {
  it("copies a personal playbook into the selected team vault with a POST", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", buildFetch([
      (url, init) => { requests.push({ url, init }); return url === "/api/me" && isGet(init) ? signedInMe() : undefined; },
      (url, init) => url === "/api/organizations" && isGet(init) ? jsonResponse({ ok: true, organizations: [{ id: 7, name: "Munich", role: "admin" }] }) : undefined,
      (url, init) => url === "/api/organizations/7" && isGet(init) ? jsonResponse({ ok: true, teams: [{ id: 3, name: "Mixed 1", current_user_role: "admin" }] }) : undefined,
      (url, init) => url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [{ id: 5, name: "Personal book", schemaVersion: 1, playbookData: samplePlaybookData(), access: { vault: "personal", canView: true, canEdit: true, canDelete: true, canShare: true, canDuplicate: true, canExport: true, canLeave: false, canStar: true, isOwner: true, level: "owner", owner: { id: 1, email: "coach@example.com", firstName: "Coach" } } }] }) : undefined,
      (url, init) => url.startsWith("/api/plays") && isGet(init) ? jsonResponse({ ok: true, plays: [] }) : undefined,
      (url, init) => url === "/api/playbooks" && isPost(init) ? jsonResponse({ ok: true, playbook: { id: 9, name: "Personal book", schemaVersion: 1, playbookData: samplePlaybookData(), access: { vault: "organization", organizationId: 7, owningTeamId: 3, canView: true, canEdit: true, isOwner: false } } }, { status: 201 }) : undefined,
    ]));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));
    await screen.findByText("Personal book");
    fireEvent.change(await screen.findByLabelText("Vault"), { target: { value: "7" } });
    fireEvent.change(await screen.findByLabelText("Team"), { target: { value: "3" } });
    fireEvent.click(await screen.findByRole("button", { name: "Save copy to active team" }));
    await waitFor(() => expect(requests.some(({ url, init }) => url === "/api/playbooks" && isPost(init))).toBe(true));
    const post = requests.find(({ url, init }) => url === "/api/playbooks" && isPost(init));
    expect(JSON.parse(String(post?.init?.body))).toEqual(expect.objectContaining({ organizationId: 7, owningTeamId: 3 }));
  });

  it("disables saving an organization playbook from another vault", async () => {
    vi.stubGlobal("fetch", buildFetch([
      (url, init) => url === "/api/me" && isGet(init) ? signedInMe() : undefined,
      (url, init) => url === "/api/organizations" && isGet(init) ? jsonResponse({ ok: true, organizations: [{ id: 7, name: "Munich", role: "admin" }] }) : undefined,
      (url, init) => url === "/api/organizations/7" && isGet(init) ? jsonResponse({ ok: true, teams: [{ id: 3, name: "Mixed 1", current_user_role: "admin" }] }) : undefined,
      (url, init) => url.startsWith("/api/playbooks") && isGet(init) ? jsonResponse({ ok: true, playbooks: [{ id: 5, name: "Org book", schemaVersion: 1, playbookData: samplePlaybookData(), access: { vault: "organization", organizationId: 7, owningTeamId: 3, canView: true, canEdit: true, canDelete: false, canShare: false, canDuplicate: false, canExport: false, canLeave: false, canStar: false, isOwner: false, level: "owner", owner: { id: 0, email: "organization", firstName: "Organization" } } }] }) : undefined,
      (url, init) => url.startsWith("/api/plays") && isGet(init) ? jsonResponse({ ok: true, plays: [] }) : undefined,
    ]));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));
    await screen.findByText("Org book");
    fireEvent.change(await screen.findByLabelText("Vault"), { target: { value: "7" } });
    fireEvent.change(await screen.findByLabelText("Team"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Vault"), { target: { value: "personal" } });
    expect(screen.getByRole("button", { name: "Save playbook" })).toBeDisabled();
  });

  it("keeps the blank playbook builder read-only for a team viewer", async () => {
    vi.stubGlobal("fetch", buildFetch([
      (url, init) => url === "/api/me" && isGet(init) ? signedInMe() : undefined,
      (url, init) => url === "/api/organizations" && isGet(init) ? jsonResponse({ ok: true, organizations: [{ id: 7, name: "Munich", role: "member" }] }) : undefined,
      (url, init) => url === "/api/organizations/7" && isGet(init) ? jsonResponse({ ok: true, teams: [{ id: 3, name: "Mixed 1", current_user_role: "viewer" }] }) : undefined,
      (url, init) => url.startsWith("/api/playbooks") && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined,
      (url, init) => url.startsWith("/api/plays") && isGet(init) ? jsonResponse({ ok: true, plays: [] }) : undefined,
    ]));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));
    fireEvent.change(await screen.findByLabelText("Vault"), { target: { value: "7" } });
    fireEvent.change(await screen.findByLabelText("Team"), { target: { value: "3" } });
    expect(screen.getByLabelText("Playbook name")).toBeDisabled();
    expect(screen.getByLabelText("Pages")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add play" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save playbook" })).toBeDisabled();
  });

  it("adds Playbooks navigation and shows the signed-out empty state", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([(url, init) => (url === "/api/me" && isGet(init) ? jsonResponse({ ok: true, user: null }) : undefined)]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    expect(screen.getByRole("main", { name: "Playbooks screen" })).toBeInTheDocument();
    expect(screen.getByText("Sign up or log in from the sidebar to build printable wrist-coach pages.")).toBeInTheDocument();
  });

  it("collapses and restores the playbook setup controls", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: [],
              })
            : undefined,
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    const hideSetup = await screen.findByRole("button", { name: "Hide setup" });
    expect(hideSetup).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Playbook name")).toHaveValue("Big Bowl");

    fireEvent.click(hideSetup);

    const showSetup = screen.getByRole("button", { name: "Show setup" });
    expect(showSetup).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Playbook name")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select page 1 slot 1" })).toBeInTheDocument();

    fireEvent.click(showSetup);

    expect(screen.getByRole("button", { name: "Hide setup" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Playbook name")).toHaveValue("Big Bowl");
  });

  it("shows shared playbooks as read-only for viewers", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) =>
          url === "/api/playbooks" && isGet(init)
            ? jsonResponse({
                ok: true,
                playbooks: [
                  {
                    id: 9,
                    stableId: "book-stable-9",
                    name: "Shared Book",
                    schemaVersion: 1,
                    playbookData: samplePlaybookData(),
                    createdAt: "2026-06-14T20:00:00.000Z",
                    updatedAt: "2026-06-14T20:00:00.000Z",
                    access: {
                      level: "viewer",
                      isOwner: false,
                      shareId: 2,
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
              })
            : undefined,
        (url, init) => (url === "/api/plays" && isGet(init) ? jsonResponse({ ok: true, plays: [] }) : undefined),
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    expect(await screen.findAllByText("Shared viewer")).not.toHaveLength(0);
    expect(screen.getByText("This shared playbook is read-only. Duplicate it to make your own copy.")).toBeInTheDocument();
    expect(screen.getByLabelText("Playbook name")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save playbook" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Share" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Leave share" })).toBeInTheDocument();
  });

  it("lets page count be cleared while editing before entering a new value", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: [],
              })
            : undefined,
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    const pages = await screen.findByLabelText("Pages");
    fireEvent.change(pages, { target: { value: "" } });
    expect(pages).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Page 2" })).not.toBeInTheDocument();

    fireEvent.change(pages, { target: { value: "3" } });
    expect(pages).toHaveValue("3");
    expect(screen.getByRole("button", { name: "Page 3" })).toBeInTheDocument();

    fireEvent.change(pages, { target: { value: "99" } });
    expect(pages).toHaveValue("10");
  });

  it("assigns a saved play snapshot to a slot and saves the playbook", async () => {
    const originalPlayData = samplePlayData(80);
    let saveBody: { name: string; playbookData: { slots: Array<{ playData: unknown; sourcePlayId: number | null }> } } | null = null;

    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: [
                  {
                    id: 7,
                    name: "Trips Right",
                    description: "",
                    schemaVersion: 1,
                    playData: originalPlayData,
                    createdAt: "2026-06-14T20:00:00.000Z",
                    updatedAt: "2026-06-14T20:00:00.000Z",
                  },
                ],
              })
            : undefined,
        (url, init) => {
          if (url === "/api/playbooks" && isPost(init)) {
            saveBody = JSON.parse(String(init?.body));
            return jsonResponse({
              ok: true,
              playbook: {
                id: 3,
                name: saveBody?.name,
                schemaVersion: 1,
                playbookData: saveBody?.playbookData,
                createdAt: "2026-06-14T20:00:00.000Z",
                updatedAt: "2026-06-14T20:00:00.000Z",
              },
            }, { status: 201 });
          }
          return undefined;
        },
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    expect(screen.getByRole("button", { name: "How slot assignment works" })).toBeInTheDocument();
    expect(
      screen.getByText("Select a slot first, then choose a play. Click Add play or another slot to save that play to the selected slot."),
    ).toBeInTheDocument();
    await screen.findByRole("button", { name: "Select play Trips Right" });
    expect(screen.queryByText("Trips Right")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Show play details in playbook library"));
    expect(screen.getByText("Trips Right")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Select play Trips Right" }));
    fireEvent.click(screen.getByRole("button", { name: "Add play" }));
    fireEvent.change(screen.getByLabelText("Custom slot label"), { target: { value: "Opener" } });
    fireEvent.click(screen.getByRole("button", { name: "Save playbook" }));

    await waitFor(() => {
      expect(saveBody?.name).toBe("Big Bowl");
    });
    expect(JSON.parse(JSON.stringify(saveBody)).playbookData.slots[0].sourcePlayId).toBe(7);
    expect(JSON.parse(JSON.stringify(saveBody)).playbookData.slots[0].playData).toEqual(originalPlayData);
    expect(screen.getByText("Big Bowl pg1")).toBeInTheDocument();
    expect(screen.getAllByText("12").length).toBeGreaterThan(0);
    expect(screen.queryByText("Y12")).not.toBeInTheDocument();
    expect(screen.getByText("Opener")).toBeInTheDocument();
  });

  it("commits the selected play to the active slot before moving to another slot", async () => {
    let saveBody: { playbookData: { slots: Array<{ sourcePlayId: number | null }> } } | null = null;

    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: [
                  {
                    id: 7,
                    name: "Trips Right",
                    description: "",
                    schemaVersion: 1,
                    playData: samplePlayData(),
                    createdAt: "2026-06-14T20:00:00.000Z",
                    updatedAt: "2026-06-14T20:00:00.000Z",
                  },
                ],
              })
            : undefined,
        (url, init) => {
          if (url === "/api/playbooks" && isPost(init)) {
            saveBody = JSON.parse(String(init?.body));
            return jsonResponse({
              ok: true,
              playbook: {
                id: 3,
                name: "Big Bowl",
                schemaVersion: 1,
                playbookData: saveBody?.playbookData,
                createdAt: "2026-06-14T20:00:00.000Z",
                updatedAt: "2026-06-14T20:00:00.000Z",
              },
            }, { status: 201 });
          }
          return undefined;
        },
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    fireEvent.click(await screen.findByRole("button", { name: "Select play Trips Right" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Save Trips Right to selected slot and select page 1 slot 2" }),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Add play" })).toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Save playbook" }));

    await waitFor(() => expect(JSON.parse(JSON.stringify(saveBody)).playbookData.slots[0].sourcePlayId).toBe(7));
    expect(JSON.parse(JSON.stringify(saveBody)).playbookData.slots[1].sourcePlayId).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Select play Trips Right" }));
    fireEvent.click(screen.getByRole("button", { name: "Add play" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add play" })).toBeDisabled());
  });

  it("still shows available plays when the playbooks list endpoint is missing", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) =>
          url === "/api/playbooks" && isGet(init)
            ? jsonResponse({ ok: false, error: "Not found" }, { status: 404 })
            : undefined,
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: [
                  {
                    id: 7,
                    name: "Trips Right",
                    description: "",
                    schemaVersion: 1,
                    playData: samplePlayData(),
                    createdAt: "2026-06-14T20:00:00.000Z",
                    updatedAt: "2026-06-14T20:00:00.000Z",
                  },
                ],
              })
            : undefined,
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    expect(await screen.findByRole("button", { name: "Select play Trips Right" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Not found")).not.toBeInTheDocument();
  });

  it("warns but does not block duplicate saved-play placement", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: [
                  {
                    id: 7,
                    name: "Trips Right",
                    description: "",
                    schemaVersion: 1,
                    playData: samplePlayData(),
                    createdAt: "2026-06-14T20:00:00.000Z",
                    updatedAt: "2026-06-14T20:00:00.000Z",
                  },
                ],
              })
            : undefined,
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));
    await screen.findByRole("button", { name: "Select play Trips Right" });

    fireEvent.click(screen.getByRole("button", { name: "Select play Trips Right" }));
    fireEvent.click(screen.getByRole("button", { name: "Add play" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add play" })).toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Select page 1 slot 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Select play Trips Right" }));
    fireEvent.click(screen.getByRole("button", { name: "Add play" }));

    expect(screen.getByText("This play is used more than once.")).toBeInTheDocument();
    expect(screen.getByText("Already used in this playbook")).toBeInTheDocument();
  });

  it("stars an available play and reflects starred state in the list", async () => {
    const state = createAuthenticatedPlayResponse();

    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: state.plays,
              })
            : undefined,
        (url, init) => {
          const starredPlayMatch = /^\/api\/plays\/(\d+)$/.exec(url);
          if (starredPlayMatch && isPut(init)) {
            const id = Number(starredPlayMatch[1]);
            const body = init?.body ? (JSON.parse(init.body as string) as { isStarred?: boolean }) : {};
            const updated = state.updateStarred(id, !!body.isStarred);
            if (!updated) return jsonResponse({ ok: false, error: "Not found" }, { status: 404 });
            return jsonResponse({ ok: true, play: updated });
          }
          return undefined;
        },
      ]),
    );

    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    const starButton = await screen.findByRole("button", { name: "Star play Trips Right" });
    fireEvent.click(starButton);

    expect(window.fetch).toHaveBeenCalledWith(
      "/api/plays/7",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ isStarred: true }),
      }),
    );
    expect(await screen.findByRole("button", { name: "Unstar play Trips Right" })).toBeInTheDocument();
  });

  it("filters available plays by starred and removes cards after unstar", async () => {
    const state = createAuthenticatedPlayResponse();

    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: state.plays,
              })
            : undefined,
        (url, init) => {
          const starredPlayMatch = /^\/api\/plays\/(\d+)$/.exec(url);
          if (starredPlayMatch && isPut(init)) {
            const id = Number(starredPlayMatch[1]);
            const body = init?.body ? (JSON.parse(init.body as string) as { isStarred?: boolean }) : {};
            const updated = state.updateStarred(id, !!body.isStarred);
            if (!updated) return jsonResponse({ ok: false, error: "Not found" }, { status: 404 });
            return jsonResponse({ ok: true, play: updated });
          }
          return undefined;
        },
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    fireEvent.click(await screen.findByLabelText("Show starred only"));

    expect(await screen.findByRole("button", { name: "Unstar play Double Post" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Star play Trips Right" })).not.toBeInTheDocument();

    const unstar = await screen.findByRole("button", { name: "Unstar play Double Post" });
    fireEvent.click(unstar);

    expect(await screen.findByText("No starred plays yet. Star plays from this screen so they appear here.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Unstar play Double Post" })).not.toBeInTheDocument();
  });

  it("keeps the slot picker scoped to the selected page", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: [
                  {
                    id: 7,
                    name: "Trips Right",
                    description: "",
                    schemaVersion: 1,
                    playData: samplePlayData(),
                    createdAt: "2026-06-14T20:00:00.000Z",
                    updatedAt: "2026-06-14T20:00:00.000Z",
                  },
                ],
              })
            : undefined,
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));

    const pages = await screen.findByLabelText("Pages");
    fireEvent.change(pages, { target: { value: "2" } });
    fireEvent.blur(pages);
    expect(screen.getByRole("button", { name: "Select page 1 slot 8" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Select slot 9" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    expect(screen.getByRole("button", { name: "Select page 2 slot 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select page 2 slot 8" })).toBeInTheDocument();
  });

  it("opens an enlarged scrollable preview from a playbook page", async () => {
    vi.stubGlobal(
      "fetch",
      buildFetch([
        (url, init) => (url === "/api/me" && isGet(init) ? signedInMe() : undefined),
        (url, init) => (url === "/api/playbooks" && isGet(init) ? jsonResponse({ ok: true, playbooks: [] }) : undefined),
        (url, init) =>
          url === "/api/plays" && isGet(init)
            ? jsonResponse({
                ok: true,
                plays: [],
              })
            : undefined,
      ]),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));
    const pages = await screen.findByLabelText("Pages");
    fireEvent.change(pages, { target: { value: "3" } });
    fireEvent.blur(pages);
    fireEvent.click(screen.getByRole("button", { name: "Enlarge Big Bowl page 2" }));

    const dialog = screen.getByRole("dialog", { name: "Enlarged playbook preview" });
    expect(within(dialog).getByText("Big Bowl pg1")).toBeInTheDocument();
    expect(within(dialog).getByText("Big Bowl pg2")).toBeInTheDocument();
    expect(within(dialog).getByText("Big Bowl pg3")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Enlarged playbook preview" })).not.toBeInTheDocument();
  });

  it("requires an explicit snapshot choice before exporting a playbook", async () => {
    const createObjectURL = vi.fn(() => "blob:playbook-export");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
      const urlString = typeof url === "string" ? url : url.toString();
      if (urlString === "/api/me" && (!init?.method || init.method === "GET")) return signedInMe();
      if (urlString === "/api/playbooks" && isGet(init)) {
        return jsonResponse({
          ok: true,
          playbooks: [
            {
              id: 5,
              stableId: "book-stable-5",
              name: "Call Sheet",
              schemaVersion: 1,
              playbookData: samplePlaybookData(),
              createdAt: "2026-06-14T20:00:00.000Z",
              updatedAt: "2026-06-14T20:00:00.000Z",
            },
          ],
        });
      }
      if (urlString === "/api/plays" && isGet(init)) return jsonResponse({ ok: true, plays: [] });
      if (urlString === "/api/playbooks/5/export?snapshotMode=stored" && isGet(init)) {
        return jsonResponse({
          kind: "flag-football-playbook",
          version: 1,
          exportedAt: "2026-06-29T00:00:00.000Z",
          snapshotMode: "stored",
          playbook: {
            stableId: "book-stable-5",
            name: "Call Sheet",
            schemaVersion: 1,
            playbookData: samplePlaybookData(),
          },
          plays: [],
          slotSources: [],
        });
      }
      throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));
    await screen.findByText("Call Sheet");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    const dialog = screen.getByRole("dialog", { name: "Export playbook" });
    expect(within(dialog).getByRole("button", { name: "Export" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Preserve snapshots" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Export" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/playbooks/5/export?snapshotMode=stored", { credentials: "same-origin" });
    });
    expect(createObjectURL).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:playbook-export");
  });

  it("imports a playbook after resolving playbook and play conflicts", async () => {
    const envelope = {
      kind: "flag-football-playbook",
      version: 1,
      exportedAt: "2026-06-29T00:00:00.000Z",
      snapshotMode: "stored",
      playbook: {
        stableId: "book-stable-9",
        name: "Imported Book",
        schemaVersion: 1,
        playbookData: samplePlaybookData(),
      },
      plays: [
        {
          stableId: "play-stable-9",
          name: "Trips Right",
          description: null,
          isStarred: false,
          schemaVersion: 1,
          playData: samplePlayData(),
        },
      ],
      slotSources: [{ slotIndex: 0, playStableId: "play-stable-9" }],
    };
    let imported = false;
    let importBody: { resolutions?: Record<string, string> } | null = null;
    const fetchMock = vi.fn(async (url: string | Request | URL, init?: RequestInit) => {
      const urlString = typeof url === "string" ? url : url.toString();
      if (urlString === "/api/me" && (!init?.method || init.method === "GET")) return signedInMe();
      if (urlString === "/api/playbooks" && isGet(init)) return jsonResponse({ ok: true, playbooks: [] });
      if (urlString === "/api/plays" && isGet(init)) {
        return jsonResponse({
          ok: true,
          plays: imported
            ? [{
                id: 44,
                stableId: "copy-stable-44",
                name: "Trips Right",
                description: null,
                schemaVersion: 1,
                isStarred: false,
                playData: samplePlayData(),
                createdAt: "2026-06-29T00:00:00.000Z",
                updatedAt: "2026-06-29T00:00:00.000Z",
              }]
            : [],
        });
      }
      if (urlString === "/api/playbooks/import/preview" && init?.method === "POST") {
        return jsonResponse({
          ok: true,
          item: { kind: "playbook", stableId: "book-stable-9", name: "Imported Book" },
          conflicts: [
            {
              kind: "playbook",
              stableId: "book-stable-9",
              name: "Imported Book",
              existing: {
                id: 9,
                stableId: "book-stable-9",
                name: "Existing Book",
                deleted: true,
                updatedAt: "2026-06-20T00:00:00.000Z",
              },
            },
            {
              kind: "play",
              stableId: "play-stable-9",
              name: "Trips Right",
              existing: {
                id: 33,
                stableId: "play-stable-9",
                name: "Existing Trips",
                deleted: false,
                updatedAt: "2026-06-20T00:00:00.000Z",
              },
            },
          ],
        });
      }
      if (urlString === "/api/playbooks/import" && init?.method === "POST") {
        importBody = JSON.parse(String(init.body));
        imported = true;
        return jsonResponse({
          ok: true,
          playbook: {
            id: 9,
            stableId: "book-stable-9",
            name: "Imported Book",
            schemaVersion: 1,
            playbookData: {
              ...samplePlaybookData(),
              slots: [{ ...samplePlaybookData().slots[0], sourcePlayId: 44 }],
            },
            createdAt: "2026-06-29T00:00:00.000Z",
            updatedAt: "2026-06-29T00:00:00.000Z",
          },
        }, { status: 201 });
      }
      throw new Error(`Unexpected fetch: ${urlString} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Playbooks" }));
    await screen.findByText("No playbooks yet.");

    const file = new File([JSON.stringify(envelope)], "book.ffplaybook.json", { type: "application/json" });
    fireEvent.change(screen.getByLabelText("Choose playbook import file"), { target: { files: [file] } });

    const dialog = await screen.findByRole("dialog", { name: "Import playbook" });
    expect(within(dialog).getByRole("button", { name: "Import" })).toBeDisabled();
    const overwriteButtons = within(dialog).getAllByRole("button", { name: "Overwrite/Restore" });
    const copyButtons = within(dialog).getAllByRole("button", { name: "Create copy" });
    fireEvent.click(overwriteButtons[0]);
    fireEvent.click(copyButtons[1]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));

    await waitFor(() => {
      expect(importBody?.resolutions).toEqual({
        "playbook:book-stable-9": "overwrite",
        "play:play-stable-9": "copy",
      });
    });
    expect(await screen.findByText("Imported Book")).toBeInTheDocument();
  });
});
