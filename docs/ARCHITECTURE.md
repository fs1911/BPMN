# Architecture notes

## Data flow

```
   UI (React + bpmn-js)          Modeler · Toolbar · Panels · AiPanel
          │ actions ▲ issues + review
          ▼         │
   zustand store (src/state) ───── POST /api/generate ─────▶ Worker (server/llm.ts)
          │         ▲        ◀── Claude SSE, passed through ──    └─▶ Claude API
   saveXML│         │importXML
          ▼         │
   src/core (no DOM): model · layout · routing · validation · xml · ai
```

bpmn-js owns the live diagram and its undo stack. Engine operations (AI
generation, cleanup, validation) read the diagram via `saveXML` → `importBpmn`
and write back via `exportBpmn` → `importXML`.

Consequence: every engine operation re-imports the whole diagram, which resets
bpmn-js' undo stack (AI results are guarded by the accept/reject preview; the
cleanup actions are not) and drops anything the engine's XML model does not
carry (e.g. vendor extension attributes).

## Layout + routing (`src/core/layout`, `src/core/routing`)

Auto-layout (`autoLayout`) routes forward flows *inside* the layered layout —
the approach professional BPMN tools use — and only loops with A*:

1. **Ranks** by longest path over forward edges (back edges found by DFS and
   removed), so a loop never drags its target into a later column.
2. **Dummy nodes** for every rank a long edge skips: the edge reserves a slot in
   each column it passes, so it cannot run through shapes, and it takes part in
   crossing reduction.
3. **Crossing reduction**: weighted-median sweeps + transpose, constrained so
   nodes stay in their lane; run from several start orders (multi-start), best
   kept.
4. **Y assignment** inside lane bands (median pulls, overlap resolution, chain
   straightening → straight main flow, straight long edges). Lanes get extra
   height for loop channels.
5. **Ports**: activities use left/right sides (fanned when shared); gateways
   and events their real corners — a split sends its outer branches out of the
   top/bottom corner, a join takes them in the same way (only if that column
   is free).
6. **Corridor tracks**: every vertical segment between two columns gets its own
   track; tracks are ordered to minimise crossings, and corridors widen to fit
   their tracks and branch labels.
7. **Two variants** for lanes (long cross-lane flows run in the source lane vs.
   the target lane) are computed; the better-measured one wins.

**A\* router** (`router.ts`) — for loops after auto-layout and for all flows in
*Kanten aufräumen* (manual layouts): direction-aware A\* with turn penalty;
horizontal and vertical occupancy tracked separately (running along another
flow = prohibitive, crossing it = penalty); candidate ports (gateway corners,
side points) chosen by the search; confined to the pool; off-grid ports snapped;
a rip-up-and-reroute pass for edges that still cross.

**Crossing reduction beyond ordering.** `layered.ts` lays independent
components (no flow between them) one after another (`separateComponents`)
and ranks link event pairs as if the jump were a flow, with the catching event
pulled directly before its target. `lane-order.ts` proposes the lane order
with the smallest weighted lane distance (exhaustive, 3–7 lanes); `ai/graph.ts`
keeps it only with fewer crossings. `repairCrossings` (`index.ts`) re-routes
crossing flows one at a time with a high crossing penalty, accepted only if
crossings drop without new hard defects. The router makes running along a lane
border expensive (a flow on the border reads as belonging to both lanes).
`links.ts` (`linkCrossings`, on request): cuts the most crossed flow into a
throw/catch link pair named "A – <target>", re-lays out, keeps it only if the
crossings drop and no long detour appears; at most four pairs.

**Text sizes** (`text.ts`): widths per letter class (wide M/W, capitals,
narrow i/l), word wrap that never splits a word. Tasks get at least the width
of their longest word; external labels (events, gateways, systems) widen
beyond 90 px for one long word. bpmn-js itself wraps external labels at a
fixed 90 px and then splits words ("ProjectPowerPac|k"): `ui/bpmn/wide-labels.ts`
widens that wrap width the same way. Systems below a step reserve the height of
their names and, side by side, the width; the step keeps that width. Flows whose
end no longer touches its shape after the reserved room is handed back are
re-routed (`reattachFlows`).

**Labels** (`labels.ts`): node labels and branch conditions placed next to the
gateway exit, avoiding shapes, flows, lane name strips and other labels.

**Guarantees by construction** (verified on 10 000 random processes, see
README): no two flows share a track (one track per vertical segment per
corridor; same-y conflicts are forbidden in the exact track ordering and
resolved by nudging an activity port when a swap makes them unavoidable),
corner routes reserve their column stretch, A* treats running along another
flow as prohibitive and never leaves the pool. Crossings are minimised
(multi-start median/transpose/sifting ordering, exact DP track order,
all-or-nothing corner trunks, A* crossing penalty) but not zero in general.

**Measured quality** (`metrics.ts`): crossings, overlaps, bundles (flows sharing
one gateway corner — standard notation, counted separately), shape hits, flows
outside the pool, node overlaps, label collisions, bends, length.
`npm run bench:layout` prints them for the corpus in `test/fixtures`;
`test/layout-quality.test.ts` gates them.

