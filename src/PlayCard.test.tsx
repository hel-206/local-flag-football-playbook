import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PlayPreview,
  type PlayPreviewData,
  usePlayCardMenu,
} from "./PlayCard";
import { useState } from "react";

afterEach(() => {
  cleanup();
});

const KNOWN_PLAYER_IDS = ["X", "Y", "C", "Z", "Q"] as const;

function makePreview(
  overrides: Partial<PlayPreviewData> = {},
): PlayPreviewData {
  return {
    players: {
      X: { id: "X", label: "X", color: "#e83d43", fill: "#ffe8e8", position: { x: 80, y: 799 }, locked: false },
      Y: { id: "Y", label: "Y", color: "#5c9f31", fill: "#edf8e6", position: { x: 280, y: 799 }, locked: false },
      C: { id: "C", label: "C", color: "#ef7b28", fill: "#fff0e5", position: { x: 500, y: 799 }, locked: true },
      Z: { id: "Z", label: "Z", color: "#336f9f", fill: "#e8f2f9", position: { x: 920, y: 799 }, locked: false },
      Q: { id: "Q", label: "Q", color: "#41464d", fill: "#f0f1f2", position: { x: 500, y: 930 }, locked: false },
    },
    routes: {
      X: {
        playerId: "X",
        segments: [
          { start: { x: 80, y: 799 }, end: { x: 80, y: 400 } },
        ],
      },
    },
    ...overrides,
  };
}

