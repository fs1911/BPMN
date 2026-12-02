import { describe, expect, it } from "vitest";
import { mapGraphToModel, sanitizeGraphIR } from "../src/core/ai";
import { measureLayout } from "../src/core";
import { PROJEKT } from "./fixtures/processes";
import { externalLabelSize, longestWordWidth, textWidth } from "../src/core/layout/text";

/**
 * Long single words (system names, German compounds) must not be broken in
 * the middle: bpmn-js breaks a word only when its box is narrower than the
 * word. Labels of systems below a step must not run into flows or each other.
 */
const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("text sizes", () => {
  it("wide letters count more; a long word widens a label instead of being broken", () => {
    expect(textWidth("MMMM", 11)).toBeGreaterThan(textWidth("iiii", 11) * 2);
    const l = externalLabelSize("TPG ProjectPowerPack");
    expect(l.w).toBeGreaterThanOrEqual(longestWordWidth("TPG ProjectPowerPack", 11));
    expect(externalLabelSize("Abacus").h).toBe(18);
  });

  const { model } = mapGraphToModel(sanitizeGraphIR(PROJEKT).ir);
  const nodes = Object.values(model.nodes);

  it("tasks are wide enough for their longest word", () => {
    for (const n of nodes.filter((x) => x.type.endsWith("Task")))
      expect(n.bounds.width - 10, n.name).toBeGreaterThanOrEqual(longestWordWidth(n.name!, 12));
  });

  it("system names below their step: whole words, clear of flows, shapes and each other", () => {
    const stores = nodes.filter((n) => n.type === "dataStoreReference");
    expect(stores).toHaveLength(6);
    for (const s of stores) {
      const lb = s.labelBounds!;
      expect(lb.width).toBeGreaterThanOrEqual(longestWordWidth(s.name!, 11));
      for (const o of nodes.filter((x) => x !== s && x.type !== "dataStoreReference")) expect(overlap(lb, o.bounds), `${s.name} label on ${o.name}`).toBe(false);
      for (const o of stores.filter((x) => x !== s)) expect(overlap(lb, o.labelBounds!), `labels of ${s.name} and ${o.name}`).toBe(false);
      for (const e of Object.values(model.edges).filter((x) => x.type === "sequenceFlow"))
        for (let i = 0; i < e.waypoints!.length - 1; i++) {
          const [a, b] = [e.waypoints![i], e.waypoints![i + 1]];
          const seg = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x) || 1, height: Math.abs(a.y - b.y) || 1 };
          expect(overlap(seg, lb), `flow through label ${s.name}`).toBe(false);
        }
    }
    const m = measureLayout(model);
    expect(m.crossings + m.overlaps + m.shapeHits + m.nodeOverlaps + m.outsidePool).toBe(0);
  });
});
