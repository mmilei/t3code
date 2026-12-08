import type {
  AgentRunGraph,
  AgentRunNode,
  AgentRunNodeKind,
  AgentRunStatus,
} from "./agentRunTypes";

export const NODE_W = 168;
export const NODE_H = 44;
const COL_GAP = 52;
const ROW_GAP = 12;
const PAD_X = 16;
export const HEADER_H = 30;
const LOOP_BAND = 30;
const PAD_BOTTOM = 16;
const MAX_SIBLINGS = 8;
const SHOWN_WHEN_CAPPED = 6;
const CORNER = 8;
const JUDGE_ID = "judge";

export type FlowSlots = ReadonlyMap<string, ReadonlyArray<string>>;
export type EdgeTone = "working" | "waiting" | "neutral";

export type FlowBox =
  | { readonly kind: "node"; readonly id: string; readonly x: number; readonly y: number }
  | {
      readonly kind: "more";
      readonly id: string;
      readonly x: number;
      readonly y: number;
      readonly hiddenIds: ReadonlyArray<string>;
      readonly working: number;
    }
  | {
      readonly kind: "judge";
      readonly id: typeof JUDGE_ID;
      readonly x: number;
      readonly y: number;
    };

export type FlowColumnHeader =
  | { readonly type: "orchestrator" }
  | { readonly type: "goal" }
  | {
      readonly type: "phase";
      readonly phaseIndex: number;
      readonly title: string | null;
    }
  | { readonly type: "kind"; readonly kind: AgentRunNodeKind | "mixed" };

export interface FlowColumn {
  readonly col: number;
  readonly x: number;
  readonly header: FlowColumnHeader;
}

export interface FlowEdge {
  readonly id: string;
  readonly d: string;
  readonly arrow: string | null;
  readonly tone: EdgeTone;
  readonly style: "flow" | "more" | "retry" | "loop";
  readonly label: { readonly x: number; readonly y: number } | null;
}

export interface FlowLayout {
  readonly width: number;
  readonly height: number;
  readonly columns: ReadonlyArray<FlowColumn>;
  readonly boxes: ReadonlyArray<FlowBox>;
  readonly edges: ReadonlyArray<FlowEdge>;
  /** Which siblings each capped group showed, in slot order: pass it back so nothing moves. */
  readonly slots: FlowSlots;
  /** Nodes drawn as the retry of an earlier failed sibling with the same title. */
  readonly retryTargets: ReadonlySet<string>;
}

export function sameSlots(a: FlowSlots, b: FlowSlots): boolean {
  if (a.size !== b.size) return false;
  for (const [key, ids] of a) {
    const other = b.get(key);
    if (other === undefined || other.length !== ids.length) return false;
    if (ids.some((id, index) => id !== other[index])) return false;
  }
  return true;
}

function edgeTone(status: AgentRunStatus): EdgeTone {
  switch (status) {
    case "needs_you":
      return "waiting";
    case "working":
    case "preparing":
    case "asks_coordinator":
    case "waiting_thread":
      return "working";
    default:
      return "neutral";
  }
}

const TONE_PRIORITY: Record<EdgeTone, number> = { neutral: 0, working: 1, waiting: 2 };

function strongestTone(tones: ReadonlyArray<EdgeTone>): EdgeTone {
  return tones.reduce<EdgeTone>(
    (best, tone) => (TONE_PRIORITY[tone] > TONE_PRIORITY[best] ? tone : best),
    "neutral",
  );
}

function urgency(status: AgentRunStatus): number {
  if (status === "needs_you") return 0;
  if (status === "failed" || status === "limited") return 1;
  return edgeTone(status) === "working" ? 2 : 3;
}

/**
 * Up to MAX_SIBLINGS everything shows in arrival order. Past that, the most urgent
 * SHOWN_WHEN_CAPPED show, and a node that was already drawn keeps its slot.
 */
