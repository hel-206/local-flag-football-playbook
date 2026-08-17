import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

beforeEach(() => {
  // jsdom does not implement SVG CTM methods or DOMPoint, so force the fallback
  // coordinate path in App.tsx's toFieldPoint helper.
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
  (window.Element.prototype as unknown as { setPointerCapture: (pointerId: number) => void }).setPointerCapture =
    vi.fn();
});

function mockTabletViewport() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(max-width: 1024px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

function mockStackedEditorViewport() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches:
        query === "(max-width: 1024px)" || query === "(max-width: 900px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

describe("play simulation interface", () => {
  it("does not show the old Reset button in save and load", () => {
    render(<App />);

    expect(screen.queryByRole("button", { name: "Reset" })).not.toBeInTheDocument();
  });

  it("declutters the save panel by hiding the step number, heading, and subtext", () => {
    const { container } = render(<App />);

    expect(container.querySelector(".save-panel .step-number")).not.toBeInTheDocument();
    expect(screen.queryByText("Save & load")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save As" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear all" })).toBeInTheDocument();
  });

  it("keeps the defense overlay off by default", () => {
    const { container } = render(<App />);

    expect(screen.getByLabelText("Show defense overlay")).not.toBeChecked();
    expect(container.querySelectorAll(".coverage-zones rect")).toHaveLength(0);
    expect(screen.queryByLabelText("LC defender")).not.toBeInTheDocument();
  });

  it("switches to a PAT field and exposes 1PT/2PT setup controls", () => {
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "PAT" }));

    const fieldImage = container.querySelector(".play-field image");
    expect(fieldImage?.getAttribute("href")).toBe("/field-redzone.svg");
    expect(screen.getByRole("button", { name: "1PT" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "2PT" })).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: "2PT" }));

    expect(screen.getByRole("button", { name: "2PT" })).toHaveAttribute("aria-pressed", "true");
  });

  it("moves route edit actions under the field in stacked editor layouts", () => {
    mockStackedEditorViewport();
    const { container } = render(<App />);

    const underFieldActions = container.querySelector(".route-edit-actions--under-field");
    const fieldFrame = container.querySelector(".field-frame");

    expect(underFieldActions).toBeInTheDocument();
    expect(underFieldActions?.closest(".field-column")).toBeInTheDocument();
    expect(underFieldActions?.textContent).toContain("Undo");
    expect(underFieldActions?.textContent).toContain("Cancel");
    expect(underFieldActions?.textContent).toContain("Accept");
    expect(underFieldActions?.textContent).toContain("Curve");
    expect(underFieldActions?.textContent).toContain("Clear");
    expect(screen.getByRole("button", { name: "Accept route" })).toBeDisabled();
    expect(
      fieldFrame && underFieldActions
        ? fieldFrame.compareDocumentPosition(underFieldActions) &
            Node.DOCUMENT_POSITION_FOLLOWING
        : 0,
    ).toBeTruthy();
  });

  it("resets drafted routes when switching field type", () => {
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });

    expect(document.querySelectorAll("path.route-segment.draft-route").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "PAT" }));

    expect(document.querySelectorAll("path.route-segment")).toHaveLength(0);
    expect(screen.getByText("No active route")).toBeInTheDocument();
  });

  it("locks shift-clicked route points to 45-degree increments", () => {
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    const field = screen.getByRole("img", { name: "Football field" });
    fireEvent(
      field,
      new MouseEvent("pointerdown", {
        bubbles: true,
        clientX: 140,
        clientY: 650,
        shiftKey: true,
      }),
    );
    fireEvent(
      field,
      new MouseEvent("pointerdown", {
        bubbles: true,
        clientX: 240,
        clientY: 640,
        shiftKey: true,
      }),
    );

    const segments = Array.from(
      document.querySelectorAll("path.route-segment.draft-route"),
    ).map((path) => path.getAttribute("d")!.match(/-?\d+(?:\.\d+)?/g)!.map(Number));

    expect(segments).toHaveLength(2);
    expect(segments[0][0]).toBeCloseTo(80);
    expect(segments[0][2]).toBeCloseTo(80);
    expect(segments[1][0]).toBeCloseTo(segments[0][2]);
    expect(segments[1][1]).toBeCloseTo(segments[0][3]);
    expect(segments[1][3]).toBeCloseTo(segments[1][1]);
  });

  it("auto-locks near-straight route points on tablet-sized screens", () => {
    mockTabletViewport();
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent(
      screen.getByRole("img", { name: "Football field" }),
      new MouseEvent("pointerdown", {
        bubbles: true,
        clientX: 104,
        clientY: 601,
      }),
    );

    const path = document.querySelector("path.route-segment.draft-route");
    const points = path?.getAttribute("d")?.match(/-?\d+(?:\.\d+)?/g)?.map(Number);

    expect(points).toBeDefined();
    expect(points![0]).toBeCloseTo(80);
    expect(points![2]).toBeCloseTo(80);
  });

  it("enables 2+ QB strategy after choosing a receiver snap", () => {
    render(<App />);

    expect(screen.getByLabelText("Snap to")).toHaveValue("Q");
    expect(screen.getByRole("button", { name: "Blitz Main QB" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Snap to"), {
      target: { value: "Y" },
    });

    expect(screen.getByRole("button", { name: "Blitz Main QB" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Blitz Main QB" }));
    expect(screen.getByRole("button", { name: "Blitz Main QB" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows a live pre-snap defense overlay while route editing stays available", () => {
    const { container } = render(<App />);

    fireEvent.click(screen.getByLabelText("Show defense overlay"));

    expect(screen.getByLabelText("Show defense overlay")).toBeChecked();
    expect(screen.getByText("Cover 1 Normal shell")).toBeInTheDocument();
    expect(screen.getByLabelText("LC defender")).toBeInTheDocument();
    expect(container.querySelectorAll(".coverage-zones rect").length).toBeGreaterThan(0);
    expect(container.querySelectorAll(".zone-assignment-markers line")).toHaveLength(4);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });

    expect(screen.getByText("Editing X route")).toBeInTheDocument();
    expect(document.querySelectorAll("path.route-segment.draft-route").length).toBeGreaterThan(0);
  });

  it("recomputes the pre-snap defense overlay when an offensive player moves", () => {
    render(<App />);

    fireEvent.click(screen.getByLabelText("Show defense overlay"));
    const defender = screen.getByLabelText("LC defender");
    const originalTransform = defender.getAttribute("transform");

    const player = screen.getByLabelText("X offensive player");
    fireEvent.pointerDown(player, {
      clientX: 80,
      clientY: 799,
      pointerId: 1,
    });
    fireEvent.pointerMove(player, {
      clientX: 280,
      clientY: 799,
      pointerId: 1,
    });
    fireEvent.pointerUp(player, {
      clientX: 280,
      clientY: 799,
      pointerId: 1,
    });

    expect(defender.getAttribute("transform")).not.toBe(originalTransform);
  });

  it("starts the simulation immediately from the editor", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));
    expect(screen.getAllByText("Step 1 · 0 yards")[0]).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.getByLabelText("LC defender")).toBeInTheDocument();
  });

  it("copies simulation debugging info with frame trace data", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy debugging info" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const debugInfo = JSON.parse(writeText.mock.calls[0][0]);

    expect(debugInfo.source).toBe("flag-football-playbook.simulation-debug");
    expect(debugInfo.schemaVersion).toBe(1);
    expect(debugInfo.simulation.defenseId).toBe("cover-1-normal");
    expect(debugInfo.simulation.frameCount).toBeGreaterThan(0);
    expect(debugInfo.editor.setup.snapRecipient).toBe("Q");
    expect(debugInfo.frames[0].offense.X).toEqual(expect.objectContaining({ x: expect.any(Number) }));
    expect(debugInfo.frames[0].ball).toEqual(expect.objectContaining({ x: expect.any(Number) }));
    expect(debugInfo.frames[0].defenders.LC).toEqual(
      expect.objectContaining({
        assignment: expect.any(Array),
        position: expect.objectContaining({ x: expect.any(Number) }),
      }),
    );
    expect(screen.getByText("Debugging info copied.")).toBeInTheDocument();
  });

  it("falls back when the async clipboard API is blocked", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("blocked"));
    const execCommand = vi.fn(() => true);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execCommand,
    });

    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy debugging info" }));

    await waitFor(() => expect(execCommand).toHaveBeenCalledWith("copy"));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Debugging info copied.")).toBeInTheDocument();
  });

  it("shows the debug payload when clipboard copying is unavailable", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("blocked"));
    const execCommand = vi.fn(() => false);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: execCommand,
    });

    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy debugging info" }));

    await screen.findByText("Could not copy automatically. Select the debugging info below.");
    const payload = screen.getByLabelText("Simulation debugging info") as HTMLTextAreaElement;
    const debugInfo = JSON.parse(payload.value);
    expect(debugInfo.source).toBe("flag-football-playbook.simulation-debug");
    expect(debugInfo.frames[0].defenders.LC.assignment).toEqual(expect.any(Array));
  });

  it("shows the football marker during normal-play simulation", () => {
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    expect(container.querySelector(".football-dot")).toBeInTheDocument();
  });

  it("highlights the active base defense in simulation mode", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    const cover1 = screen.getByRole("button", { name: "Cover 1" });
    const cover2 = screen.getByRole("button", { name: "Cover 2" });
    const cover3 = screen.getByRole("button", { name: "Cover 3" });
    const man = screen.getByRole("button", { name: "Man" });
    let defenseVariant = screen.getByLabelText("Defense variant");
    const normal = within(defenseVariant).getByRole("button", { name: "Normal" });
    expect(cover1).toHaveClass("active");
    expect(cover1).toHaveAttribute("aria-pressed", "true");
    expect(cover2).not.toHaveClass("active");
    expect(screen.queryByRole("button", { name: "Invert" })).not.toBeInTheDocument();
    expect(normal).toHaveClass("active");
    expect(cover3).not.toHaveClass("active");
    expect(man).not.toHaveClass("active");

    fireEvent.click(cover2);

    defenseVariant = screen.getByLabelText("Defense variant");
    const cover2Normal = within(defenseVariant).getByRole("button", { name: "Normal" });
    const cover2Invert = within(defenseVariant).getByRole("button", { name: "Invert" });
    const cover2InvertStrong = within(defenseVariant).getByRole("button", {
      name: "Invert Strong",
    });
    const cover2InvertWeak = within(defenseVariant).getByRole("button", {
      name: "Invert Weak",
    });
    expect(cover1).not.toHaveClass("active");
    expect(cover1).toHaveAttribute("aria-pressed", "false");
    expect(cover2).toHaveClass("active");
    expect(cover2).toHaveAttribute("aria-pressed", "true");
    expect(cover2Normal).toHaveClass("active");
    expect(cover2Invert).not.toHaveClass("active");
    expect(cover2InvertStrong).not.toHaveClass("active");
    expect(cover2InvertWeak).not.toHaveClass("active");
    expect(cover3).not.toHaveClass("active");

    fireEvent.click(cover2InvertStrong);

    expect(cover2).toHaveClass("active");
    expect(cover2Normal).not.toHaveClass("active");
    expect(cover2Invert).not.toHaveClass("active");
    expect(cover2InvertStrong).toHaveClass("active");
    expect(cover2InvertStrong).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText(
        "The strong side inverts with the corner deep and safety shallow while the weak side plays normal Cover 2.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(cover3);

    expect(screen.queryByRole("button", { name: "Invert" })).not.toBeInTheDocument();
    expect(cover3).toHaveClass("active");
    expect(cover3).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(man);

    expect(cover3).not.toHaveClass("active");
    expect(man).toHaveClass("active");
    expect(man).toHaveAttribute("aria-pressed", "true");
  });

  it("maps Cover 2 invert variants to PAT Cover 2 when changing field context", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Cover 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Invert Weak" }));
    expect(screen.getByRole("button", { name: "Invert Weak" })).toHaveClass("active");

    fireEvent.click(screen.getByRole("button", { name: "PAT" }));

    const cover2 = screen.getByRole("button", { name: "Cover 2" });
    expect(cover2).toHaveClass("active");
    expect(cover2).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByRole("button", { name: "Invert" }),
    ).not.toBeInTheDocument();
  });

  it("renders man assignment markers and no zone boxes for Man", () => {
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));
    fireEvent.click(screen.getByRole("button", { name: "Man" }));

    expect(
      screen.getByText(
        "Four defenders match receivers by their snap alignment, with corners holding their cushion early while the blitzer tracks the quarterback.",
      ),
    ).toBeInTheDocument();
    expect(container.querySelectorAll(".coverage-zones rect")).toHaveLength(0);
    expect(container.querySelectorAll(".zone-assignment-markers line")).toHaveLength(0);
    expect(container.querySelectorAll(".man-assignment-markers line")).toHaveLength(4);
  });

  it("shows zone assignment markers only at frame 0", () => {
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    expect(container.querySelectorAll(".zone-assignment-markers line")).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(container.querySelectorAll(".zone-assignment-markers line")).toHaveLength(0);
  });

  it("starts paused at step 0, plays on resume, pauses on manual navigation, and exits", () => {
    vi.useFakeTimers();
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    expect(screen.getAllByText("Step 1 · 0 yards")[0]).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.getByLabelText("LC defender")).toBeInTheDocument();

    // Advancing timers before clicking Resume should not move the simulation.
    act(() => {
      vi.advanceTimersByTime(1200);
    });
    expect(screen.getAllByText("Step 1 · 0 yards")[0]).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    act(() => {
      vi.advanceTimersByTime(1200);
    });
    expect(screen.getAllByText("Step 2 · 5 yards")[0]).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getAllByText("Step 3 · 10 yards")[0]).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getAllByText("Step 2 · 5 yards")[0]).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Exit simulation" })[0]);
    expect(screen.getByText("Draw a route")).toBeInTheDocument();
    expect(screen.queryByLabelText("LC defender")).not.toBeInTheDocument();
  });

  it("replays from the end of the simulation", () => {
    vi.useFakeTimers();
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getAllByText("Step 5 · 20 yards")[0]).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replay" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    expect(screen.getAllByText("Step 1 · 0 yards")[0]).toBeInTheDocument();
  });

  it("scrubs smoothly between simulation steps and pauses playback", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    const timeline = screen.getByRole("slider", { name: "Play timeline" });
    fireEvent.change(timeline, { target: { value: "7.5" } });

    expect(timeline).toHaveValue("7.5");
    expect(
      screen.getAllByText("Between steps 2 and 3 · 7.5 yards")[0],
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getAllByText("Step 2 · 5 yards")[0]).toBeInTheDocument();
  });

  it("keeps a mobile field-adjacent timeline synced with playback", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    const fieldTimeline = screen.getByRole("slider", {
      name: "Field play timeline",
    });
    fireEvent.change(fieldTimeline, { target: { value: "7.5" } });

    expect(fieldTimeline).toHaveValue("7.5");
    expect(screen.getByRole("slider", { name: "Play timeline" })).toHaveValue(
      "7.5",
    );
    expect(
      screen.getAllByText("Between steps 2 and 3 · 7.5 yards")[0],
    ).toBeInTheDocument();
  });

  it("keeps the simulation step indicator on the completed step between ticks", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    const timeline = screen.getByRole("slider", { name: "Play timeline" });
    fireEvent.change(timeline, { target: { value: "7.5" } });

    expect(
      screen.getByRole("button", { name: "Go to step 2, 5 yards" }),
    ).toHaveClass("active");
  });

  it("does not show numeric labels under the simulation timeline", () => {
    const { container } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    const tickLabels = Array.from(
      container.querySelectorAll(".timeline-ticks .timeline-tick"),
    );

    expect(tickLabels).toHaveLength(5);
    expect(tickLabels.every((tick) => tick.textContent === "")).toBe(true);
  });

  it("keeps simulation available while a route is being edited", () => {
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    expect(
      screen.getByRole("button", { name: "Simulate play" }),
    ).toBeEnabled();
  });

  it("auto-accepts the active draft route when simulation starts", () => {
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });

    expect(screen.getByText("Editing X route")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    expect(screen.queryByRole("button", { name: "Accept route" })).not.toBeInTheDocument();
    expect(screen.queryByText("Editing X route")).not.toBeInTheDocument();
    expect(document.querySelectorAll("path.route-segment").length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole("button", { name: "Exit simulation" })[0]);

    expect(screen.queryByText("Editing X route")).not.toBeInTheDocument();
    expect(document.querySelectorAll("path.route-segment").length).toBeGreaterThan(0);
  });

  it("locks offensive editing during playback until exiting simulation", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));
    expect(screen.getByText("Draw a route").closest(".route-panel")).toHaveClass(
      "route-panel--collapsed",
    );
    expect(screen.queryByRole("button", { name: "Accept route" })).not.toBeInTheDocument();

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    expect(screen.queryByText("Editing X route")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Exit simulation" })[0]);
    expect(screen.getByText("Draw a route").closest(".route-panel")).not.toHaveClass(
      "route-panel--collapsed",
    );
    expect(screen.getByRole("button", { name: "Accept route" })).toBeDisabled();
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    expect(screen.getByText("Editing X route")).toBeInTheDocument();
  });

  it("keeps accepted route paths visible during simulation", () => {
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });

    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 300,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 300,
      clientY: 300,
      pointerId: 1,
    });

    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));

    expect(document.querySelectorAll("path.route-segment").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    expect(
      document.querySelectorAll("path.route-segment").length,
    ).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Exit simulation" }));

    expect(
      document.querySelectorAll("path.route-segment").length,
    ).toBeGreaterThan(0);
  });

  it("auto-saves the active route when selecting another receiver", () => {
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    // Draw a route for X by clicking up-field twice.
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });

    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 300,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 300,
      clientY: 300,
      pointerId: 1,
    });

    expect(screen.getByText("Editing X route")).toBeInTheDocument();

    // Switch to Y without explicitly accepting the X route.
    fireEvent.pointerUp(screen.getByLabelText("Y offensive player"), {
      pointerId: 1,
    });

    expect(screen.getByText("Editing Y route")).toBeInTheDocument();

    // Switch back to X and confirm the route was saved.
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    expect(screen.getByText("Editing X route")).toBeInTheDocument();
    expect(
      document.querySelectorAll("path.route-segment").length,
    ).toBeGreaterThan(0);
  });

  it("auto-saves routes across multiple receivers in sequence", () => {
    render(<App />);

    const drawPoint = (x: number, y: number) => {
      fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
        clientX: x,
        clientY: y,
        pointerId: 1,
      });
      fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
        clientX: x,
        clientY: y,
        pointerId: 1,
      });
    };

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    drawPoint(80, 600);
    drawPoint(300, 300);

    fireEvent.pointerUp(screen.getByLabelText("Y offensive player"), {
      pointerId: 1,
    });
    drawPoint(280, 600);
    drawPoint(500, 300);

    fireEvent.pointerUp(screen.getByLabelText("Z offensive player"), {
      pointerId: 1,
    });
    drawPoint(920, 600);
    drawPoint(700, 300);

    // Revisit each receiver and confirm their routes persisted.
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    expect(screen.getByText("Editing X route")).toBeInTheDocument();

    fireEvent.pointerUp(screen.getByLabelText("Y offensive player"), {
      pointerId: 1,
    });
    expect(screen.getByText("Editing Y route")).toBeInTheDocument();

    fireEvent.pointerUp(screen.getByLabelText("Z offensive player"), {
      pointerId: 1,
    });
    expect(screen.getByText("Editing Z route")).toBeInTheDocument();

    expect(document.querySelectorAll("path.route-segment").length).toBeGreaterThanOrEqual(5);
    // Each receiver should contribute at least one route segment.
    for (const id of ["X", "Y", "Z"]) {
      expect(
        document.querySelectorAll(`path.route-segment[stroke*="${id === "X" ? "e83d43" : id === "Y" ? "5c9f31" : "336f9f"}"]`).length,
      ).toBeGreaterThan(0);
    }
  });

  it("adds an audible branch and exposes it for simulation selection", () => {
    const { container } = render(<App />);
    const field = screen.getByRole("img", { name: "Football field" });

    const drawPoint = (x: number, y: number) => {
      fireEvent.pointerDown(field, { clientX: x, clientY: y, pointerId: 1 });
      fireEvent.pointerUp(field, { clientX: x, clientY: y, pointerId: 1 });
    };

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    drawPoint(80, 600);

    fireEvent.click(screen.getByRole("button", { name: "Add Audible" }));
    expect(screen.getByText("Choose X audible start")).toBeInTheDocument();

    const mainSegment = container.querySelector("path.route-segment.draft-route") as SVGPathElement;
    fireEvent.click(mainSegment, { clientX: 80, clientY: 600 });
    expect(screen.getByText("Editing X audible")).toBeInTheDocument();
    expect(container.querySelector("polygon.route-arrowhead[fill='#e83d43']")).toBeInTheDocument();
    expect(container.querySelector("circle.audible-anchor-dot")).toBeInTheDocument();

    drawPoint(220, 600);

    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));

    const audiblePath = container.querySelector("path.audible-route");
    expect(audiblePath?.getAttribute("stroke")).toBe("#7c3aed");
    expect(container.querySelectorAll("circle.audible-anchor-dot")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));
    fireEvent.click(screen.getByRole("button", { name: "Audible" }));
    const xButton = screen.getByRole("button", { name: "X" });
    expect(xButton).toBeEnabled();

    fireEvent.click(xButton);
    expect(xButton).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(xButton);
    expect(xButton).toHaveAttribute("aria-pressed", "false");
  });

  it("adds a secondary branch that starts at the end of the main route", () => {
    const { container } = render(<App />);
    const field = screen.getByRole("img", { name: "Football field" });

    const drawPoint = (x: number, y: number) => {
      fireEvent.pointerDown(field, { clientX: x, clientY: y, pointerId: 1 });
      fireEvent.pointerUp(field, { clientX: x, clientY: y, pointerId: 1 });
    };

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    drawPoint(80, 600);

    fireEvent.click(screen.getByRole("button", { name: "Add Secondary" }));
    expect(screen.getByText("Editing X secondary")).toBeInTheDocument();

    drawPoint(220, 600);

    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));

    const secondaryPath = container.querySelector("path.route-segment.secondary-route");
    expect(secondaryPath).not.toBeNull();
    expect(secondaryPath?.getAttribute("d")).toContain("M 80 599.8");
    expect(secondaryPath).toHaveClass("secondary-route");
  });

  it("marks a receiver with a delayed start and shows the delayed icon style", () => {
    const { container } = render(<App />);
    const field = screen.getByRole("img", { name: "Football field" });

    const drawPoint = (x: number, y: number) => {
      fireEvent.pointerDown(field, { clientX: x, clientY: y, pointerId: 1 });
      fireEvent.pointerUp(field, { clientX: x, clientY: y, pointerId: 1 });
    };

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    drawPoint(80, 600);

    fireEvent.click(screen.getByRole("button", { name: "Add Delayed Start" }));
    expect(screen.getByText("Remove Delayed Start")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept route" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));

    const xPlayer = screen.getByLabelText("X offensive player");
    const xCircle = xPlayer.querySelector("circle");
    expect(xCircle).toHaveClass("field-player__body--delayed-start");
    expect(xCircle).toHaveAttribute("fill", "#ffffff");
  });

  it("allows delayed start to be set before any route points are drawn", () => {
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    const delayedButton = screen.getByRole("button", { name: "Add Delayed Start" });
    expect(delayedButton).toBeEnabled();

    fireEvent.click(delayedButton);
    expect(screen.getByRole("button", { name: "Remove Delayed Start" })).toBeInTheDocument();
  });

  it("preserves curved routes when auto-saving on receiver switch", () => {
    render(<App />);

    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });

    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 300,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 300,
      clientY: 300,
      pointerId: 1,
    });

    // Bend the segment.
    fireEvent.click(screen.getByRole("button", { name: "Curve Route" }));

    const hitTarget = document.querySelector(".curve-control-hit-target");
    expect(hitTarget).toBeInTheDocument();
    expect(hitTarget).toHaveAttribute("r", "34");

    // Switch away and back; the route should still have a curve control.
    fireEvent.pointerUp(screen.getByLabelText("Y offensive player"), {
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    expect(screen.getByText("Editing X route")).toBeInTheDocument();

    const routePaths = document.querySelectorAll("path.route-segment.draft-route");
    expect(routePaths.length).toBeGreaterThanOrEqual(2);
    const hasCurve = Array.from(routePaths).some((path) =>
      path.getAttribute("d")?.includes("Q"),
    );
    expect(hasCurve).toBe(true);
  });

  it("keeps the accepted route when cancelling without switching receivers", () => {
    render(<App />);

    // Accept an initial X route (two distinct points).
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 300,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 300,
      clientY: 300,
      pointerId: 1,
    });
    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));

    expect(screen.queryByText("Editing X route")).not.toBeInTheDocument();

    // Re-open X and add another point, then cancel.
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 500,
      clientY: 200,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 500,
      clientY: 200,
      pointerId: 1,
    });

    expect(
      document.querySelectorAll("path.route-segment").length,
    ).toBeGreaterThan(2);

    fireEvent.click(screen.getByRole("button", { name: "Cancel route" }));

    // The accepted two-segment route should remain.
    expect(
      document.querySelectorAll("path.route-segment").length,
    ).toBeGreaterThan(0);
  });
});

