import { describe, expect, it, vi } from "vitest";
import {
  PLAYBOOK_CODE_COLORS,
  callCodeForSlot,
  createDefaultPlaybookData,
  generateRandomStarts,
  normalizePlaybookData,
  resizePlaybookLayout,
  resizePlaybookSlots,
} from "./playbooks";

describe("playbook helpers", () => {
  it("generates deterministic row-by-row call codes with 01-99 wrapping", () => {
    expect(callCodeForSlot(12, 0)).toBe("12");
    expect(callCodeForSlot(12, 1)).toBe("13");
    expect(callCodeForSlot(12, 8)).toBe("20");
    expect(callCodeForSlot(98, 0)).toBe("98");
    expect(callCodeForSlot(98, 1)).toBe("99");
    expect(callCodeForSlot(98, 2)).toBe("01");
  });

  it("normalizes page count, dimensions, code starts, and slots", () => {
    const normalized = normalizePlaybookData({
      ...createDefaultPlaybookData(),
      dimensions: { widthCm: 999, heightCm: -1 },
      layout: { rows: 3, columns: 4 },
      pageCount: 99,
      codeStarts: { Yellow: 0, Red: 120, Blue: 25.4, Green: Number.NaN, White: 99 },
      slots: [{ index: 0, sourcePlayId: 1, sourcePlayName: "One", playData: null }],
    });

    expect(normalized.dimensions).toEqual({ widthCm: 30, heightCm: 1 });
    expect(normalized.layout).toEqual({ rows: 3, columns: 4 });
    expect(normalized.pageCount).toBe(10);
    expect(normalized.slots).toHaveLength(120);
    expect(normalized.codeStarts).toEqual({
      Yellow: 1,
      Red: 99,
      Blue: 25,
      Green: 1,
      White: 99,
    });
  });

  it("defaults legacy playbook data to a 2 by 4 layout", () => {
    const { layout: _layout, ...legacyData } = createDefaultPlaybookData();

    const normalized = normalizePlaybookData(legacyData);

    expect(normalized.layout).toEqual({ rows: 2, columns: 4 });
    expect(normalized.slots).toHaveLength(8);
  });

  it("resizes slots when page count changes", () => {
    const data = createDefaultPlaybookData();
    expect(resizePlaybookSlots(data, 2).slots).toHaveLength(16);
    expect(resizePlaybookSlots(data, 0).slots).toHaveLength(8);
  });

  it("resizes slots when layout changes without compacting assigned slots", () => {
    const data = {
      ...createDefaultPlaybookData(),
      slots: createDefaultPlaybookData().slots.map((slot) =>
        slot.index === 7
          ? { ...slot, customLabel: "Late slot" }
          : slot,
      ),
    };

    const resized = resizePlaybookLayout(data, { rows: 1, columns: 3 });

    expect(resized.layout).toEqual({ rows: 1, columns: 3 });
    expect(resized.pageCount).toBe(3);
    expect(resized.slots[7].customLabel).toBe("Late slot");
  });

  it("rejects layout changes that would drop assigned slots past the ten-page cap", () => {
    const data = resizePlaybookSlots(createDefaultPlaybookData(), 10);
    data.slots[79] = {
      ...data.slots[79],
      customLabel: "Last slot",
    };

    expect(() => resizePlaybookLayout(data, { rows: 1, columns: 3 })).toThrow(/too small/);
  });

  it("randomizes all fixed color starts", () => {
    const random = vi.spyOn(Math, "random");
    random
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0.1)
      .mockReturnValueOnce(0.2)
      .mockReturnValueOnce(0.3)
      .mockReturnValueOnce(0.98);

    const starts = generateRandomStarts();
    expect(Object.keys(starts)).toEqual([...PLAYBOOK_CODE_COLORS]);
    expect(starts).toEqual({ Yellow: 1, Red: 10, Blue: 20, Green: 30, White: 98 });

    random.mockRestore();
  });
});