function pickShown(
  ids: ReadonlyArray<string>,
  nodes: ReadonlyMap<string, AgentRunNode>,
  previous: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  if (ids.length <= MAX_SIBLINGS) return ids;
  const arrival = new Map(ids.map((id, index) => [id, index]));
  const arrivalOf = (id: string) => arrival.get(id) ?? 0;
  const top = ids
    .toSorted(
      (a, b) =>
        urgency(nodes.get(a)!.status) - urgency(nodes.get(b)!.status) ||
        (nodes.get(b)!.startedAtMs ?? 0) - (nodes.get(a)!.startedAtMs ?? 0) ||
        arrivalOf(a) - arrivalOf(b),
    )
    .slice(0, SHOWN_WHEN_CAPPED);
  if (previous === undefined) return top.toSorted((a, b) => arrivalOf(a) - arrivalOf(b));
  const topSet = new Set(top);
  const kept = previous
    .slice(0, SHOWN_WHEN_CAPPED)
    .map((id) => (topSet.has(id) && arrival.has(id) ? id : null));
  const fresh = top.filter((id) => !kept.includes(id));
  return [...kept.map((id) => id ?? fresh.shift()), ...fresh].filter(
    (id): id is string => id !== undefined && id !== null,
  );
}

function elbow(x1: number, y1: number, x2: number, y2: number, xm: number): string {
  const dy = y2 - y1;
  if (Math.abs(dy) < 1) return `M${x1},${y1}H${x2}`;
  const s = Math.sign(dy);
  const r = Math.max(0, Math.min(CORNER, Math.abs(dy) / 2, xm - x1, x2 - xm));
  return `M${x1},${y1}H${xm - r}Q${xm},${y1} ${xm},${y1 + s * r}V${y2 - s * r}Q${xm},${y2} ${xm + r},${y2}H${x2}`;
}

const arrowRight = (x: number, y: number) => `M${x - 6},${y - 3.5}L${x},${y}L${x - 6},${y + 3.5}`;
const arrowLeft = (x: number, y: number) => `M${x + 6},${y - 3.5}L${x},${y}L${x + 6},${y + 3.5}`;
const arrowDown = (x: number, y: number) => `M${x - 3.5},${y - 6}L${x},${y}L${x + 3.5},${y - 6}`;

interface Entry {
  readonly id: string;
  readonly col: number;
  readonly parentId: string;
  readonly seq: number;
  readonly more: ReadonlyArray<string> | null;
  /** later phases of a workflow are joined by one connector, not one arrow per agent */
  readonly bus: boolean;
}

interface Group {
  readonly col: number;
  readonly shown: ReadonlyArray<string>;
  readonly moreId: string | null;
}

