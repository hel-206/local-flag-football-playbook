import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrganizationsScreen, VaultSwitcher, canCreatePlayInVault, canCreatePlaybookInVault, type Organization } from "./OrganizationsScreen";

describe("OrganizationsScreen", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/organizations" && init?.method === "POST") {
        return { ok: true, json: async () => ({ organization: { id: 2, name: "Munich Random Team" } }) };
      }
      if (url === "/api/organizations/2") {
        return { ok: true, json: async () => ({ organization: { name: "Munich Random Team" }, capability: { organizationRole: "owner", canManageOrganization: true }, teams: [] }) };
      }
      return { ok: true, json: async () => ({ organizations: [{ id: 1, name: "Personal Club", role: "owner" }] }) };
    }));
  });

  it("lists organizations and lets a signed-in user create one", async () => {
    render(<OrganizationsScreen />);
    expect(await screen.findByText("Personal Club")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("New organization"), { target: { value: "Munich Random Team" } });
    fireEvent.click(screen.getByRole("button", { name: "Create organization" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/organizations", expect.objectContaining({ method: "POST" })));
  });

  it("applies team role creation capabilities", () => {
    const organization: Organization = { id: 4, name: "Munich", role: "member" };
    expect(canCreatePlayInVault({ kind: "organization", organization, teamId: 1, teamRole: "playmaker" })).toBe(true);
    expect(canCreatePlaybookInVault({ kind: "organization", organization, teamId: 1, teamRole: "playmaker" })).toBe(false);
    expect(canCreatePlayInVault({ kind: "organization", organization, teamId: 1, teamRole: "viewer" })).toBe(false);
    expect(canCreatePlaybookInVault({ kind: "organization", organization, teamId: 1, teamRole: "admin" })).toBe(true);
  });

  it("preserves Personal as the default vault and selects an organization vault", async () => {
    const onChange = vi.fn();
    const organizations: Organization[] = [{ id: 3, name: "Munich Random Team", role: "admin" }];
    render(<VaultSwitcher vault={{ kind: "personal" }} organizations={organizations} onChange={onChange} />);
    expect(screen.getByLabelText("Vault")).toHaveValue("personal");
    fireEvent.change(screen.getByLabelText("Vault"), { target: { value: "3" } });
    expect(onChange).toHaveBeenCalledWith({ kind: "organization", organization: organizations[0], teamId: null, teamRole: null });
  });

  it("shows team management only after a team admin opens their own roster", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/organizations") return { ok: true, json: async () => ({ ok: true, organizations: [{ id: 7, name: "Munich", role: "member" }] }) };
      if (url === "/api/organizations/7") return { ok: true, json: async () => ({ ok: true, organization: { id: 7, name: "Munich", role: "member" }, capability: { organizationRole: "member", canManageOrganization: false }, teams: [{ id: 3, name: "Mixed 1", current_user_role: "admin" }, { id: 4, name: "Women", current_user_role: "viewer" }] }) };
      if (url === "/api/organizations/7/teams/3/members") return { ok: true, json: async () => ({ ok: true, members: [{ id: 9, email: "player@example.test", first_name: "Player", role: "viewer" }] }) };
      if (url === "/api/organizations/7/teams/3/invitations") return { ok: true, json: async () => ({ ok: true, invitations: [] }) };
      return { ok: true, json: async () => ({ ok: true }) };
    }));
    render(<OrganizationsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Munich member" }));
    const manager = await screen.findByText("Manage");
    expect(manager).toBeInTheDocument();
    fireEvent.click(manager);
    expect(await screen.findByText("player@example.test")).toBeInTheDocument();
  });

  it("lets an organization admin manage pending invitations and copy a new link", async () => {
    const clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: clipboardWrite },
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/organizations") {
        return { ok: true, json: async () => ({ ok: true, organizations: [{ id: 8, name: "Munich", role: "owner" }] }) };
      }
      if (url === "/api/organizations/8") {
        return { ok: true, json: async () => ({
          ok: true,
          organization: { id: 8, name: "Munich", role: "owner" },
          capability: { organizationRole: "owner", canManageOrganization: true },
          teams: [],
          members: [],
          invitations: [{ id: 12, invited_email: "coach@example.test", organization_role: "admin", teams: [{ id: 4, name: "Munich Mixed", role: "admin" }], expires_at: "2026-09-01T00:00:00.000Z" }],
        }) };
      }
      if (url === "/api/organizations/8/content") {
        return { ok: true, json: async () => ({ ok: true, plays: [{ id: 21, name: "Red Zone", owning_team_id: 4, viewer_team_ids: [] }], playbooks: [] }) };
      }
      if (url === "/api/organizations/8/invitations/12/regenerate" && init?.method === "POST") {
        return { ok: true, json: async () => ({ ok: true, invitation: { link: "http://example.test/organization-invite/new-token" } }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    }));

    render(<OrganizationsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Munich owner" }));
    const invitationSummary = await screen.findByText((_, element) => element?.tagName === "SUMMARY" && element.textContent === "Invitations 1");
    expect(invitationSummary.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(invitationSummary);
    expect(await screen.findByText(/coach@example\.test/)).toBeInTheDocument();
    expect(screen.getByText(/organization admin; Munich Mixed admin; expires/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    const copyButton = await screen.findByRole("button", { name: "Copy invitation link" });
    fireEvent.click(copyButton);
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith("http://example.test/organization-invite/new-token"));
  });

  it("uses a compact multi-team viewer picker and saves its selected team ids", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/organizations") return { ok: true, json: async () => ({ organizations: [{ id: 9, name: "Munich", role: "owner" }] }) };
      if (url === "/api/organizations/9") return { ok: true, json: async () => ({ organization: { id: 9, name: "Munich", role: "owner" }, capability: { organizationRole: "owner", canManageOrganization: true }, teams: [{ id: 1, name: "Mixed 1" }, { id: 2, name: "Women" }, { id: 3, name: "Youth" }], members: [], invitations: [] }) };
      if (url === "/api/organizations/9/content") return { ok: true, json: async () => ({ plays: [{ id: 5, name: "Red Zone", owning_team_id: 1, viewer_team_ids: [2] }], playbooks: [] }) };
      return { ok: true, json: async () => ({ ok: true }) };
    }));
    render(<OrganizationsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Munich owner" }));
    const picker = await screen.findByText((_, element) => element?.tagName === "SUMMARY" && element.textContent === "Viewer teams: Women");
    expect(picker.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(picker);
    fireEvent.click(screen.getByLabelText("Youth"));
    fireEvent.click(screen.getByRole("button", { name: "Save viewers" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/organizations/9/content/plays/5/viewer-teams", expect.objectContaining({ method: "PUT", body: JSON.stringify({ teamIds: [2, 3] }) })));
  });

  it("orders team actions as open, manage, then archive", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/organizations") return { ok: true, json: async () => ({ organizations: [{ id: 10, name: "Munich", role: "owner" }] }) };
      if (url === "/api/organizations/10") return { ok: true, json: async () => ({ organization: { id: 10, name: "Munich", role: "owner" }, capability: { organizationRole: "owner", canManageOrganization: true }, teams: [{ id: 1, name: "Mixed 1" }], members: [], invitations: [] }) };
      if (url === "/api/organizations/10/content") return { ok: true, json: async () => ({ plays: [], playbooks: [] }) };
      return { ok: true, json: async () => ({ ok: true, members: [], invitations: [] }) };
    }));
    render(<OrganizationsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Munich owner" }));
    const row = (await screen.findByText((_, element) => element?.tagName === "STRONG" && element.textContent === "Mixed 1")).closest("li")!;
    expect(Array.from(row.querySelectorAll("button, summary")).map((element) => element.textContent)).toEqual(["Open", "Manage", "Archive"]);
  });
});
