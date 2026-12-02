import { BpmnModel, cloneModel } from "../model";
import { DEFAULT_ROUTING, placeExternalPools, routeMessageFlows, routeScope, RouteOptions } from "../routing/router";
import { countCrossings } from "../geometry/geometry";
import { LayoutOptions, LayoutResult, contentBounds, fitLabelSizes, layoutScope } from "./layered";
import { placeLabels } from "./labels";
import { measureLayout } from "./metrics";
import { artifactLinks, placeArtifacts, reserveArtifactSpace, routeArtifactLinks } from "./artifacts";

export * from "./layered";
export { placeLabels } from "./labels";
export { measureLayout } from "./metrics";
export { STORE_SIZE } from "./artifacts";
export type { LayoutMetrics } from "./metrics";

export interface AutoLayoutOptions {
  layout?: Partial<LayoutOptions>;
  routing?: Partial<RouteOptions>;
}

/**
 * Full automatic cleanup for a scope: layered placement with integrated
 * routing of forward flows, A* routing of loops, message flows and labels.
 *
 * When the scope has lanes, long cross-lane flows can run in either the source
 * or the target lane; both variants are computed and the one with the better
 * measured quality (crossings, overlaps, bends, length) wins. Deterministic.
 */
export function autoLayout(
  model: BpmnModel,
  scope = model.rootProcessId,
  opts: AutoLayoutOptions = {},
): LayoutResult {
  fitLabelSizes(model, scope);
  // Systems / data next to their step: room is reserved during layout.
  const links = artifactLinks(model, scope);
  reserveArtifactSpace(model, links);
  const hasLanes = (model.processes[scope]?.lanes.length ?? 0) > 0;
  const small = Object.keys(model.nodes).length <= 150;
  const edgePolicies: Array<"source" | "target"> = opts.layout?.longEdgeLane
    ? [opts.layout.longEdgeLane]
    : hasLanes && small
      ? ["source", "target"]
      : ["source"]; // very large diagrams: one variant keeps the layout responsive
  const loopModes: Array<LayoutOptions["loopMode"]> = opts.layout?.loopMode
    ? [opts.layout.loopMode]
    : small
      ? hasLanes
        ? ["channel-target", "channel-source", "router"]
        : ["channel-target", "router"]
      : ["channel-target"];

  // Every variant is laid out and measured; the best-scoring one wins.
  const variants = edgePolicies.flatMap((longEdgeLane) => loopModes.map((loopMode) => ({ longEdgeLane, loopMode })));
  let best: { model: BpmnModel; result: LayoutResult; score: number } | undefined;
  let hasBackEdges = true;
  for (const v of variants) {
    // loop modes only differ when there are loops
    if (!hasBackEdges && v.loopMode !== loopModes[0]) continue;
    const candidate = variants.length > 1 ? cloneModel(model) : model;
    const result = layoutScope(candidate, scope, { ...opts.layout, ...v });
    hasBackEdges = result.backEdgeIds.size > 0;
    // Forward flows (and channel loops) are routed by the layout; A* handles the rest.
    routeScope(candidate, scope, opts.routing, { keep: result.routed });
    const score = layoutScore(candidate, scope);
    if (!best || score < best.score) best = { model: candidate, result, score };
  }
  if (best!.model !== model) copyGeometry(best!.model, model);
  repairCrossings(model, scope, opts.routing);
  placeArtifacts(model, links);
  // the room for systems is handed back: flows that left or entered a step
  // through that room (a loop from its top) are re-laid to the step's real border
  reattachFlows(model, scope, opts.routing);

  placeExternalPools(model, scope);
  routeMessageFlows(model);
  placeLabels(model, scope);
  return best!.result;
}

/**
 * Quality score (lower is better). Hard defects dominate; a crossing weighs
 * like a ~300 px detour — long lines around the whole diagram are at least as
 * hard to read as a crossing.
 */
export function layoutScore(model: BpmnModel, scope: string): number {
  const m = measureLayout(model, scope);
  return (
    10000 * (m.overlaps + m.shapeHits + m.nodeOverlaps + m.outsidePool) +
    300 * m.crossings +
    150 * m.bundles +
    20 * m.bends +
    m.detour +
    m.length / 20
  );
}

