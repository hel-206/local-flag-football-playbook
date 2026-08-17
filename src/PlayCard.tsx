import { useEffect, useRef, type RefObject } from "react";
import {
  AUDIBLE_ROUTE_COLOR,
  DEFAULT_PLAY_CONTEXT,
  fieldLayoutForContext,
  motionPath,
  playContextLabel,
  pitchLineEnd,
  pitchLineStart,
  snapLineEnd,
  getRouteArrowheadPoints,
  pointsToSvgPolygon,
  routeToPath,
} from "./editor";
import type { EditorState, MotionPlayerId, Player, PlayerId, PlayerRoute, PlayContext } from "./types";

const PLAYER_DOT_RADIUS = 18;
const PLAYER_STROKE_WIDTH = 4;
const ROUTE_STROKE_WIDTH = 6;
const AUDIBLE_ROUTE_STROKE_WIDTH = 2.646;
const KNOWN_PLAYER_IDS: PlayerId[] = ["X", "Y", "C", "Z", "Q"];
const MOTION_PLAYER_IDS: MotionPlayerId[] = ["X", "Y", "Z", "Q"];

export interface PlayPreviewData {
  context?: PlayContext;
  players: Partial<Record<PlayerId, Player>>;
  routes: Partial<Record<PlayerId, PlayerRoute>>;
  setup?: EditorState["setup"];
  audibleColor?: string;
}

interface PlayPreviewProps {
  preview: PlayPreviewData;
}

/**
 * Renders the static Normal-field SVG preview of a saved play's offensive
 * routes. Defensive players and zones are intentionally omitted.
 */
