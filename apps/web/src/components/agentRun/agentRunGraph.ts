import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  projectedSubagentsToRuntime,
  type RuntimeSubagent,
  type RuntimeSubagentStatus,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import {
  ThreadId,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type {
  AgentRunGraph,
  AgentRunGraphInput,
  AgentRunMode,
  AgentRunNeedKind,
  AgentRunNode,
  AgentRunRun,
  AgentRunStatus,
} from "./agentRunTypes";

type Needs = AgentRunNode["needs"];

interface Draft {
  readonly node: AgentRunNode;
  readonly createdMs: number | null;
}

function parseMs(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function nonEmpty(value: string | null | undefined): string | null {
  return value === null || value === undefined || value === "" ? null : value;
}

function statusFromRecord(status: RuntimeSubagentStatus): AgentRunStatus {
  switch (status) {
    case "pending":
      return "queued";
    case "running":
    case "waiting":
      return "working";
    case "idle":
      return "idle";
    case "completed":
      return "done";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
      return "stopped";
  }
}

function statusFromShell(shell: EnvironmentThreadShell): AgentRunStatus {
  switch (resolveThreadListStatus(shell)) {
    case "approval":
    case "request":
    case "action":
      return "needs_you";
    case "input":
      return shell.lineage.relationshipToParent === "subagent" &&
        shell.source.pendingRuntimeRequest?.userOnly !== true
        ? "asks_coordinator"
        : "needs_you";
    case "working":
      return "working";
    case "preparing":
      return "preparing";
    case "waiting":
      return shell.runtime?.status === "running" && shell.blockedOnThreadWait === true
        ? "waiting_thread"
        : "idle";
    case "failed":
      return "failed";
    case "limited":
      return "limited";
    case "ready": {
      const run = shell.latestRun?.status;
      return run === "cancelled" || run === "interrupted" ? "stopped" : "done";
    }
    case "connecting":
    case "reconnecting":
    case "offline":
      return "unknown";
  }
}

// A native subagent's shell reads "ready" while its record is still running, so the record wins
// whenever the shell has nothing more specific to say.
function statusOf(
  shell: EnvironmentThreadShell | undefined,
  record: RuntimeSubagentStatus,
): AgentRunStatus {
  const fromRecord = statusFromRecord(record);
  if (shell === undefined) return fromRecord;
  const fromShell = statusFromShell(shell);
  const shellIsVague = isTerminalView(fromShell) || fromShell === "idle" || fromShell === "unknown";
  return shellIsVague && (fromRecord === "working" || fromRecord === "queued")
    ? fromRecord
    : fromShell;
}

function needsFromShell(shell: EnvironmentThreadShell, status: AgentRunStatus): Needs {
  if (status !== "needs_you" && status !== "asks_coordinator") return null;
  const request = shell.source.pendingRuntimeRequest;
  const own = request === null ? null : DateTime.toEpochMillis(request.createdAt);
  const blocking = request?.blocking ?? null;
  if (shell.hasPendingApprovals || shell.pendingSubagentRequest === "approval") {
    return { kind: "approval", sinceMs: shell.hasPendingApprovals ? own : null, blocking };
  }
  if (shell.hasPendingUserInput || shell.pendingSubagentRequest === "user_input") {
    const kind: AgentRunNeedKind = request?.userOnly === true ? "user_only" : "user_input";
    return { kind, sinceMs: parseMs(shell.pendingUserInputAt), blocking };
  }
  return { kind: "guest", sinceMs: null, blocking: null };
}

/**
 * What a thread's turns report. Input already counts cache reads and writes, so they are parts of
 * the total, never added to it. The split is dropped when any turn leaves it out.
 */
export function turnTokenTotals(
  turns: OrchestrationV2ThreadProjection["providerTurns"],
): Pick<AgentRunNode, "tokens" | "cachedTokens"> {
  const reported = turns.flatMap((turn) => {
    const usage = turn.turnTokenUsage;
    return usage === undefined ||
      usage.localCommand === true ||
      (usage.inputTokens === undefined && usage.outputTokens === undefined)
      ? []
      : [usage];
  });
  if (reported.length === 0) return { tokens: null, cachedTokens: null };
  const sum = (pick: (usage: (typeof reported)[number]) => number | undefined) =>
    reported.reduce((total, usage) => total + (pick(usage) ?? 0), 0);
  return {
    tokens: sum((usage) => (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)),
    cachedTokens: reported.every((usage) => usage.cachedInputTokens !== undefined)
      ? {
          read: sum((usage) => usage.cachedInputTokens),
          written: sum((usage) => usage.cacheCreationTokens),
        }
      : null,
  };
}

const isTerminalView = (status: AgentRunStatus) =>
  status === "done" || status === "failed" || status === "stopped";

const nodeOf = (
  fields: Pick<AgentRunNode, "id" | "parentId" | "kind" | "title" | "status" | "ref"> &
    Partial<AgentRunNode>,
): AgentRunNode => ({
  model: null,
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
  runs: [],
  ...fields,
});

export function buildAgentRunGraph(input: AgentRunGraphInput): AgentRunGraph {
  const { environmentId, threadId: rootThreadId } = input.root;
  const rootId = `t:${rootThreadId}`;

  const shellsById = new Map<ThreadId, EnvironmentThreadShell>();
  for (const shell of [...input.shells, ...(input.familyShells ?? [])]) {
    if (shell.environmentId !== environmentId || shell.deletedAt !== null) continue;
    if (!shellsById.has(shell.id)) shellsById.set(shell.id, shell);
  }
  const rootShell = shellsById.get(rootThreadId);

  // Forks and side chats are not agents the orchestrator launched.
  const isAgentLink = (shell: EnvironmentThreadShell) =>
    shell.lineage.relationshipToParent !== "fork" && shell.lineage.sideChat !== true;
  const descendantShells: EnvironmentThreadShell[] = [];
  for (const shell of shellsById.values()) {
    if (shell.id === rootThreadId) continue;
    const seen = new Set<ThreadId>([shell.id]);
    let current: EnvironmentThreadShell | undefined = shell;
    let reachesRoot = false;
    while (current !== undefined && isAgentLink(current)) {
      const parentId: ThreadId | null = current.lineage.parentThreadId;
      if (parentId === null || seen.has(parentId)) break;
      if (parentId === rootThreadId) {
        reachesRoot = true;
        break;
      }
      seen.add(parentId);
      current = shellsById.get(parentId);
    }
    if (reachesRoot) descendantShells.push(shell);
  }

  const records = input.rootSubagents;
  const runtimeById = new Map<string, RuntimeSubagent>(
    projectedSubagentsToRuntime(records).map((runtime) => [runtime.id, runtime]),
  );
  const membersOf = new Map<string, RuntimeSubagent[]>();
  for (const runtime of runtimeById.values()) {
    if (runtime.kind !== "workflow_agent" || runtime.parentAgentId === null) continue;
    const list = membersOf.get(runtime.parentAgentId);
    if (list === undefined) membersOf.set(runtime.parentAgentId, [runtime]);
    else list.push(runtime);
  }

  // A delegate that is sent more work keeps its thread and gets a new record each time. Those
  // records are one agent: the first names the node, the newest carries the thread's live state.
  const startOf = (record: OrchestrationV2Subagent) =>
    record.startedAt === null ? 0 : DateTime.toEpochMillis(record.startedAt);
  const sendsOf = new Map<ThreadId, OrchestrationV2Subagent[]>();
  for (const record of records) {
    if (record.childThreadId === null) continue;
    const sends = sendsOf.get(record.childThreadId);
    if (sends === undefined) sendsOf.set(record.childThreadId, [record]);
    else sends.push(record);
  }
  for (const sends of sendsOf.values()) sends.sort((a, b) => startOf(a) - startOf(b));
  const sendsFor = (record: OrchestrationV2Subagent) =>
    (record.childThreadId === null ? undefined : sendsOf.get(record.childThreadId)) ?? [record];

  // thread id -> id of the node that stands for it
  const threadNodeId = new Map<ThreadId, string>([[rootThreadId, rootId]]);
  for (const [threadId, sends] of sendsOf) threadNodeId.set(threadId, `s:${sends[0]!.id}`);
  for (const record of records) {
    for (const member of membersOf.get(record.id) ?? []) {
      if (member.childThreadId !== null && member.agentIndex !== null) {
        threadNodeId.set(
          ThreadId.make(member.childThreadId),
          `w:${record.id}:${member.agentIndex}`,
        );
      }
    }
  }
  for (const shell of descendantShells) {
    if (!threadNodeId.has(shell.id)) threadNodeId.set(shell.id, `t:${shell.id}`);
  }
  const parentNodeOf = (threadId: ThreadId | null) =>
    (threadId === null ? undefined : threadNodeId.get(threadId)) ?? rootId;

  const drafts: Draft[] = [];
  const add = (node: AgentRunNode, createdMs: number | null) => drafts.push({ node, createdMs });

  const shellFields = (shell: EnvironmentThreadShell, status: AgentRunStatus) => {
    const settled = isTerminalView(status);
    return {
      model: nonEmpty(shell.modelSelection.model),
      startedAtMs: parseMs(shell.latestRun?.startedAt) ?? parseMs(shell.createdAt),
      endedAtMs: settled ? parseMs(shell.latestRun?.completedAt) : null,
      needs: needsFromShell(shell, status),
    };
  };

  const rootStatus = rootShell === undefined ? "unknown" : statusFromShell(rootShell);
  const rootTokens = turnTokenTotals(input.rootTurns ?? []);
  add(
    nodeOf({
      id: rootId,
      parentId: null,
      kind: "root",
      title: nonEmpty(rootShell?.title) ?? rootThreadId,
      status: rootStatus,
      ...(rootShell === undefined ? {} : shellFields(rootShell, rootStatus)),
      ...rootTokens,
      tokensAtLeast: rootTokens.tokens !== null,
      ref: {
        environmentId,
        threadId: rootThreadId,
        hostThreadId: rootThreadId,
        subagentId: null,
        runId: rootShell?.latestRun?.runId ?? null,
      },
    }),
    parseMs(rootShell?.createdAt),
  );

  const addRecord = (first: OrchestrationV2Subagent) => {
    const sends = sendsFor(first);
    if (sends[0] !== first) return;
    const record = sends.at(-1)!;
    const runtime = runtimeById.get(record.id);
    if (runtime === undefined) return;
    const shell = record.childThreadId === null ? undefined : shellsById.get(record.childThreadId);
    const status = statusOf(shell, runtime.status);
    const fromShell = shell === undefined ? undefined : shellFields(shell, status);
    const nodeId = `s:${first.id}`;
    const runs = sends.flatMap((send): AgentRunRun[] => {
      const sent = runtimeById.get(send.id);
      if (sent === undefined) return [];
      const sentStatus = send === record ? status : statusFromRecord(sent.status);
      return [
        {
          subagentId: send.id,
          status: sentStatus,
          startedAtMs: parseMs(sent.startedAt),
          endedAtMs: isTerminalView(sentStatus) ? parseMs(sent.completedAt) : null,
        },
      ];
    });
    const usages = sends.flatMap((send) => runtimeById.get(send.id)?.usage ?? []);
    add(
      nodeOf({
        id: nodeId,
        parentId: parentNodeOf(record.threadId),
        kind:
          record.workflow !== undefined
            ? "workflow"
            : record.origin === "app_owned"
              ? "delegated"
              : "subagent",
        title: nonEmpty(runtime.title) ?? nonEmpty(shell?.title) ?? record.id,
        status,
        model: nonEmpty(record.executedModel) ?? nonEmpty(record.model) ?? fromShell?.model ?? null,
        startedAtMs:
          parseMs(runtimeById.get(first.id)?.startedAt) ??
          parseMs(runtime.startedAt) ??
          fromShell?.startedAtMs ??
          null,
        endedAtMs: isTerminalView(status)
          ? (parseMs(runtime.completedAt) ?? fromShell?.endedAtMs ?? null)
          : null,
        needs: fromShell?.needs ?? null,
        tokens:
          usages.length === 0 ? null : usages.reduce((sum, usage) => sum + usage.totalTokens, 0),
        cachedTokens:
          usages.length > 0 && usages.every((usage) => usage.cachedInputTokens !== undefined)
            ? {
                read: usages.reduce((sum, usage) => sum + (usage.cachedInputTokens ?? 0), 0),
                written: usages.reduce((sum, usage) => sum + (usage.cacheCreationTokens ?? 0), 0),
              }
            : null,
        toolCalls: usages.some((usage) => usage.toolUses !== undefined)
          ? usages.reduce((sum, usage) => sum + (usage.toolUses ?? 0), 0)
          : null,
        progressText: nonEmpty(record.progress),
        lastToolName: runtime.lastToolName,
        runs: runs.length > 1 ? runs : [],
        ref: {
          environmentId,
          threadId: record.childThreadId,
          hostThreadId: record.threadId,
          subagentId: record.id,
          runId: record.runId ?? shell?.latestRun?.runId ?? null,
        },
      }),
      shell === undefined ? parseMs(runtime.firstSeenAt) : parseMs(shell.createdAt),
    );
    for (const member of membersOf.get(record.id) ?? []) {
      if (member.agentIndex === null) continue;
      const memberShell =
        member.childThreadId === null
          ? undefined
          : shellsById.get(ThreadId.make(member.childThreadId));
      const memberStatus = statusOf(memberShell, member.status);
      const memberFromShell =
        memberShell === undefined ? undefined : shellFields(memberShell, memberStatus);
      const phaseIndex = member.phaseIndex;
      add(
        nodeOf({
          id: `w:${record.id}:${member.agentIndex}`,
          parentId: nodeId,
          kind: "workflow_agent",
          title: nonEmpty(member.title) ?? `${member.agentIndex}`,
          status: memberStatus,
          model: nonEmpty(member.model) ?? memberFromShell?.model ?? null,
          startedAtMs: parseMs(member.startedAt) ?? memberFromShell?.startedAtMs ?? null,
          endedAtMs: isTerminalView(memberStatus)
            ? (parseMs(member.completedAt) ?? memberFromShell?.endedAtMs ?? null)
            : null,
          needs: memberFromShell?.needs ?? null,
          tokens: member.usage?.totalTokens ?? null,
          toolCalls: member.usage?.toolUses ?? null,
          phase:
            phaseIndex === null
              ? null
              : {
                  index: phaseIndex,
                  title:
                    nonEmpty(member.phaseTitle) ??
                    nonEmpty(runtime.phases.find((phase) => phase.index === phaseIndex)?.title),
                },
          attempt: member.attempt,
          ref: {
            environmentId,
            threadId: member.childThreadId === null ? null : ThreadId.make(member.childThreadId),
            hostThreadId: record.threadId,
            subagentId: record.id,
            runId: record.runId ?? memberShell?.latestRun?.runId ?? null,
          },
        }),
        parseMs(member.firstSeenAt),
      );
    }
  };
  records.forEach(addRecord);

  for (const shell of descendantShells) {
    if (threadNodeId.get(shell.id) !== `t:${shell.id}`) continue;
    const status = statusFromShell(shell);
    add(
      nodeOf({
        id: `t:${shell.id}`,
        parentId: parentNodeOf(shell.lineage.parentThreadId),
        kind: "thread",
        title: nonEmpty(shell.title) ?? shell.id,
        status,
        ...shellFields(shell, status),
        ref: {
          environmentId,
          threadId: shell.id,
          hostThreadId: shell.id,
          subagentId: null,
          runId: shell.latestRun?.runId ?? null,
        },
      }),
      parseMs(shell.createdAt),
    );
  }

  const hosts = [...(rootShell === undefined ? [] : [rootShell]), ...descendantShells];
  for (const shell of hosts) {
    for (const task of shell.pendingBackgroundTasks) {
      if (task.kind === "subagent") continue;
      add(
        nodeOf({
          id: `b:${shell.id}:${task.taskId}`,
          parentId: parentNodeOf(shell.id),
          kind: "background",
          title: nonEmpty(task.description) ?? task.kind,
          status: task.needsUserAction === true ? "needs_you" : "working",
          needs:
            task.needsUserAction === true
              ? { kind: "user_only", sinceMs: parseMs(task.needsUserActionAt), blocking: null }
              : null,
          ref: {
            environmentId,
            threadId: null,
            hostThreadId: shell.id,
            subagentId: null,
            runId: task.runId ?? null,
          },
        }),
        null,
      );
    }
  }

  const nodes = new Map<string, AgentRunNode>();
  const createdOf = new Map<string, number | null>();
  for (const { node, createdMs } of drafts) {
    if (nodes.has(node.id)) continue;
    nodes.set(node.id, node);
    createdOf.set(node.id, createdMs);
  }

  // A child's request also marks its orchestrator as waiting. The child's row already says it,
  // so the orchestrator asks for the user only when the request is its own.
  const rootNode = nodes.get(rootId);
  if (
    rootNode?.status === "needs_you" &&
    rootShell !== undefined &&
    !rootShell.hasPendingApprovals &&
    !rootShell.hasPendingUserInput &&
    rootShell.pendingSubagentRequest != null &&
    [...nodes.values()].some((node) => node.id !== rootId && node.status === "needs_you")
  ) {
    nodes.set(rootId, { ...rootNode, status: "working", needs: null });
  }

  const byArrival = (a: AgentRunNode, b: AgentRunNode) => {
    const key = (x: number | null) => x ?? Number.POSITIVE_INFINITY;
    return (
      Math.sign(key(a.startedAtMs) - key(b.startedAtMs)) ||
      Math.sign(key(createdOf.get(a.id) ?? null) - key(createdOf.get(b.id) ?? null)) ||
      a.id.localeCompare(b.id, undefined, { numeric: true })
    );
  };
  const children = new Map<string, AgentRunNode[]>();
  for (const node of nodes.values()) {
    if (node.parentId === null) continue;
    const parentId = nodes.has(node.parentId) ? node.parentId : rootId;
    const list = children.get(parentId);
    if (list === undefined) children.set(parentId, [node]);
    else list.push(node);
  }
  const childrenOf = new Map<string, ReadonlyArray<string>>(
    [...children].map(([parentId, list]) => [parentId, list.toSorted(byArrival).map((n) => n.id)]),
  );

  const kinds = new Set([...nodes.values()].map((node) => node.kind));
  const modes: AgentRunMode[] = [
    ...(rootShell?.goal != null ? (["goal"] as const) : []),
    ...(kinds.has("subagent") || kinds.has("delegated") ? (["subagents"] as const) : []),
    ...(kinds.has("workflow") ? (["workflow"] as const) : []),
  ];

  const omitted = (threadId: ThreadId | null | undefined) =>
    threadId !== null && threadId !== undefined && !shellsById.has(threadId);
  const mayHaveMore = records.some(
    (record) =>
      omitted(record.childThreadId) ||
      (record.workflow?.agents ?? []).some((agent) => omitted(agent.childThreadId)),
  );

  const rootCreatedMs = parseMs(rootShell?.createdAt);
  const unlinked: AgentRunNode[] = [];
  if (rootShell !== undefined && rootCreatedMs !== null) {
    for (const shell of shellsById.values()) {
      if (
        shell.id === rootThreadId ||
        shell.projectId !== rootShell.projectId ||
        shell.lineage.parentThreadId !== null ||
        shell.archivedAt !== null ||
        shell.source.createdBy !== "agent" ||
        shell.source.creationSource !== "mcp" ||
        (parseMs(shell.createdAt) ?? Number.NEGATIVE_INFINITY) < rootCreatedMs
      ) {
        continue;
      }
      const status = statusFromShell(shell);
      unlinked.push(
        nodeOf({
          id: `t:${shell.id}`,
          parentId: null,
          kind: "thread",
          title: nonEmpty(shell.title) ?? shell.id,
          status,
          ...shellFields(shell, status),
          ref: {
            environmentId,
            threadId: shell.id,
            hostThreadId: shell.id,
            subagentId: null,
            runId: shell.latestRun?.runId ?? null,
          },
        }),
      );
    }
    unlinked.sort(byArrival);
  }

  return {
    rootId,
    nodes,
    childrenOf,
    modes,
    goal: rootShell?.goal ?? null,
    unlinked,
    mayHaveMore,
    counts: countsOf(rootId, nodes, childrenOf, true),
  };
}

/** `withRoot` adds what the orchestrator itself spent, which no time window can cut. */
function countsOf(
  rootId: string,
  nodes: ReadonlyMap<string, AgentRunNode>,
  childrenOf: ReadonlyMap<string, ReadonlyArray<string>>,
  withRoot: boolean,
): AgentRunGraph["counts"] {
  // A workflow's own total already includes its agents, so it counts only when none of them report.
  const tokens = {
    tokensKnown: 0,
    tokensReporting: 0,
    tokensCached: 0,
    tokensUnsplit: 0,
    tokensAtLeast: false,
  };
  const counts = { launched: 0, working: 0, needsYou: 0, failed: 0, done: 0 };
  for (const node of nodes.values()) {
    if (node.status === "needs_you") counts.needsYou += 1;
    const isRoot = node.id === rootId;
    if (!isRoot) {
      counts.launched += 1;
      if (node.status === "working" || node.status === "preparing") counts.working += 1;
      else if (node.status === "failed") counts.failed += 1;
      else if (node.status === "done") counts.done += 1;
    }
    const coveredByAgents =
      node.kind === "workflow" &&
      (childrenOf.get(node.id) ?? []).some((id) => nodes.get(id)?.tokens != null);
    if (node.tokens === null || coveredByAgents || (isRoot && !withRoot)) continue;
    tokens.tokensKnown += node.tokens;
    if (!isRoot) tokens.tokensReporting += 1;
    if (node.cachedTokens === null) tokens.tokensUnsplit += node.tokens;
    else tokens.tokensCached += node.cachedTokens.read + node.cachedTokens.written;
    tokens.tokensAtLeast ||= node.tokensAtLeast;
  }
  return { ...counts, ...tokens };
}

const isOpenView = (status: AgentRunStatus) =>
  !isTerminalView(status) && status !== "idle" && status !== "unknown" && status !== "limited";

/**
 * The graph as seen from `sinceMs` on: agents and sends that ended before it drop out, and
 * `earlier` says how many. An agent stays while it, one of its sends or one of its agents is
 * still inside the window.
 */
export function agentRunGraphSince(
  graph: AgentRunGraph,
  sinceMs: number | null,
): { readonly graph: AgentRunGraph; readonly earlier: number } {
  if (sinceMs === null) return { graph, earlier: 0 };
  const inWindow = (item: Pick<AgentRunRun, "status" | "startedAtMs" | "endedAtMs">) =>
    isOpenView(item.status) || (item.endedAtMs ?? item.startedAtMs ?? sinceMs) >= sinceMs;

  let earlier = 0;
  const kept = new Map<string, AgentRunNode>();
  const keep = (id: string): boolean => {
    const node = graph.nodes.get(id);
    if (node === undefined) return false;
    const kids = (graph.childrenOf.get(id) ?? []).filter((kid) => keep(kid));
    const runs = node.runs.filter(inWindow);
    earlier += node.runs.length - runs.length;
    const stays = id === graph.rootId || kids.length > 0 || runs.length > 0 || inWindow(node);
    if (stays) kept.set(id, runs.length === node.runs.length ? node : { ...node, runs });
    else if (node.runs.length === 0) earlier += 1;
    return stays;
  };
  keep(graph.rootId);
  if (earlier === 0) {
    const counts = countsOf(graph.rootId, graph.nodes, graph.childrenOf, false);
    return { graph: { ...graph, counts }, earlier };
  }
  const nodes = new Map(
    [...graph.nodes.keys()].flatMap((id) => kept.get(id) ?? []).map((node) => [node.id, node]),
  );

  const childrenOf = new Map(
    [...graph.childrenOf].flatMap(([id, kids]) =>
      nodes.has(id) ? [[id, kids.filter((kid) => nodes.has(kid))] as const] : [],
    ),
  );
  return {
    graph: {
      ...graph,
      nodes,
      childrenOf,
      counts: countsOf(graph.rootId, nodes, childrenOf, false),
    },
    earlier,
  };
}
