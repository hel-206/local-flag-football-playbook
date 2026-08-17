import { z } from "zod";
import { playDataSchema } from "../plays/schema.js";

const callColorSchema = z.enum(["Yellow", "Red", "Blue", "Green", "White"]);

const dimensionsSchema = z.object({
  widthCm: z.number().finite().min(1).max(30),
  heightCm: z.number().finite().min(1).max(30),
});

const defaultLayout = { rows: 2, columns: 4 } as const;

const layoutSchema = z.object({
  rows: z.number().int().min(1).max(4),
  columns: z.number().int().min(1).max(5),
}).refine((layout) => layout.rows * layout.columns <= 12, {
  message: "Layout supports at most 12 slots per page",
});

const codeStartsSchema = z.record(callColorSchema, z.number().int().min(1).max(99));

const slotSchema = z.object({
  index: z.number().int().min(0).max(119),
  sourcePlayId: z.number().int().positive().nullable(),
  sourcePlayName: z.string().max(255),
  customLabel: z.string().max(80).optional(),
  playData: playDataSchema.nullable(),
});

export const playbookDataSchema = z.object({
  schemaVersion: z.literal(1),
  dimensions: dimensionsSchema,
  layout: layoutSchema.optional(),
  pageCount: z.number().int().min(1).max(10),
  codeColors: z.tuple([
    z.literal("Yellow"),
    z.literal("Red"),
    z.literal("Blue"),
    z.literal("Green"),
    z.literal("White"),
  ]),
  codeStarts: codeStartsSchema,
  slots: z.array(slotSchema).max(120),
});

export type PlaybookData = Omit<z.infer<typeof playbookDataSchema>, "layout"> & {
  layout: z.infer<typeof layoutSchema>;
};

export function validatePlaybookData(value: unknown): PlaybookData {
  const result = playbookDataSchema.safeParse(value);
  if (!result.success) {
    throw new Error(result.error.issues.map((issue) => issue.message).join("; "));
  }

  const data: PlaybookData = {
    ...result.data,
    layout: result.data.layout ?? defaultLayout,
  };
  const maxSlots = data.pageCount * data.layout.rows * data.layout.columns;
  const seen = new Set<number>();
  for (const slot of data.slots) {
    if (slot.index >= maxSlots) {
      throw new Error(`Slot index ${slot.index} exceeds page count`);
    }
    if (seen.has(slot.index)) {
      throw new Error(`Duplicate slot index: ${slot.index}`);
    }
    seen.add(slot.index);
    if ((slot.playData === null) !== (slot.sourcePlayId === null)) {
      throw new Error("Slot sourcePlayId and playData must both be set or both be null");
    }
  }

  return data;
}