describe("PlayPreview", () => {
  it("renders the field image and a label for each known player", () => {
    const preview = makePreview();
    const { container } = render(<PlayPreview preview={preview} />);

    const svg = container.querySelector("svg.play-card__preview-svg") as SVGElement;
    expect(svg).not.toBeNull();
    expect(svg.getAttribute("aria-label")).toBe("Saved play preview");
    const image = svg.querySelector("image");
    expect(image?.getAttribute("href")).toBe("/field-normal.svg");

    for (const id of KNOWN_PLAYER_IDS) {
      expect(svg.querySelector(`text`)?.textContent).toBeDefined();
      const labels = Array.from(svg.querySelectorAll("text")).map((t) => t.textContent);
      expect(labels).toContain(id);
    }
  });

  it("renders the redzone field and PAT badge for PAT previews", () => {
    const preview = makePreview({ context: { field: "pat", patPoints: 2 } });
    const { container } = render(<PlayPreview preview={preview} />);

    const image = container.querySelector("image");
    expect(image?.getAttribute("href")).toBe("/field-redzone.svg");
    expect(screen.getByLabelText("2PT play")).toBeInTheDocument();
  });

  it("renders a route path for each player with a non-empty route", () => {
    const preview = makePreview({
      routes: {
        X: {
          playerId: "X",
          segments: [{ start: { x: 80, y: 799 }, end: { x: 80, y: 200 } }],
        },
        Y: {
          playerId: "Y",
          segments: [
            { start: { x: 280, y: 799 }, control: { x: 400, y: 600 }, end: { x: 500, y: 400 } },
          ],
        },
      },
    });
    const { container } = render(<PlayPreview preview={preview} />);
    const svg = container.querySelector("svg.play-card__preview-svg") as SVGElement;
    const paths = svg.querySelectorAll("path");
    // One path per route player (X + Y). The other players have no routes.
    expect(paths.length).toBe(2);
  });

  it("renders audible route branches in the preview", () => {
    const preview = makePreview({
      routes: {
        X: {
          playerId: "X",
          segments: [{ start: { x: 80, y: 799 }, end: { x: 80, y: 600 } }],
          audible: {
            anchorSegmentIndex: 0,
            anchorT: 1,
            anchorPoint: { x: 80, y: 600 },
            segments: [{ start: { x: 80, y: 600 }, end: { x: 220, y: 600 } }],
          },
          secondary: {
            holdYards: 5,
            segments: [{ start: { x: 80, y: 600 }, end: { x: 220, y: 520 } }],
          },
        },
      },
    });
    const { container } = render(<PlayPreview preview={preview} />);
    const audiblePath = container.querySelector("path.play-card__route--audible");
    const secondaryPath = container.querySelector("path.play-card__route--secondary");

    expect(audiblePath?.getAttribute("stroke")).toBe("#7c3aed");
    expect(audiblePath?.getAttribute("stroke-width")).toBe("2.646");
    expect(secondaryPath?.getAttribute("stroke")).toBe("#e83d43");

    const audibleDot = container.querySelector("circle.audible-anchor-dot");
    expect(audibleDot?.getAttribute("cx")).toBe("80");
    expect(audibleDot?.getAttribute("cy")).toBe("600");
  });

  it("does not render route paths when routes are empty", () => {
    const preview = makePreview({ routes: {} });
    const { container } = render(<PlayPreview preview={preview} />);
    const svg = container.querySelector("svg.play-card__preview-svg") as SVGElement;
    const paths = svg.querySelectorAll("path");
    expect(paths.length).toBe(0);
  });

  it("renders a decorative arrowhead at the final endpoint of each route", () => {
    const preview = makePreview({
      routes: {
        X: {
          playerId: "X",
          segments: [
            { start: { x: 80, y: 799 }, end: { x: 80, y: 600 } },
            { start: { x: 80, y: 600 }, end: { x: 140, y: 600 } },
          ],
        },
      },
    });
    const { container } = render(<PlayPreview preview={preview} />);
    const arrowhead = container.querySelector("polygon.play-card__route-arrowhead");

    expect(arrowhead?.getAttribute("points")).toBe("164,600 140,588 140,612");
    expect(arrowhead?.getAttribute("fill")).toBe("#e83d43");
    expect(arrowhead?.getAttribute("stroke")).toBeNull();
    expect(arrowhead?.getAttribute("pointer-events")).toBe("none");
  });

  it("uses the player color for the route stroke", () => {
    const preview = makePreview();
    const { container } = render(<PlayPreview preview={preview} />);
    const svg = container.querySelector("svg.play-card__preview-svg") as SVGElement;
    const xPath = svg.querySelector("path");
    expect(xPath?.getAttribute("stroke")).toBe("#e83d43");
  });

  it("renders 2+ QB motion and ball movement notation", () => {
    const preview = makePreview({
      setup: {
        snapRecipient: "Y",
        immediatePitchTarget: "Q",
        alternateQbs: ["X"],
        motions: { Y: { x: 500, y: 850 } },
        twoPlusQbStrategy: "blitz-original-qb",
      },
    });
    const { container } = render(<PlayPreview preview={preview} />);

    expect(container.querySelector(".play-card__motion-lines path")).not.toBeNull();
    expect(container.querySelector(".play-card__snap-line")).not.toBeNull();
    expect(container.querySelector(".play-card__pitch-line")).not.toBeNull();
  });
});

describe("usePlayCardMenu", () => {
  function Harness({
    initiallyOpen = true,
    onCloseCount,
  }: {
    initiallyOpen?: boolean;
    onCloseCount: () => void;
  }) {
    const [open, setOpen] = useState(initiallyOpen);
    usePlayCardMenu(open, () => {
      setOpen(false);
      onCloseCount();
    });
    return <div data-testid="state">{open ? "open" : "closed"}</div>;
  }

  it("closes the menu when clicking outside", async () => {
    render(
      <>
        <Harness onCloseCount={() => {}} />
        <button data-testid="outside">outside</button>
      </>,
    );
    expect(screen.getByTestId("state")).toHaveTextContent("open");
    // The hook listens for mousedown on document; simulate one.
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(await screen.findByTestId("state")).toHaveTextContent("closed");
  });

  it("closes the menu on Escape", async () => {
    render(<Harness onCloseCount={() => {}} />);
    expect(screen.getByTestId("state")).toHaveTextContent("open");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(await screen.findByTestId("state")).toHaveTextContent("closed");
  });

  it("does not register listeners when the menu is closed", () => {
    const onClose = vi.fn();
    render(<Harness initiallyOpen={false} onCloseCount={onClose} />);
    expect(screen.getByTestId("state")).toHaveTextContent("closed");
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(onClose).not.toHaveBeenCalled();
  });
});