function copyGeometry(from: BpmnModel, to: BpmnModel): void {
  for (const [id, n] of Object.entries(from.nodes)) if (to.nodes[id]) to.nodes[id].bounds = { ...n.bounds };
  for (const [id, e] of Object.entries(from.edges)) {
    if (!to.edges[id]) continue;
    to.edges[id].waypoints = e.waypoints?.map((p) => ({ ...p }));
    to.edges[id].isBackEdge = e.isBackEdge;
  }
  for (const [id, l] of Object.entries(from.lanes)) if (to.lanes[id]) to.lanes[id].bounds = { ...l.bounds };
  for (const [id, p] of Object.entries(from.participants)) if (to.participants[id] && p.processRef) to.participants[id].bounds = { ...p.bounds };
}

/** Re-route only (flow cleanup) without moving any shape. */
export function rerouteOnly(model: BpmnModel, scope = model.rootProcessId, opts: AutoLayoutOptions = {}): void {
  routeScope(model, scope, opts.routing);
  routeArtifactLinks(model);
  routeMessageFlows(model);
  placeLabels(model, scope);
}

export { contentBounds };

/**
 * Crossings left after the layout: try each of the two flows again with the
 * router, where a crossing costs as much as a long detour. A new route is kept
 * only if the diagram then has fewer crossings and nothing got worse
 * (overlaps, lines through shapes or outside the pool) and the flow did not
 * become more than ~1 500 px longer. Crossings are allowed when unavoidable —
 * the aim is to avoid them.
 */
/** Sequence flows whose end no longer touches its shape are routed again (all others kept). */
function reattachFlows(model: BpmnModel, scope: string, routing: Partial<RouteOptions> = {}): void {
  const touches = (p: { x: number; y: number }, id: string) => {
    const b = model.nodes[id]?.bounds;
    if (!b) return true;
    const inX = p.x >= b.x - 2 && p.x <= b.x + b.width + 2;
    const inY = p.y >= b.y - 2 && p.y <= b.y + b.height + 2;
    const onEdge = Math.abs(p.x - b.x) <= 2 || Math.abs(p.x - b.x - b.width) <= 2 || Math.abs(p.y - b.y) <= 2 || Math.abs(p.y - b.y - b.height) <= 2;
    // gateways and events are reached at their bounding box or inside it (diamond / circle)
    return inX && inY && (onEdge || !/Task$|^task$|callActivity|subProcess/.test(model.nodes[id].type));
  };
  const seq = Object.values(model.edges).filter((e) => e.type === "sequenceFlow" && e.waypoints?.length && model.nodes[e.source]?.parent === scope);
  const detached = seq.filter((e) => !touches(e.waypoints![0], e.source) || !touches(e.waypoints![e.waypoints!.length - 1], e.target));
  if (!detached.length) return;
  for (const e of detached) e.waypoints = undefined;
  const ids = new Set(detached.map((e) => e.id));
  routeScope(model, scope, { ...DEFAULT_ROUTING, ...routing }, { keep: new Set(seq.map((e) => e.id).filter((id) => !ids.has(id))) });
}

function repairCrossings(model: BpmnModel, scope: string, routing: Partial<RouteOptions> = {}): void {
  const seq = () => Object.values(model.edges).filter((e) => e.type === "sequenceFlow" && e.waypoints && model.nodes[e.source]?.parent === scope);
  const hard = (m: ReturnType<typeof measureLayout>) => m.overlaps + m.shapeHits + m.outsidePool + m.nodeOverlaps;
  const pathLength = (pts: { x: number; y: number }[] = []) => pts.slice(1).reduce((s, p, i) => s + Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y), 0);
  for (let round = 0; round < 6; round++) {
    const edges = seq();
    const crossing = new Set<string>();
    for (let i = 0; i < edges.length; i++)
      for (let j = i + 1; j < edges.length; j++)
        if (countCrossings(edges[i].waypoints!, edges[j].waypoints!)) (crossing.add(edges[i].id), crossing.add(edges[j].id));
    if (!crossing.size) return;
    const before = measureLayout(model, scope);
    let improved = false;
    for (const id of crossing) {
      const e = model.edges[id];
      const old = e.waypoints;
      const keep = new Set(seq().map((x) => x.id).filter((x) => x !== id));
      e.waypoints = undefined;
      routeScope(model, scope, { ...DEFAULT_ROUTING, ...routing, crossPenalty: 60_000 }, { keep });
      const after = measureLayout(model, scope);
      if (after.crossings < before.crossings && hard(after) <= hard(before) && pathLength(e.waypoints) <= pathLength(old) + 1500) {
        improved = true;
        break;
      }
      e.waypoints = old;
    }
    if (!improved) return;
  }
}
export { linkCrossings, cutWithLink } from "./links";
export type { LinkResult } from "./links";