export function layoutAgentFlow(graph: AgentRunGraph, previous: FlowSlots = new Map()): FlowLayout {
  const { nodes, rootId } = graph;
  const goal = graph.goal;
  const firstChildCol = goal === null ? 1 : 2;

  const entries: Entry[] = [];
  const groups: Group[] = [];
  const workflowGroups = new Map<string, Group[]>();
  const columnMembers = new Map<number, string[]>();
  const slots = new Map<string, ReadonlyArray<string>>();
  let seq = 0;

  const member = (col: number, ids: ReadonlyArray<string>) => {
    columnMembers.set(col, [...(columnMembers.get(col) ?? []), ...ids]);
  };

  const visit = (id: string, col: number) => {
    const kids = (graph.childrenOf.get(id) ?? []).filter((kid) => nodes.has(kid));
    if (kids.length === 0) return;
    const parent = nodes.get(id)!;
    const phaseOf = (kid: string) => {
      const node = nodes.get(kid)!;
      return parent.kind === "workflow" && node.kind === "workflow_agent"
        ? (node.phase?.index ?? -1)
        : -1;
    };
    const byPhase = new Map<number, string[]>();
    for (const kid of kids) {
      const key = parent.kind === "workflow" ? phaseOf(kid) : 0;
      byPhase.set(key, [...(byPhase.get(key) ?? []), kid]);
    }
    const ordered = [...byPhase].toSorted(([a], [b]) => a - b);
    ordered.forEach(([phaseKey, ids], ordinal) => {
      const groupKey = `${id}|${phaseKey}`;
      const groupCol = col + 1 + (parent.kind === "workflow" ? ordinal : 0);
      const shown = pickShown(ids, nodes, previous.get(groupKey));
      if (ids.length > MAX_SIBLINGS) slots.set(groupKey, shown);
      const hidden = ids.filter((kid) => !shown.includes(kid));
      const bus = parent.kind === "workflow" && ordinal > 0;
      member(groupCol, ids);
      for (const kid of shown) {
        entries.push({ id: kid, col: groupCol, parentId: id, seq: seq++, more: null, bus });
        visit(kid, groupCol);
      }
      const moreId = hidden.length > 0 ? `more:${groupKey}` : null;
      if (moreId !== null) {
        entries.push({ id: moreId, col: groupCol, parentId: id, seq: seq++, more: hidden, bus });
      }
      const group = { col: groupCol, shown, moreId };
      groups.push(group);
      if (parent.kind === "workflow") {
        workflowGroups.set(id, [...(workflowGroups.get(id) ?? []), group]);
      }
    });
  };
  visit(rootId, firstChildCol - 1);

  const rowOf = new Map<string, number>([[rootId, 0]]);
  if (goal !== null) rowOf.set(JUDGE_ID, 0);
  const columnsInUse = [...new Set(entries.map((entry) => entry.col))].toSorted((a, b) => a - b);
  for (const col of columnsInUse) {
    const list = entries
      .filter((entry) => entry.col === col)
      .toSorted(
        (a, b) => (rowOf.get(a.parentId) ?? 0) - (rowOf.get(b.parentId) ?? 0) || a.seq - b.seq,
      );
    let next = goal !== null && col === firstChildCol ? 1 : 0;
    for (const entry of list) {
      const row = Math.max(rowOf.get(entry.parentId) ?? 0, next);
      rowOf.set(entry.id, row);
      next = row + 1;
    }
  }

  const top = HEADER_H + (goal === null ? 0 : LOOP_BAND);
  const colX = (col: number) => PAD_X + col * (NODE_W + COL_GAP);
  const rowY = (row: number) => top + row * (NODE_H + ROW_GAP);
  const colOf = new Map<string, number>([[rootId, 0]]);
  for (const entry of entries) colOf.set(entry.id, entry.col);
  if (goal !== null) colOf.set(JUDGE_ID, 1);
  const at = (id: string) => ({
    x: colX(colOf.get(id) ?? 0),
    y: rowY(rowOf.get(id) ?? 0),
  });
  const rightOf = (id: string) => at(id).x + NODE_W;
  const midOf = (id: string) => at(id).y + NODE_H / 2;
  const toneOfBox = (id: string): EdgeTone =>
    nodes.has(id) ? edgeTone(nodes.get(id)!.status) : "neutral";

  const boxes: FlowBox[] = [{ kind: "node", id: rootId, ...at(rootId) }];
  if (goal !== null) boxes.push({ kind: "judge", id: JUDGE_ID, ...at(JUDGE_ID) });
  for (const entry of entries) {
    if (entry.more === null) {
      boxes.push({ kind: "node", id: entry.id, ...at(entry.id) });
    } else {
      boxes.push({
        kind: "more",
        id: entry.id,
        ...at(entry.id),
        hiddenIds: entry.more,
        working: entry.more.filter(
          (hiddenId) => edgeTone(nodes.get(hiddenId)!.status) === "working",
        ).length,
      });
    }
  }

  const edges: FlowEdge[] = [];
  const flow = (
    id: string,
    d: string,
    arrow: string | null,
    tone: EdgeTone,
    style: FlowEdge["style"] = "flow",
  ) => edges.push({ id, d, arrow, tone, style, label: null });

  if (goal !== null) {
    const x1 = rightOf(rootId);
    const x2 = at(JUDGE_ID).x;
    const y = midOf(rootId);
    flow(
      `${rootId}>${JUDGE_ID}`,
      elbow(x1, y, x2, y, x1 + COL_GAP / 2),
      arrowRight(x2, y),
      goal.status === "active" ? "working" : "neutral",
    );
  }

  for (const entry of entries) {
    if (entry.bus) continue;
    const x1 = rightOf(entry.parentId);
    const y1 = midOf(entry.parentId);
    const x2 = at(entry.id).x;
    const y2 = midOf(entry.id);
    flow(
      `${entry.parentId}>${entry.id}`,
      elbow(x1, y1, x2, y2, x1 + COL_GAP / 2),
      arrowRight(x2, y2),
      toneOfBox(entry.id),
      entry.more === null ? "flow" : "more",
    );
  }

  for (const [workflowId, list] of workflowGroups) {
    for (let k = 0; k < list.length - 1; k++) {
      const from = list[k]!;
      const to = list[k + 1]!;
      const right = colX(from.col) + NODE_W;
      const hub = right + COL_GAP / 2;
      const sourceMids = from.shown.map(midOf);
      const hubY = (Math.min(...sourceMids) + Math.max(...sourceMids)) / 2;
      const targets = [...to.shown, ...(to.moreId === null ? [] : [to.moreId])];
      const tone = strongestTone(to.shown.map(toneOfBox));
      for (const source of from.shown) {
        flow(
          `bus:${workflowId}:${k}:${source}`,
          elbow(right, midOf(source), hub, hubY, right + 14),
          null,
          tone,
        );
      }
      const left = colX(to.col);
      for (const target of targets) {
        const y = midOf(target);
        flow(
          `bus:${workflowId}:${k}:>${target}`,
          elbow(hub, hubY, left, y, left - 14),
          arrowRight(left, y),
          toneOfBox(target),
          target === to.moreId ? "more" : "flow",
        );
      }
    }
  }

  const retryTargets = new Set<string>();
  for (const group of groups) {
    group.shown.forEach((id, index) => {
      const source = nodes.get(id)!;
      if (source.status !== "failed") return;
      const target = group.shown
        .slice(index + 1)
        .find((other) => nodes.get(other)!.title === source.title);
      if (target === undefined) return;
      retryTargets.add(target);
      const right = at(id).x + NODE_W;
      const lane = right + 9;
      const yA = at(id).y + NODE_H - 8;
      const yB = at(target).y + 8;
      edges.push({
        id: `retry:${id}>${target}`,
        d: `M${right},${yA}H${lane - 5}Q${lane},${yA} ${lane},${yA + 5}V${yB - 5}Q${lane},${yB} ${lane - 5},${yB}H${right}`,
        arrow: arrowLeft(right, yB),
        tone: "neutral",
        style: "retry",
        label: null,
      });
    });
  }

  if (goal !== null && goal.status === "active") {
    const rootCx = at(rootId).x + NODE_W / 2;
    const judge = at(JUDGE_ID);
    const judgeCx = judge.x + NODE_W / 2;
    const loopY = HEADER_H + 12;
    edges.push({
      id: `${JUDGE_ID}>${rootId}`,
      d: `M${judgeCx},${judge.y}V${loopY + CORNER}Q${judgeCx},${loopY} ${judgeCx - CORNER},${loopY}H${rootCx + CORNER}Q${rootCx},${loopY} ${rootCx},${loopY + CORNER}V${at(rootId).y}`,
      arrow: arrowDown(rootCx, at(rootId).y),
      tone: "working",
      style: "loop",
      label: { x: (judgeCx + rootCx) / 2, y: loopY },
    });
  }

  const paintOrder = (edge: FlowEdge) =>
    edge.style === "retry" || edge.style === "loop" ? 3 : TONE_PRIORITY[edge.tone];
  edges.sort((a, b) => paintOrder(a) - paintOrder(b));

  const columns: FlowColumn[] = [
    { col: 0, x: colX(0), header: { type: "orchestrator" } },
    ...(goal === null ? [] : [{ col: 1, x: colX(1), header: { type: "goal" } as const }]),
    ...columnsInUse.map((col): FlowColumn => {
      const members = (columnMembers.get(col) ?? []).map((id) => nodes.get(id)!);
      const kinds = new Set(members.map((node) => node.kind));
      const phases = new Set(members.map((node) => node.phase?.index ?? null));
      const [onlyPhase] = phases;
      const header: FlowColumnHeader =
        kinds.size === 1 && kinds.has("workflow_agent") && phases.size === 1 && onlyPhase != null
          ? {
              type: "phase",
              phaseIndex: onlyPhase,
              title: members.find((node) => node.phase?.title != null)?.phase?.title ?? null,
            }
          : { type: "kind", kind: kinds.size === 1 ? [...kinds][0]! : "mixed" };
      return { col, x: colX(col), header };
    }),
  ];

  const maxCol = Math.max(0, ...columnsInUse, goal === null ? 0 : 1);
  const maxRow = Math.max(0, ...rowOf.values());
  return {
    width: PAD_X * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP,
    height: rowY(maxRow) + NODE_H + PAD_BOTTOM,
    columns,
    boxes,
    edges,
    slots,
    retryTargets,
  };
}
