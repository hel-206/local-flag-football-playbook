import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigurationScreen } from "./ConfigurationScreen";
import { DEFAULT_PLAYER_CONFIG, DEFAULT_PLAYER_CONFIG_EXTRAS } from "./playerConfig";

const mockInitialConfig = {
  players: DEFAULT_PLAYER_CONFIG,
  extras: DEFAULT_PLAYER_CONFIG_EXTRAS,
};

const mockUser = {
  id: 1,
  email: "test@example.com",
  firstName: "Test",
  role: "user",
};

describe("ConfigurationScreen", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });
  it("renders a signed-out message when no user is provided", () => {
    render(
      <ConfigurationScreen
        user={null}
        initialConfig={mockInitialConfig}
        onConfigChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Configuration")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Sign up or log in from the sidebar to customize player labels and colors./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View the project source code" })).not.toBeInTheDocument();
  });

  it("renders position selector buttons and a preview for a signed-in user", () => {
    render(
      <ConfigurationScreen
        user={mockUser}
        initialConfig={mockInitialConfig}
        onConfigChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("tab", { name: "Configure X" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Configure Y" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Configure C" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Configure Z" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Configure Q" })).toBeInTheDocument();
    expect(screen.getByLabelText("X label")).toBeInTheDocument();
    expect(screen.getByText("Save configuration")).toBeInTheDocument();
  });

  it("switches to the selected position's editor", async () => {
    const user = userEvent.setup();
    render(
      <ConfigurationScreen
        user={mockUser}
        initialConfig={mockInitialConfig}
        onConfigChange={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Configure Z" }));
    expect(screen.getByLabelText("Z label")).toBeInTheDocument();
    expect(screen.queryByLabelText("X label")).not.toBeInTheDocument();
  });

  it("allows editing a player label", async () => {
    const user = userEvent.setup();
    render(
      <ConfigurationScreen
        user={mockUser}
        initialConfig={mockInitialConfig}
        onConfigChange={vi.fn()}
      />,
    );

    const xInput = screen.getByLabelText("X label");
    await user.clear(xInput);
    await user.type(xInput, "Alpha");

    expect(screen.getByLabelText("X label")).toHaveValue("Alpha");
  });

  it("shows the source code link only to an admin when configured", () => {
    vi.stubEnv("VITE_SOURCE_URL", "https://example.test/source");
    const adminUser = { ...mockUser, role: "admin" as const };

    render(
      <ConfigurationScreen
        user={adminUser}
        initialConfig={mockInitialConfig}
        onConfigChange={vi.fn()}
      />,
    );

    const link = screen.getByRole("link", { name: "View the project source code" });
    expect(link).toHaveAttribute("href", "https://example.test/source");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
  });

  it("does not show the source code link to an ordinary user", () => {
    vi.stubEnv("VITE_SOURCE_URL", "https://example.test/source");

    render(
      <ConfigurationScreen
        user={mockUser}
        initialConfig={mockInitialConfig}
        onConfigChange={vi.fn()}
      />,
    );

    expect(screen.queryByRole("link", { name: "View the project source code" })).not.toBeInTheDocument();
  });
});