## Process description + PDF (`src/core/describe`, `src/ui/export/pdf.ts`)

`describeProcess(model)` derives a Q.wiki/Signavio-style description from the
diagram: header fields (placeholders for what a diagram cannot know: purpose,
scope, owner), summary and main path, triggers/outcomes, roles with their
steps, a numbered step table (reading order; short end branches right after
their decision; joins after all branches; loops marked) and open points
(validation issues, missing documentation, AI clarification questions). It is
deterministic — nothing is invented. Element documentation (properties panel →
*Dokumentation*) flows into the step table.

`buildProcessPdf` renders the diagram as vector graphics (bpmn-js SVG →
svg2pdf, A4/A3 landscape by size) plus the description as tables (jsPDF +
autotable), with a running footer. The PDF libraries are loaded on demand.

## Simulation and the standard (`src/core/simulation`, `src/core/validation`)

`net.ts` holds the token rules of ISO/IEC 19510, clause 13 (OR join by
table 13.3, activity splits by 13.3.1, complex gateway like an OR join), shared
by the exhaustive check (`soundness.ts`) and the run-through (`scenarios.ts`);
`names.ts` names unnamed elements by their place. `validator.ts` tags every
rule of the standard with its clause (`norm`) and recommendations with
`style`; the panel shows "Norm …" / "Stil". Regression cases: `test/norm.test.ts`
and the real process `BAUETAPPE` in `test/fixtures/processes.ts`.

## AI pipeline (`src/core/ai`)

**LLM path (primary).** `remote.ts` posts the text to `server/llm.ts` (Cloudflare
Worker, or Netlify edge function), which calls Claude with a fixed prompt and
a JSON schema (`graph-schema.ts`) via structured outputs and passes Claude's
event stream through unparsed; `stream.ts` reads it in the browser (progress,
stop reason, fallback continuation, errors). The result is a *Graph IR* — nodes, flows, lanes —
so alternative paths with their own activities, parallel split/join and merges
are expressible. `graph.ts` sanitizes it (unknown ids/types, dangling paths,
missing start/end; every repair is recorded) and maps it to a BpmnModel. The
LLM only emits JSON; it never writes BPMN or touches the canvas.

**AI editing.** `edit.ts` converts the current diagram to Graph IR with its
real element ids (`modelToGraphIR`); the server sends it with the
instruction under a separate edit prompt (same modelling rules, "smallest
change, keep ids"); `applyEditedGraph` maps the returned IR with those ids,
carries over what the IR does not hold (documentation, markers, event
triggers outside the AI format such as link or compensation) and passes the previous vertical positions to the
layout as its first crossing-reduction start (`preferOrder`) — ties keep the
old arrangement. `diffGraphs` yields added/changed/removed ids for the preview
highlight and the chat summary.

**Boundary events.** Nodes of type `boundaryEvent` carry `attachedTo`
(activity id) and `interrupting`; the sanitizer enforces ISO/IEC 19510,
10.5.4 (host must be an activity, no incoming flow, error and other triggers
always interrupting) and records every repair. The layout ranks the
exception path as if it started at the host (temporary proxy flows in
`layoutScope`), so it sits behind the activity instead of at the far left.

**Scope check.** `checkScopeViaLlm` (server mode `scope`: own prompt, small
`SCOPE_SCHEMA`, effort low) runs before generating from texts of 500+
characters. Several processes → the store keeps a `scopeChoice` and generates
nothing; the chosen process goes to the generation as a `<focus>` block
(`focusFor`), which the system prompt honours.

**Improvements.** `improvements` in the Graph IR (kind, title, description,
node ids) → `ReviewReport.improvements` with diagram ids. The prompt forbids
building them into the graph; `applyImprovement` sends one as an edit
instruction (preview), `dismissImprovement` marks it. Every AI edit (an
instruction, answers to questions, applying a suggestion, the self-correction)
sends the open suggestions inside the current graph; the edit prompt asks for
the complete updated list (resolved ones dropped, new ones only with a concrete
reason). `improvements.ts` merges it: applied and dismissed suggestions stay
marked and never come back as open; "Verwerfen" restores the earlier list.

**Self-correction.** `correct.ts`: `normViolations` = errors with a clause of
the standard (rule checks + simulation deadlock / double run, 14.1). With the
switch on, `generateViaLlm` sends them once as an edit instruction and keeps
the result only if it has fewer violations; the review says what happened.

**Offline path (fallback).** `extract.ts` (rule-based NL → step-list IR) →
`map.ts`. The step-list IR can only express a linear main path whose branches
loop back or end, which is why it is not used as the LLM contract.

**Quality.** `quality.ts` assesses the *produced diagram* for both paths —
sentence fragments as names, gateways that don't branch, unlabeled XOR exits,
unreachable nodes, and mismatches with the text (parallel/conditional cues
without matching gateways, far fewer activities than sentences). Confidence is
derived from these findings, which the review panel lists.

`instructions.ts` applies rule-based in-place updates. Every element keeps
`provenance` (a source quote) and the IR lists `assumptions`/`ambiguities`
instead of inventing process logic.