describe("admin header integration", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | Request | URL) => {
        const urlString = typeof url === "string" ? url : url.toString();
        if (urlString === "/api/me") {
          return new Response(
            JSON.stringify({
              user: {
                id: 1,
                email: "admin@example.com",
                firstName: "Admin",
                role: "admin",
              },
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
        throw new Error(`Unexpected fetch: ${urlString}`);
      }) as unknown as typeof fetch,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows an Admin navigation item when /api/me returns an admin user", async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Admin" })).toBeInTheDocument();
    });
  });

  it("opens Admin as a dedicated screen", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Admin" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Admin" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Admin panel" })).toBeInTheDocument();
    });
  });
});

describe("My Plays starring and filtering", () => {
  const createResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const createAuthenticatedPlayResponse = () => {
    const basePlays = [
      {
        id: 1,
        name: "Quick Slant",
        description: "",
        schemaVersion: 1,
        isStarred: false,
        playData: {
          schemaVersion: 1,
          play: {
            players: {},
            routes: {},
            metadata: { defaultDefenseId: "cover-1-normal" },
          },
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 2,
        name: "Double Post",
        description: "",
        schemaVersion: 1,
        isStarred: true,
        playData: {
          schemaVersion: 1,
          play: {
            players: {},
            routes: {},
            metadata: { defaultDefenseId: "cover-1-normal" },
          },
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    return {
      plays: [...basePlays],
      updateStarred: (id: number, isStarred: boolean) => {
        const play = basePlays.find((existing) => existing.id === id);
        if (play) {
          play.isStarred = isStarred;
        }
        return play;
      },
    };
  };

  beforeEach(() => {
    const state = createAuthenticatedPlayResponse();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (urlInput: string | URL | Request, init?: RequestInit) => {
        const url = urlInput.toString();

        if (url === "/api/me") {
          return createResponse({
            user: {
              id: 1,
              email: "star-user@example.com",
              firstName: "Star",
              role: "user",
            },
          });
        }

        if (url === "/api/plays" && (!init || !init.method || init.method === "GET")) {
          return createResponse({ ok: true, plays: state.plays });
        }

        const starredPlayMatch = /^\/api\/plays\/(\d+)$/.exec(url);
        if (starredPlayMatch && init?.method === "PUT") {
          const id = Number(starredPlayMatch[1]);
          const body = init.body ? (JSON.parse(init.body as string) as { isStarred?: boolean }) : {};
          const updated = state.updateStarred(id, !!body.isStarred);
          if (!updated) return createResponse({ ok: false, error: "Not found" }, 404);
          return createResponse({ ok: true, play: updated });
        }

        throw new Error(`Unexpected fetch: ${url} ${init?.method ?? "GET"}`);
      }) as unknown as typeof fetch,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("issues star update payload and reflects starred state in the list", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Plays" }));

    const starButton = await screen.findByRole("button", { name: "Star play Quick Slant" });
    fireEvent.click(starButton);

    expect(window.fetch).toHaveBeenCalledWith(
      "/api/plays/1",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ isStarred: true }),
      }),
    );

    expect(await screen.findByRole("button", { name: "Unstar play Quick Slant" })).toBeInTheDocument();
  });

  it("filters by starred plays and removes cards after unstar", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Plays" }));

    const starredOnly = await screen.findByLabelText("Show starred only");
    fireEvent.click(starredOnly);

    expect(await screen.findAllByTestId("play-card")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Unstar play Double Post" }),
    ).toBeInTheDocument();

    const unstar = await screen.findByRole("button", { name: "Unstar play Double Post" });
    fireEvent.click(unstar);

    expect(await screen.findByText("No starred plays yet. Star plays from this screen so they appear here.")).toBeInTheDocument();
    expect(screen.queryByText("Double Post")).not.toBeInTheDocument();
  });
});

