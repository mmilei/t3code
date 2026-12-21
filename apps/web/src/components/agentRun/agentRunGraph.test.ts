import {
  presentThreadShell,
  type PendingSubagentRequest,
} from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { agentRunGraphSince, buildAgentRunGraph } from "./agentRunGraph";

const environmentId = EnvironmentId.make("env");
const projectId = ProjectId.make("project");
const instance = ProviderInstanceId.make("codex");
const at = (iso: string) => DateTime.makeUnsafe(iso);
const T0 = "2026-12-08T10:00:00.000Z";
const root = ThreadId.make("root");
const rootRef = { environmentId, threadId: root };

function shell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
  pending: PendingSubagentRequest | null = null,
) {
  const threadId = ThreadId.make(id);
  return presentThreadShell(
    environmentId,
    {
      id: threadId,
      projectId,
      title: id,
      providerInstanceId: instance,
      modelSelection: { instanceId: instance, model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: root, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      latestRunId: RunId.make(`run-${id}`),
      activeRunId: RunId.make(`run-${id}`),
      status: "running",
      pendingRuntimeRequest: null,
      latestVisibleMessage: null,
      latestUserMessageAt: null,
      hasActionableProposedPlan: false,
      pendingBackgroundTasks: [],
      itemCount: 0,
      visibleItemCount: 0,
      createdAt: at(T0),
      updatedAt: at(T0),
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      deletedAt: null,
      ...overrides,
    },
    pending,
  );
}

const child = (id: string, overrides: Partial<OrchestrationV2ThreadShell> = {}) =>
  shell(id, {
    lineage: {
      rootThreadId: root,
      parentThreadId: root,
      relationshipToParent: "subagent",
    },
    ...overrides,
  });

function record(
  id: string,
  overrides: Partial<OrchestrationV2Subagent> = {},
): OrchestrationV2Subagent {
  return {
    id: NodeId.make(id),
    threadId: root,
    runId: null,
    parentNodeId: NodeId.make("n"),
    origin: "provider_native",
    createdBy: "agent",
    driver: "codex",
    providerInstanceId: instance,
    providerThreadId: null,
    childThreadId: null,
    nativeTaskRef: null,
    prompt: `prompt ${id}`,
    title: id,
    model: null,
    status: "running",
    result: null,
    startedAt: at(T0),
    completedAt: null,
    updatedAt: at(T0),
    ...overrides,
  } as OrchestrationV2Subagent;
}

const request = (kind: "command" | "user_input", userOnly = false) => ({
  id: RuntimeRequestId.make("req"),
  kind,
  createdAt: at(T0),
  ...(userOnly ? { userOnly } : {}),
});

describe("buildAgentRunGraph", () => {
  it("a lone root has no children and no modes", () => {
    const graph = buildAgentRunGraph({ root: rootRef, shells: [shell("root")], rootSubagents: [] });
    expect([...graph.nodes.keys()]).toEqual(["t:root"]);
    expect(graph.modes).toEqual([]);
    expect(graph.mayHaveMore).toBe(false);
    expect(graph.counts).toMatchObject({ launched: 0, tokensKnown: 0, tokensReporting: 0 });
  });

  it("an unknown root stays unknown instead of inventing state", () => {
    const graph = buildAgentRunGraph({ root: rootRef, shells: [], rootSubagents: [] });
    expect(graph.nodes.get("t:root")).toMatchObject({ status: "unknown", model: null });
  });

  it("native subagents with child threads: one node each, approval surfaces on the child", () => {
    const graph = buildAgentRunGraph({
      root: rootRef,
      shells: [
        shell("root", {}, "approval"),
        child("c1"),
        child("c2", { pendingRuntimeRequest: request("command") }),
        child("c3", { status: "idle" }),
      ],
      rootSubagents: ["1", "2", "3"].map((n) =>
        record(`s${n}`, { childThreadId: ThreadId.make(`c${n}`) }),
      ),
    });
    expect(graph.nodes.size).toBe(4);
    expect(graph.childrenOf.get("t:root")).toEqual(["s:s1", "s:s2", "s:s3"]);
    expect(graph.nodes.get("t:root")).toMatchObject({ status: "working", needs: null });
    expect(graph.nodes.get("s:s1")?.status).toBe("working");
    expect(graph.nodes.get("s:s2")).toMatchObject({
      status: "needs_you",
      needs: { kind: "approval" },
    });
    expect(graph.modes).toEqual(["subagents"]);
    expect(graph.counts).toMatchObject({ launched: 3, needsYou: 1 });
  });

  it("a delegated child's question goes to the coordinator unless it is user-only", () => {
    const graph = buildAgentRunGraph({
      root: rootRef,
      shells: [
        shell("root"),
        child("d1", { pendingRuntimeRequest: request("user_input") }),
        child("d2", { pendingRuntimeRequest: request("user_input", true) }),
      ],
      rootSubagents: [
        record("a", { origin: "app_owned", childThreadId: ThreadId.make("d1") }),
        record("b", { origin: "app_owned", childThreadId: ThreadId.make("d2") }),
      ],
    });
    expect(graph.nodes.get("s:a")).toMatchObject({
      kind: "delegated",
      status: "asks_coordinator",
    });
    expect(graph.nodes.get("s:b")).toMatchObject({
      status: "needs_you",
      needs: { kind: "user_only" },
    });
  });

  const resent = () =>
    buildAgentRunGraph({
      root: rootRef,
      shells: [shell("root"), child("d1")],
      rootSubagents: [
        record("new", {
          origin: "app_owned",
          childThreadId: ThreadId.make("d1"),
          startedAt: at("2026-12-08T11:00:00.000Z"),
        }),
        record("old", {
          origin: "app_owned",
          status: "completed",
          childThreadId: ThreadId.make("d1"),
          completedAt: at("2026-12-08T10:05:00.000Z"),
        }),
      ],
    });

  it("a delegate sent more work is one agent: the newest send carries the thread's state", () => {
    const graph = resent();
    expect(graph.counts.launched).toBe(1);
    expect(graph.nodes.get("s:old")).toMatchObject({
      status: "working",
      startedAtMs: Date.parse(T0),
      endedAtMs: null,
      runs: [
        { status: "done", endedAtMs: Date.parse("2026-12-08T10:05:00.000Z") },
        { status: "working", endedAtMs: null },
      ],
    });
  });

  it("a time window drops the sends and agents that ended before it", () => {
    const whole = buildAgentRunGraph({
      root: rootRef,
      shells: [shell("root"), child("d1")],
      rootSubagents: [
        ...resent()
          .nodes.get("s:old")!
          .runs.map((run, index) =>
            record(index === 0 ? "old" : "new", {
              origin: "app_owned",
              childThreadId: ThreadId.make("d1"),
              ...(index === 0
                ? { status: "completed", completedAt: at("2026-12-08T10:05:00.000Z") }
                : { startedAt: at("2026-12-08T11:00:00.000Z") }),
            }),
          ),
        record("gone", { status: "completed", completedAt: at("2026-12-08T10:01:00.000Z") }),
      ],
    });
    const { graph, earlier } = agentRunGraphSince(whole, Date.parse("2026-12-08T10:30:00.000Z"));
    expect(earlier).toBe(2);
    expect([...graph.nodes.keys()]).toEqual([`t:${root}`, "s:old"]);
    expect(graph.nodes.get("s:old")?.runs).toHaveLength(1);
    expect(graph.counts.launched).toBe(1);
    expect(agentRunGraphSince(whole, null).graph).toBe(whole);
  });

  it("a workflow hangs its agents off the coordinator with phase and attempt", () => {
    const graph = buildAgentRunGraph({
      root: rootRef,
      shells: [shell("root")],
      rootSubagents: [
        record("wf", {
          workflow: {
            phases: [
              { index: 0, title: "Plan" },
              { index: 1, title: "Build" },
            ],
            totalTokens: 900,
            agents: [
              {
                index: 0,
                label: "planner",
                state: "completed",
                phaseIndex: 0,
                totalTokens: 400,
                startedAt: Date.parse(T0) - 1000,
              },
              {
                index: 1,
                label: "builder",
                state: "running",
                phaseIndex: 1,
                attempt: 2,
                startedAt: Date.parse(T0),
              },
            ],
          },
        }),
      ],
    });
    expect(graph.childrenOf.get("s:wf")).toEqual(["w:wf:0", "w:wf:1"]);
    expect(graph.nodes.get("w:wf:1")).toMatchObject({
      kind: "workflow_agent",
      status: "working",
      attempt: 2,
      phase: { index: 1, title: "Build" },
      tokens: null,
    });
    expect(graph.nodes.get("w:wf:0")).toMatchObject({ status: "done", tokens: 400 });
    expect(graph.modes).toEqual(["workflow"]);
    expect(graph.counts).toMatchObject({ tokensKnown: 400, tokensReporting: 1 });
  });

  it("unknown tokens stay null and are not counted", () => {
    const graph = buildAgentRunGraph({
      root: rootRef,
      shells: [shell("root")],
      rootSubagents: [record("x")],
    });
    expect(graph.nodes.get("s:x")).toMatchObject({ tokens: null, toolCalls: null, model: null });
    expect(graph.counts).toMatchObject({ tokensKnown: 0, tokensReporting: 0 });
  });

  it("the run total splits out the cache and adds the orchestrator's own turns", () => {
    const turn = (usage: object) =>
      ({
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "complete",
          hasSubagents: false,
          ...usage,
        },
      }) as NonNullable<Parameters<typeof buildAgentRunGraph>[0]["rootTurns"]>[number];
    const graph = buildAgentRunGraph({
      root: rootRef,
      shells: [shell("root")],
      rootSubagents: [
        record("delegate", {
          origin: "app_owned",
          status: "completed",
          completedAt: at(T0),
          usage: { totalTokens: 1_000, cachedInputTokens: 700, cacheCreationTokens: 250 },
        }),
        record("native", { usage: { totalTokens: 400, toolUses: 2 } }),
      ],
      rootTurns: [
        turn({ inputTokens: 90, outputTokens: 10, cachedInputTokens: 60 }),
        turn({ inputTokens: 5_000, outputTokens: 1, localCommand: true }),
      ],
    });
    expect(graph.nodes.get("s:delegate")?.cachedTokens).toEqual({ read: 700, written: 250 });
    expect(graph.nodes.get("s:native")).toMatchObject({ tokens: 400, cachedTokens: null });
    expect(graph.nodes.get("t:root")).toMatchObject({
      tokens: 100,
      cachedTokens: { read: 60, written: 0 },
      tokensAtLeast: true,
    });
    expect(graph.counts).toMatchObject({
      tokensKnown: 1_500,
      tokensReporting: 2,
      tokensCached: 1_010,
      tokensUnsplit: 400,
      tokensAtLeast: true,
    });
    const windowed = agentRunGraphSince(graph, Date.parse(T0) + 1).graph;
    expect(windowed.counts).toMatchObject({ tokensKnown: 400, tokensAtLeast: false });
  });

  it("an idle child omitted from the shell flags mayHaveMore; its record still shows", () => {
    const graph = buildAgentRunGraph({
      root: rootRef,
      shells: [shell("root")],
      rootSubagents: [
        record("gone", {
          origin: "app_owned",
          status: "completed",
          childThreadId: ThreadId.make("missing"),
        }),
      ],
    });
    expect(graph.mayHaveMore).toBe(true);
    expect(graph.nodes.get("s:gone")?.status).toBe("done");
    const loaded = buildAgentRunGraph({
      root: rootRef,
      shells: [shell("root")],
      familyShells: [child("missing", { status: "idle" })],
      rootSubagents: [
        record("gone", {
          origin: "app_owned",
          status: "completed",
          childThreadId: ThreadId.make("missing"),
        }),
      ],
    });
    expect(loaded.mayHaveMore).toBe(false);
  });

  it("a parentless MCP thread is unlinked, never a child; background tasks and forks behave", () => {
    const graph = buildAgentRunGraph({
      root: rootRef,
      shells: [
        shell("root", {
          pendingBackgroundTasks: [{ taskId: "job", kind: "command", description: "pnpm dev" }],
        }),
        shell("mcp", { createdBy: "agent", creationSource: "mcp" }),
        shell("old", {
          createdBy: "agent",
          creationSource: "mcp",
          createdAt: at("2026-12-08T09:00:00.000Z"),
        }),
        shell("fork", {
          lineage: { rootThreadId: root, parentThreadId: root, relationshipToParent: "fork" },
        }),
      ],
      rootSubagents: [],
    });
    expect(graph.unlinked.map((n) => n.id)).toEqual(["t:mcp"]);
    expect([...graph.nodes.keys()]).toEqual(["t:root", "b:root:job"]);
    expect(graph.nodes.get("b:root:job")).toMatchObject({
      title: "pnpm dev",
      status: "working",
      kind: "background",
    });
  });
});
