import type { GraphImprovement } from "./graph-schema";
import type { Improvement } from "./types";

/**
 * Improvement suggestions across AI edits (answers to questions, instructions,
 * applying a suggestion): the AI returns the updated list of open suggestions
 * for the changed process; what the owner already applied or dismissed stays
 * marked and never comes back as open.
 */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();

/** The open suggestions, in the AI format (element ids = diagram ids when editing). */
export function openImprovementsForAi(list?: Improvement[]): GraphImprovement[] {
  return (list ?? []).filter((x) => !x.status).map((x) => ({ kind: x.kind, title: x.title, description: x.description, elements: x.elementIds ?? [] }));
}

/**
 * prev: the list before the edit (with statuses); next: the AI's list after
 * it (undefined: the edit said nothing about suggestions → keep prev);
 * applied: the suggestion this edit carried out.
 */
export function mergeImprovements(prev: Improvement[] | undefined, next: Improvement[] | undefined, applied?: Improvement): Improvement[] | undefined {
  const closed = (prev ?? []).filter((x) => x.status && (!applied || norm(x.title) !== norm(applied.title)));
  if (applied) closed.push({ ...applied, status: "applied" });
  if (!next) {
    const open = (prev ?? []).filter((x) => !x.status && (!applied || norm(x.title) !== norm(applied.title)));
    return prev || applied ? [...open, ...closed] : undefined;
  }
  const done = new Set(closed.map((x) => norm(x.title)));
  const fresh = next.filter((x) => !done.has(norm(x.title))).map(({ status: _s, ...x }) => x);
  const list = [...fresh, ...closed];
  return list.length ? list : [];
}
