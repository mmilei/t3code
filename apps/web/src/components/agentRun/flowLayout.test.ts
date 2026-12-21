import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type {
  AgentRunGraph,
  AgentRunNode,
  AgentRunNodeKind,
  AgentRunStatus,
} from "./agentRunTypes";
import { layoutAgentFlow, type FlowLayout } from "./flowLayout";

const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("root");

function node(
  id: string,
  parentId: string | null,
  overrides: Partial<AgentRunNode> = {},
  kind: AgentRunNodeKind = "subagent",
  status: AgentRunStatus = "working",
): AgentRunNode {
  return {
    id,
    parentId,
    kind,
    title: id,
    status,
    model: null,
    runs: [],
    startedAtMs: null,
    endedAtMs: null,
    needs: null,
    tokens: null,
    cachedTokens: null,
    tokensAtLeast: false,
    toolCalls: null,
    phase: null,
    attempt: null,
    progressText: null,
    lastToolName: null,
    ref: { environmentId, threadId, hostThreadId: threadId, subagentId: null, runId: null },
    ...overrides,
  };
}

function graphOf(list: ReadonlyArray<AgentRunNode>): AgentRunGraph {
  const nodes = new Map(list.map((n) => [n.id, n]));
  const children = new Map<string, string[]>();
  for (const n of list) {
    if (n.parentId === null) continue;
    children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  }
  return {
    rootId: "root",
    nodes,
    childrenOf: children,
    modes: [],
    goal: null,
    unlinked: [],
    mayHaveMore: false,
    counts: {
      launched: list.length - 1,
      working: 0,
      needsYou: 0,
      failed: 0,
      done: 0,
      tokensKnown: 0,
      tokensReporting: 0,
      tokensCached: 0,
      tokensUnsplit: 0,
      tokensAtLeast: false,
    },
  };
}

const root = () => node("root", null, {}, "root");
const positions = (layout: FlowLayout) =>
  new Map(layout.boxes.map((box) => [box.id, `${box.x},${box.y}`]));

describe("layoutAgentFlow", () => {
  it("does not move what is drawn when a node arrives", () => {
    const base = [root(), node("a", "root"), node("b", "root"), node("a1", "a"), node("c", "root")];
    const before = positions(layoutAgentFlow(graphOf(base)));
    const after = positions(
      layoutAgentFlow(graphOf([...base, node("d", "root"), node("b1", "b"), node("b2", "b")])),
    );
    for (const [id, position] of before) expect(after.get(id)).toBe(position);
    expect(after.size).toBe(before.size + 3);
  });

  it("shows the 6 most urgent past 8 siblings plus a +N box, and keeps their slots", () => {
    const kids = Array.from({ length: 10 }, (_, i) =>
      node(`k${i}`, "root", {}, "subagent", "done"),
    );
    const first = layoutAgentFlow(graphOf([root(), ...kids]));
    expect(first.boxes.filter((box) => box.kind === "node")).toHaveLength(7);
    const more = first.boxes.find((box) => box.kind === "more");
    expect(more?.kind === "more" && more.hiddenIds.length).toBe(4);

    const urgent = kids.map((kid) =>
      kid.id === "k9" ? { ...kid, status: "needs_you" as const } : kid,
    );
    const second = layoutAgentFlow(graphOf([root(), ...urgent]), first.slots);
    expect(second.boxes.some((box) => box.id === "k9")).toBe(true);
    const stable = [...first.slots.values()][0]!.filter((id) => id !== "k5");
    for (const id of stable.slice(0, 3)) {
      expect(positions(second).get(id)).toBe(positions(first).get(id));
    }
  });

  it("puts workflow phases in consecutive columns with one connector between them", () => {
    const workflow = node("w", "root", {}, "workflow");
    const agent = (id: string, phase: number) =>
      node(id, "w", { phase: { index: phase, title: null } }, "workflow_agent");
    const layout = layoutAgentFlow(
      graphOf([
        root(),
        workflow,
        agent("p0a", 0),
        agent("p0b", 0),
        agent("p1a", 1),
        agent("p1b", 1),
      ]),
    );
    const x = (id: string) => layout.boxes.find((box) => box.id === id)!.x;
    expect(x("p0a")).toBe(x("p0b"));
    expect(x("p1a") - x("p0a")).toBe(220);
    expect(x("p0a") - x("w")).toBe(220);
    expect(layout.edges.filter((edge) => edge.id.startsWith("bus:")).length).toBe(4);
    expect(layout.edges.filter((edge) => edge.id.startsWith("w>p1"))).toHaveLength(0);
  });
});
