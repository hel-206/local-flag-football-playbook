import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const styles = readFileSync(join(process.cwd(), "src/styles.css"), "utf8");

function declarationsFor(selector: string): string[] {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return Array.from(
    styles.matchAll(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`, "g")),
    (match) => match[1],
  );
}

describe("field container corner styling", () => {
  it.each([
    ".field-column",
    ".field-frame",
    ".play-field",
    ".play-card",
    ".play-card__preview",
    ".play-card__preview-svg",
  ])("keeps %s corners square", (selector) => {
    expect(declarationsFor(selector).join("\n")).toMatch(/border-radius:\s*0px;/);
  });

  it("keeps the shared sidebar and field-column rule from rounding field columns", () => {
    const sharedRule = declarationsFor(".sidebar,\n.field-column").join("\n");

    expect(sharedRule).not.toMatch(/border-radius/);
  });
});

describe("responsive layout rules", () => {
  it("does not force a desktop-only body width", () => {
    expect(declarationsFor("body").join("\n")).not.toMatch(/min-width:\s*1000px/);
  });

  it("allows the field frame to shrink below the old desktop minimum", () => {
    expect(declarationsFor(".field-frame").join("\n")).toMatch(/min-width:\s*0/);
    expect(declarationsFor(".field-frame").join("\n")).not.toMatch(/min-width:\s*480px/);
  });

  it("defines tablet and phone breakpoints for shell, editor, nav, and playbooks", () => {
    expect(styles).toContain("@media (max-width: 1024px)");
    expect(styles).toContain("@media (max-width: 900px)");
    expect(styles).toContain("@media (max-width: 767px)");
    expect(styles).toContain(".app-shell--expanded");
    expect(styles).toContain(".workspace");
    expect(styles).toContain(".nav-sidebar--open");
    expect(styles).toContain(".playbooks-layout");
  });

  it("moves the simulation timeline under the field in stacked editor layouts", () => {
    expect(declarationsFor(".field-simulation-timeline").join("\n")).toMatch(/display:\s*none/);
    expect(declarationsFor(".field-simulation-timeline").join("\n")).toMatch(/display:\s*block/);
    expect(declarationsFor(".route-panel .simulation-timeline").join("\n")).toMatch(/display:\s*none/);
  });

  it("keeps mobile route edit actions directly under the field in a compact row", () => {
    const underFieldRules = declarationsFor(".route-edit-actions--under-field").join("\n");

    expect(underFieldRules).toMatch(/grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
    expect(underFieldRules).toMatch(/width:\s*min\(100%,\s*620px\)/);
    expect(underFieldRules).toMatch(/margin:\s*10px auto 0/);
  });

  it("keeps the playbook page picker from widening phone layouts", () => {
    const pagePickerRules = declarationsFor(".page-picker").join("\n");

    expect(declarationsFor(".playbooks-layout").join("\n")).toMatch(/min-width:\s*0/);
    expect(declarationsFor(".playbook-list,\n.playbook-builder,\n.playbook-preview").join("\n")).toMatch(/min-width:\s*0/);
    expect(declarationsFor(".slot-editor__heading").join("\n")).toMatch(/min-width:\s*0/);
    expect(pagePickerRules).toMatch(/max-width:\s*100%/);
    expect(pagePickerRules).toMatch(/min-width:\s*0/);
    expect(declarationsFor(".page-picker__button").join("\n")).toMatch(/flex:\s*0 0 auto/);
  });

  it("keeps playbook slots in a dynamic wrist-coach-style grid on phones", () => {
    const slotPickerRules = declarationsFor(".slot-picker").join("\n");
    const slotButtonRules = declarationsFor(".slot-picker__slot").join("\n");

    expect(slotPickerRules).toMatch(/grid-template-columns:\s*repeat\(var\(--playbook-columns,\s*4\),\s*minmax\(0,\s*1fr\)\)/);
    expect(slotPickerRules).not.toMatch(/grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(slotButtonRules).toMatch(/place-content:\s*center/);
    expect(slotButtonRules).toMatch(/justify-items:\s*center/);
    expect(slotButtonRules).toMatch(/text-align:\s*center/);
  });

  it("does not keep a fixed desktop minimum for the editor field column", () => {
    expect(declarationsFor(".workspace").join("\n")).not.toMatch(/minmax\(620px,\s*1fr\)/);
  });
});

describe("route styling", () => {
  it("keeps audible route segments thinner than normal routes", () => {
    expect(declarationsFor(".route-segment.audible-route").join("\n")).toMatch(
      /stroke-width:\s*3\.024/,
    );
    expect(declarationsFor(".route-segment.audible-route.selected").join("\n")).toMatch(
      /stroke-width:\s*4\.536/,
    );
  });

  it("renders secondary route segments as dashed lines", () => {
    expect(declarationsFor(".route-segment.secondary-route").join("\n")).toMatch(
      /stroke-dasharray:\s*18 12/,
    );
    expect(declarationsFor(".play-card__route--secondary").join("\n")).toMatch(
      /stroke-dasharray:\s*18 12/,
    );
  });
});

describe("wrist-coach print styles", () => {
  it("renders wrist pages as a dynamic print grid", () => {
    expect(declarationsFor(".wrist-page__grid").join("\n")).toMatch(/grid-template-columns:\s*repeat\(var\(--playbook-columns,\s*4\),\s*minmax\(0,\s*1fr\)\)/);
    expect(declarationsFor(".wrist-page__grid").join("\n")).toMatch(/grid-template-rows:\s*repeat\(var\(--playbook-rows,\s*2\),\s*minmax\(0,\s*1fr\)\)/);
    expect(declarationsFor(".wrist-page__grid").join("\n")).toMatch(/gap:\s*1px/);
  });

  it("hides app chrome for print", () => {
    expect(styles).toContain("@media print");
    expect(styles).toContain(".nav-sidebar");
    expect(styles).toContain("display: none !important");
  });
});
