import { describe, expect, it } from "vitest";
import { mergeImprovements, openImprovementsForAi, type Improvement } from "../src/core/ai";
import { GRAPH_EDIT_PROMPT } from "../src/core/ai/graph-schema";

/** Suggestions follow the process through AI edits (answers, instructions, applying one). */
const imp = (title: string, status?: Improvement["status"]): Improvement => ({ kind: "optimierung", title, description: `${title} …`, elementIds: ["Task_1"], ...(status ? { status } : {}) });

describe("improvement suggestions across edits", () => {
  it("only open ones go to the AI, with their diagram ids", () => {
    expect(openImprovementsForAi([imp("A"), imp("B", "dismissed"), imp("C", "applied")])).toEqual([{ kind: "optimierung", title: "A", description: "A …", elements: ["Task_1"] }]);
  });

  it("the AI's list replaces the open ones: resolved ones go, new ones come, closed ones stay marked", () => {
    const prev = [imp("Rechnung automatisch erfassen"), imp("Frist ergänzen"), imp("Doppelte Prüfung streichen", "dismissed")];
    const next = [imp("Frist ergänzen"), imp("Vier-Augen-Prinzip einführen"), imp("Doppelte Prüfung streichen")];
    expect(mergeImprovements(prev, next)!.map((x) => `${x.title}${x.status ? ` (${x.status})` : ""}`)).toEqual([
      "Frist ergänzen",
      "Vier-Augen-Prinzip einführen",
      "Doppelte Prüfung streichen (dismissed)",
    ]);
  });

  it("the applied suggestion is marked and not offered again, even if the AI repeats it", () => {
    const a = imp("Rechnung automatisch erfassen");
    const list = mergeImprovements([a, imp("Frist ergänzen")], [imp("Rechnung automatisch erfassen"), imp("Frist ergänzen")], a)!;
    expect(list.map((x) => `${x.title}${x.status ? ` (${x.status})` : ""}`)).toEqual(["Frist ergänzen", "Rechnung automatisch erfassen (applied)"]);
  });

  it("an empty answer clears the open ones; nothing before and nothing after stays nothing", () => {
    expect(mergeImprovements([imp("A"), imp("B", "dismissed")], [])!.map((x) => x.title)).toEqual(["B"]);
    expect(mergeImprovements(undefined, undefined)).toBeUndefined();
    expect(mergeImprovements(undefined, [])).toEqual([]);
  });

  it("the edit prompt asks for the updated complete list", () => {
    expect(GRAPH_EDIT_PROMPT).toMatch(/complete, current list of suggestions for the process AFTER the change/);
  });
});
