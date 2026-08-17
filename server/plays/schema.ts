import { z } from "zod";

const playerIdSchema = z.enum(["X", "Y", "C", "Z", "Q"]);
const snapRecipientSchema = z.enum(["X", "Y", "Z", "Q"]);
const alternateQbSchema = z.enum(["X", "Y", "Z"]);
const twoPlusQbStrategySchema = z.enum([
  "single-blitzer",
  "blitz-main-qb",
  "blitz-original-qb",
]);
const defenseIdSchema = z.enum([
  "cover-1-normal",
  "cover-2-normal",
  "cover-2-invert-normal",
  "cover-2-invert-strong-normal",
  "cover-2-invert-weak-normal",
  "cover-3-normal",
  "man-normal",
  "cover-1-pat",
  "cover-2-pat",
  "cover-3-pat",
  "quarters-pat",
  "man-pat",
]);
const playContextSchema = z.union([
  z.object({ field: z.literal("normal"), patPoints: z.undefined().optional() }),
  z.object({ field: z.literal("pat"), patPoints: z.union([z.literal(1), z.literal(2)]) }),
]);

const pointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

const routeSegmentSchema = z.object({
  start: pointSchema,
  end: pointSchema,
  control: pointSchema.optional(),
});

const audibleRouteSchema = z.object({
  anchorSegmentIndex: z.number().int().min(0),
  anchorT: z.number().finite().min(0).max(1),
  anchorPoint: pointSchema,
  segments: z.array(routeSegmentSchema).min(1),
});

const secondaryRouteSchema = z.object({
  holdYards: z.literal(5),
  segments: z.array(routeSegmentSchema).min(1),
});

const playerRouteSchema = z.object({
  playerId: playerIdSchema,
  segments: z.array(routeSegmentSchema),
});

const playerRouteSchemaV4 = playerRouteSchema.extend({
  audible: audibleRouteSchema.optional(),
  delayedStart: z.boolean().optional(),
});

const playerRouteSchemaV5 = playerRouteSchemaV4.extend({
  secondary: secondaryRouteSchema.optional(),
});

const playerSchema = z.object({
  id: playerIdSchema,
  label: z.string().max(20),
  color: z.string(),
  fill: z.string(),
  position: pointSchema,
  locked: z.boolean(),
});

const setupSchema = z.object({
  snapRecipient: snapRecipientSchema,
  immediatePitchTarget: snapRecipientSchema.nullable(),
  alternateQbs: z.array(alternateQbSchema),
  motions: z.partialRecord(snapRecipientSchema, pointSchema),
  twoPlusQbStrategy: twoPlusQbStrategySchema,
}).superRefine((setup, context) => {
  if (setup.immediatePitchTarget === setup.snapRecipient) {
    context.addIssue({
      code: "custom",
      message: "immediatePitchTarget must differ from snapRecipient",
      path: ["immediatePitchTarget"],
    });
  }
});

const playSchemaV1 = z.object({
  players: z.record(z.string(), playerSchema),
  routes: z.record(z.string(), playerRouteSchema),
  metadata: z.object({
    defaultDefenseId: defenseIdSchema.nullable(),
  }),
});

const playSchemaV2 = playSchemaV1.extend({
  setup: setupSchema,
});

const playSchemaV3 = playSchemaV2.extend({
  context: playContextSchema,
});

const playSchemaV4 = playSchemaV3.extend({
  routes: z.record(z.string(), playerRouteSchemaV4),
});

const playSchemaV5 = playSchemaV4.extend({
  routes: z.record(z.string(), playerRouteSchemaV5),
});

const playDataSchemaV1 = z.object({
  schemaVersion: z.literal(1),
  play: playSchemaV1,
});

const playDataSchemaV2 = z.object({
  schemaVersion: z.literal(2),
  play: playSchemaV2,
});

const playDataSchemaV3 = z.object({
  schemaVersion: z.literal(3),
  play: playSchemaV3,
});

const playDataSchemaV4 = z.object({
  schemaVersion: z.literal(4),
  play: playSchemaV4,
});

const playDataSchemaV5 = z.object({
  schemaVersion: z.literal(5),
  play: playSchemaV5,
});

const playerConfigSchema = z.record(
  z.string(),
  z.object({
    label: z.string().max(20),
    color: z.string(),
    fill: z.string(),
  }),
);

const playDataSchemaV6 = z.object({
  schemaVersion: z.literal(6),
  play: playSchemaV5.extend({
    playerConfig: playerConfigSchema,
  }),
});

export const playDataSchema = z.union([
  playDataSchemaV1,
  playDataSchemaV2,
  playDataSchemaV3,
  playDataSchemaV4,
  playDataSchemaV5,
  playDataSchemaV6,
]);

export type PlayData = z.infer<typeof playDataSchema>;

export function validatePlayData(value: unknown): PlayData {
  const result = playDataSchema.safeParse(value);
  if (!result.success) {
    throw new Error(result.error.issues.map((issue) => issue.message).join("; "));
  }
  // Validate that route keys match their playerId.
  for (const [key, route] of Object.entries(result.data.play.routes)) {
    if (route.playerId !== key) {
      throw new Error(`Route playerId mismatch: ${route.playerId} does not match key ${key}`);
    }
    if (
      result.data.schemaVersion === 4 ||
      result.data.schemaVersion === 5 ||
      result.data.schemaVersion === 6
    ) {
      const audibleRoute = route as z.infer<typeof playerRouteSchemaV5>;
      if (
        audibleRoute.audible &&
        audibleRoute.audible.anchorSegmentIndex >= audibleRoute.segments.length
      ) {
        throw new Error(`Audible anchor segment out of range for route ${key}`);
      }
    }
    const v5Route = route as z.infer<typeof playerRouteSchemaV5>;
    if (
      v5Route.secondary &&
      v5Route.secondary.segments.length > 0 &&
      v5Route.secondary.holdYards !== 5
    ) {
      throw new Error(`Secondary hold must be 5 yards for route ${key}`);
    }
  }

  if (result.data.schemaVersion === 6) {
    for (const playerId of ["X", "Y", "C", "Z", "Q"] as const) {
      if (!result.data.play.playerConfig[playerId]) {
        throw new Error(`Missing playerConfig for ${playerId}`);
      }
    }
  }

  return result.data;
}