describe("Clear all menu", () => {
  it("opens the clear options menu when Clear all is clicked", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));

    expect(
      screen.getByRole("menuitem", { name: "Clear Routes" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Reset Everything" }),
    ).toBeInTheDocument();
  });

  it("closes the menu after choosing Clear Routes", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear Routes" }));

    expect(
      screen.queryByRole("menuitem", { name: "Clear Routes" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Reset Everything" }),
    ).not.toBeInTheDocument();
  });

  it("clears accepted routes but keeps player positions", () => {
    render(<App />);

    // Draw and accept a route for X.
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));

    expect(document.querySelectorAll("path.route-segment").length).toBeGreaterThan(0);

    // Move X to a non-default position so we can verify it is preserved.
    fireEvent.pointerDown(screen.getByLabelText("X offensive player"), {
      clientX: 80,
      clientY: 799,
      pointerId: 1,
    });
    fireEvent.pointerMove(screen.getByLabelText("X offensive player"), {
      clientX: 150,
      clientY: 700,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    const movedX = document.querySelector('[aria-label="X offensive player"]');
    expect(movedX).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear Routes" }));

    expect(document.querySelectorAll("path.route-segment")).toHaveLength(0);
    expect(
      screen.getByLabelText("X offensive player"),
    ).toBeInTheDocument();
  });

  it("resets player positions and routes when Reset Everything is chosen", () => {
    render(<App />);

    // Move X and draw a route.
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });
    fireEvent.pointerDown(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByRole("img", { name: "Football field" }), {
      clientX: 80,
      clientY: 600,
      pointerId: 1,
    });
    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));

    fireEvent.pointerDown(screen.getByLabelText("X offensive player"), {
      clientX: 80,
      clientY: 799,
      pointerId: 1,
    });
    fireEvent.pointerMove(screen.getByLabelText("X offensive player"), {
      clientX: 150,
      clientY: 700,
      pointerId: 1,
    });
    fireEvent.pointerUp(screen.getByLabelText("X offensive player"), {
      pointerId: 1,
    });

    expect(document.querySelectorAll("path.route-segment").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Reset Everything" }));

    expect(document.querySelectorAll("path.route-segment")).toHaveLength(0);
    const xPlayer = document.querySelector('[aria-label="X offensive player"]');
    expect(xPlayer).toBeInTheDocument();
    const transform = xPlayer?.getAttribute("transform");
    expect(transform).toContain("translate(80");
  });

  it("disables the Clear all trigger during simulation", () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Simulate play" }));

    expect(screen.getByRole("button", { name: "Clear all" })).toBeDisabled();
  });
});