export function PlayPreview({ preview }: PlayPreviewProps) {
  const context = preview.context ?? DEFAULT_PLAY_CONTEXT;
  const layout = fieldLayoutForContext(context);
  const isPat = context.field === "pat";
  const audibleColor = preview.audibleColor ?? AUDIBLE_ROUTE_COLOR;
  return (
    <svg
      className="play-card__preview-svg"
      viewBox="0 0 1000 1000"
      role="img"
      aria-label="Saved play preview"
    >
      <image
        href={layout.imageHref}
        x="0"
        y="0"
        width="1000"
        height="1000"
        preserveAspectRatio="xMidYMid meet"
      />
      {isPat && (
        <g className="play-card__context-badge" aria-label={`${playContextLabel(context)} play`}>
          <rect x="24" y="24" width="132" height="58" rx="8" />
          <text x="90" y="55" textAnchor="middle" dominantBaseline="central">
            {playContextLabel(context)}
          </text>
        </g>
      )}
      {preview.setup && preview.players.C && (
        <g className="play-card__ball-lines">
          <line
            className="play-card__snap-line"
            x1={preview.players.C.position.x}
            y1={preview.players.C.position.y}
            x2={snapLineEnd(preview as EditorState).x}
            y2={snapLineEnd(preview as EditorState).y}
          />
          {pitchLineEnd(preview as EditorState) && (
            <line
              className="play-card__pitch-line"
              x1={pitchLineStart(preview as EditorState).x}
              y1={pitchLineStart(preview as EditorState).y}
              x2={pitchLineEnd(preview as EditorState)!.x}
              y2={pitchLineEnd(preview as EditorState)!.y}
            />
          )}
        </g>
      )}
      {preview.setup && (
        <g className="play-card__motion-lines">
          {MOTION_PLAYER_IDS.map((playerId) => {
            const player = preview.players[playerId];
            const end = preview.setup?.motions[playerId];
            if (!player || !end) return null;
            return (
              <g key={playerId}>
                <path d={motionPath(player.position, end)} stroke={player.color} />
                <circle cx={end.x} cy={end.y} r="6" fill={player.color} />
              </g>
            );
          })}
        </g>
      )}
      {KNOWN_PLAYER_IDS.map((playerId) => {
        const route = preview.routes[playerId];
        if (!route || route.segments.length === 0) return null;
        const player = preview.players[playerId];
        const color = player?.color ?? "#41464d";
        const arrowhead = getRouteArrowheadPoints(
          route.segments,
          ROUTE_STROKE_WIDTH,
        );
        const audibleArrowhead = route.audible
          ? getRouteArrowheadPoints(
              route.audible.segments,
              AUDIBLE_ROUTE_STROKE_WIDTH,
            )
          : null;
        const secondaryArrowhead = route.secondary
          ? getRouteArrowheadPoints(route.secondary.segments, ROUTE_STROKE_WIDTH)
          : null;
        return (
          <g key={`route-${playerId}`}>
            <path
              d={routeToPath(route.segments)}
              className="play-card__route"
              stroke={color}
              fill="none"
              strokeWidth={ROUTE_STROKE_WIDTH}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {arrowhead && (
              <polygon
                className="play-card__route-arrowhead"
                points={pointsToSvgPolygon(arrowhead)}
                fill={color}
                pointerEvents="none"
              />
            )}
            {route.audible && (
              <>
                <path
                  d={routeToPath(route.audible.segments)}
                  className="play-card__route play-card__route--audible"
                  stroke={audibleColor}
                  fill="none"
                  strokeWidth={AUDIBLE_ROUTE_STROKE_WIDTH}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {audibleArrowhead && (
                  <polygon
                    className="play-card__route-arrowhead play-card__route-arrowhead--audible"
                    points={pointsToSvgPolygon(audibleArrowhead)}
                    fill={audibleColor}
                    pointerEvents="none"
                  />
                )}
                {route.audible.segments.length > 0 && (
                  <circle
                    cx={route.audible.anchorPoint.x}
                    cy={route.audible.anchorPoint.y}
                    r={4.5}
                    className="audible-anchor-dot"
                  />
                )}
              </>
            )}
            {route.secondary && (
              <>
                <path
                  d={routeToPath(route.secondary.segments)}
                  className="play-card__route play-card__route--secondary"
                  stroke={color}
                  fill="none"
                  strokeWidth={ROUTE_STROKE_WIDTH}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {secondaryArrowhead && (
                  <polygon
                    className="play-card__route-arrowhead play-card__route-arrowhead--secondary"
                    points={pointsToSvgPolygon(secondaryArrowhead)}
                    fill={color}
                    pointerEvents="none"
                  />
                )}
              </>
            )}
          </g>
        );
      })}
      {KNOWN_PLAYER_IDS.map((playerId) => {
        const player = preview.players[playerId];
        const route = preview.routes[playerId];
        if (!player) return null;
        return (
          <g
            key={`player-${playerId}`}
            className="play-card__player"
            transform={`translate(${player.position.x}, ${player.position.y})`}
          >
            <circle
              r={PLAYER_DOT_RADIUS}
              className={`play-card__player-marker${
                route?.delayedStart ? " play-card__player-marker--delayed-start" : ""
              }`}
              fill={route?.delayedStart ? "#fff" : player.fill}
              stroke={player.color}
              strokeWidth={PLAYER_STROKE_WIDTH}
            />
            <text
              x="0"
              y="0"
              textAnchor="middle"
              dominantBaseline="central"
              fill={player.color}
              className="play-card__player-label"
            >
              {player.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export interface UsePlayCardMenuResult {
  menuRef: RefObject<HTMLDivElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
}

/**
 * Hook to manage a "click outside / Escape to close" menu for a play card.
 * Returns refs to attach to the menu container and the toggle button.
 */
export function usePlayCardMenu(
  isOpen: boolean,
  onClose: () => void,
): UsePlayCardMenuResult {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (buttonRef.current?.contains(target)) return;
      onClose();
    };

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    // Use mousedown so we close before any subsequent click on something else.
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [isOpen, onClose]);

  return { menuRef, buttonRef };
}