describe("organization vault copy actions", () => {
  const playData = { schemaVersion: 1, play: { players: {}, routes: {}, metadata: { defaultDefenseId: "cover-1-normal" } } };
  const org = { id: 7, name: "Munich Random Team", role: "admin" };
  const team = { id: 3, name: "Mixed 1", current_user_role: "admin" };
  const play = {
    id: 41,
    name: "Personal play",
    description: "",
    schemaVersion: 1,
    playData,
    access: { vault: "personal", canView: true, canEdit: true, canDelete: true, canShare: true, canDuplicate: true, canExport: true, canLeave: false, canStar: true, isOwner: true, level: "owner", owner: { id: 1, email: "coach@example.com", firstName: "Coach" } },
  };
  const buildFetch = (handlers: Array<(url: string, init?: RequestInit) => Response | undefined>) => vi.fn(async (input: string | Request | URL, init?: RequestInit) => {
    const url = input.toString();
    for (const handler of handlers) { const result = handler(url, init); if (result) return result; }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as unknown as typeof fetch;
  const isGet = (init?: RequestInit) => !init?.method || init.method === "GET";
  const isPost = (init?: RequestInit) => init?.method === "POST";
  const jsonResponse = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const signedInMe = () => jsonResponse({ user: { id: 1, email: "coach@example.com", firstName: "Coach", role: "user" } });

  function installVaultFetch(plays: unknown[], onPost: (body: unknown) => void) {
    vi.stubGlobal("fetch", buildFetch([
      (url, init) => url === "/api/me" && isGet(init) ? signedInMe() : undefined,
      (url, init) => url === "/api/organizations" && isGet(init) ? jsonResponse({ ok: true, organizations: [org] }) : undefined,
      (url, init) => url === "/api/organizations/7" && isGet(init) ? jsonResponse({ ok: true, teams: [team] }) : undefined,
      (url, init) => url === "/api/plays/41/lock" && init?.method === "POST" ? jsonResponse({ ok: true, lock: { resourceType: "play", resourceId: 41, token: "test-lock", holder: { id: 1, email: "coach@example.com", firstName: "Coach" }, expiresAt: new Date(Date.now() + 60_000).toISOString(), updatedAt: new Date().toISOString() } }) : undefined,
      (url, init) => url === "/api/plays/41/lock" && init?.method === "DELETE" ? jsonResponse({ ok: true }) : undefined,
      (url, init) => url.startsWith("/api/plays") && isGet(init) ? jsonResponse({ ok: true, plays }) : undefined,
      (url, init) => url === "/api/plays" && isPost(init) ? (onPost(JSON.parse(String(init?.body))), jsonResponse({ ok: true, play: { ...play, id: 99, access: { ...play.access, vault: "organization", organizationId: 7, owningTeamId: 3 } } }, { status: 201 })) : undefined,
    ]));
  }

  it("posts a personal play as a new team copy and never updates the source", async () => {
    const postBodies: unknown[] = [];
    installVaultFetch([play], (body) => postBodies.push(body));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Plays" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open play Personal play in editor" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel route" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    fireEvent.change(await screen.findByLabelText("Vault"), { target: { value: "7" } });
    fireEvent.change(await screen.findByLabelText("Team"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept route" }));
    const save = await screen.findByRole("button", { name: "Save copy to active team" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    fireEvent.click(await screen.findByRole("button", { name: "Save play" }));
    await waitFor(() => expect(postBodies).toHaveLength(1));
    expect(postBodies[0]).toEqual(expect.objectContaining({ organizationId: 7, owningTeamId: 3 }));
    expect(window.fetch).not.toHaveBeenCalledWith(expect.stringMatching(/\/api\/plays\/41$/), expect.objectContaining({ method: "PUT" }));
  });

  it("disables saving an organization play from Personal or another team vault", async () => {
    const orgPlay = { ...play, access: { ...play.access, vault: "organization", organizationId: 7, owningTeamId: 3 } };
    installVaultFetch([orgPlay], () => undefined);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Plays" }));
    fireEvent.change(await screen.findByLabelText("Vault"), { target: { value: "7" } });
    fireEvent.change(await screen.findByLabelText("Team"), { target: { value: "3" } });
    fireEvent.click(await screen.findByRole("button", { name: "Open play Personal play in editor" }));
    fireEvent.change(screen.getByLabelText("Vault"), { target: { value: "personal" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});
