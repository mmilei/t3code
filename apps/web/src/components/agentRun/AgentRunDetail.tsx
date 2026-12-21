import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructureTurnItem } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLinkIcon, MessageSquareReplyIcon, SquareIcon, XIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { openSideThread } from "../../lib/sideChatPane";
import { useQuietThreadProjection } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import {
  AGENT_RUN_KIND_META,
  agentBadgeTiming,
  AgentRunStatusBadge,
  formatAgentTokens,
  isActiveAgentStatus,
} from "./agentRunStatus";
import { turnTokenTotals } from "./agentRunGraph";
import type { AgentRunGraph, AgentRunNode } from "./agentRunTypes";

/** Click handlers that open a node's thread where the user's setting says, or null where there is nothing to open. */
export function useAgentThreadOpener(panelRef: ScopedThreadRef) {
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  return (threadId: ThreadId | null) => {
    if (threadId === null || threadId === panelRef.threadId) return null;
    return trigger((intent) =>
      openSideThread({
        threadRef: scopeThreadRef(panelRef.environmentId, threadId),
        panelRef,
        intent,
        navigate: (threadRef) =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(threadRef),
          }),
      }),
    );
  };
}

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 border-b border-border/60 py-1.5 text-xs">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Unknown() {
  const gt = useGT();
  return (
    <span className="text-muted-foreground italic">
      {gt({ context: "a value the provider did not report" })`unknown`}
    </span>
  );
}

function runningItemLabel(items: ReadonlyArray<ThreadStructureTurnItem>): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.status !== "running") continue;
    switch (item.type) {
      case "command_execution":
        return item.input.split(/\r?\n/)[0] ?? null;
      case "file_change":
        return item.fileName;
      case "file_search":
        return item.pattern ?? null;
      case "web_search":
        return item.patterns?.[0] ?? null;
      case "dynamic_tool":
        return item.toolName;
      default:
        break;
    }
  }
  return null;
}

/** Read from the one thread the user picked; the list never opens a subscription per row. */
function RunningNow({ node }: { readonly node: AgentRunNode }) {
  const gt = useGT();
  const { environmentId, threadId } = node.ref;
  const projection = useQuietThreadProjection(
    threadId === null ? null : scopeThreadRef(environmentId, threadId),
  )?.projection;
  const label = node.lastToolName ?? (projection ? runningItemLabel(projection.turnItems) : null);
  if (label === null) return null;
  return (
    <Field label={gt`Running now`}>
      <span className="font-mono">{label}</span>
    </Field>
  );
}

type TokenFigures = Pick<AgentRunNode, "tokens" | "cachedTokens" | "tokensAtLeast">;

/**
 * The total is what the provider processed, and most of it is usually the same context read back
 * from the prompt cache on every step. Splitting that out leaves the work that was new.
 */
function TokenFields({ tokens, cachedTokens, tokensAtLeast }: TokenFigures) {
  const gt = useGT();
  if (tokens === null) {
    return (
      <Field label={gt`Tokens`}>
        <Unknown />
      </Field>
    );
  }
  return (
    <>
      <Field label={gt`Tokens`}>
        <span className="tabular-nums">
          {tokens.toLocaleString()}
          <span className="text-muted-foreground"> ({formatAgentTokens(tokens)})</span>
        </span>
        {tokensAtLeast ? (
          <span className="text-muted-foreground"> · {gt`at least, from its loaded turns`}</span>
        ) : null}
        {cachedTokens === null ? (
          <span className="text-muted-foreground">
            {" · "}
            {gt`total only, the provider does not split out the cache`}
          </span>
        ) : null}
      </Field>
      {cachedTokens === null ? null : (
        <>
          <Field
            label={gt({ context: "tokens that were not read from or written to the cache" })`New`}
          >
            <span className="tabular-nums">
              {Math.max(0, tokens - cachedTokens.read - cachedTokens.written).toLocaleString()}
            </span>
          </Field>
          <Field label={gt({ context: "tokens read from or written to the prompt cache" })`Cache`}>
            <span className="tabular-nums">
              {gt`${{ tokens: cachedTokens.read.toLocaleString() }} read`}
              {cachedTokens.written > 0
                ? ` · ${gt`${{ tokens: cachedTokens.written.toLocaleString() }} written`}`
                : null}
            </span>
          </Field>
        </>
      )}
    </>
  );
}

/**
 * An agent whose record carries no usage still reports it turn by turn on its own thread. A long
 * thread loads only its recent turns, so the sum is a floor and says so.
 */
function ThreadTokenFields({ node }: { readonly node: AgentRunNode }) {
  const { environmentId, threadId } = node.ref;
  const turns = useQuietThreadProjection(
    threadId === null ? null : scopeThreadRef(environmentId, threadId),
  )?.projection.providerTurns;
  const totals = turnTokenTotals(turns ?? []);
  return <TokenFields {...totals} tokensAtLeast={totals.tokens !== null} />;
}

export function AgentRunDetail({
  graph,
  node,
  panelRef,
  onSelect,
  onClose,
}: {
  readonly graph: AgentRunGraph;
  readonly node: AgentRunNode;
  readonly panelRef: ScopedThreadRef;
  readonly onSelect: (id: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflowCommand = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const canOperateWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(node.ref.environmentId),
  );
  const [stopping, setStopping] = useState(false);
  const opener = useAgentThreadOpener(panelRef);

  const { environmentId, hostThreadId, subagentId } = node.ref;
  const kind = AGENT_RUN_KIND_META[node.kind];
  const timing = agentBadgeTiming(node);
  const parent = node.parentId === null ? undefined : graph.nodes.get(node.parentId);
  const openProps = opener(node.ref.threadId);
  const replyProps = node.status === "needs_you" ? opener(hostThreadId) : null;

  const stopMode = !isActiveAgentStatus(node.status)
    ? null
    : node.kind === "root"
      ? "turn"
      : (node.kind === "subagent" || node.kind === "delegated") && subagentId !== null
        ? "subagent"
        : (node.kind === "workflow" || node.kind === "workflow_agent") &&
            subagentId !== null &&
            canOperateWorkflow
          ? "workflow"
          : null;

  const stop = async () => {
    if (stopping || stopMode === null) return;
    setStopping(true);
    const result =
      stopMode === "workflow" && subagentId !== null
        ? await stopWorkflowCommand({
            environmentId,
            input: { threadId: hostThreadId, subagentId },
          })
        : await interruptTurn({
            environmentId,
            input: {
              threadId: hostThreadId,
              ...(stopMode === "subagent" && subagentId !== null ? { subagentId } : {}),
            },
          });
    setStopping(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: stopMode === "workflow" ? gt`Could not stop workflow` : gt`Could not stop agent`,
      });
    }
  };

  const needsLabel =
    node.needs === null
      ? gt`Waiting for you`
      : node.needs.kind === "approval"
        ? gt`Approval request`
        : node.needs.kind === "guest"
          ? gt`Guest message`
          : node.needs.kind === "user_only"
            ? gt`Input only you can give`
            : gt`Question`;
  const failedRuns = node.runs.filter(
    (run) => run.status === "failed" || run.status === "limited",
  ).length;

  return (
    <section
      aria-label={gt`Agent details`}
      className="max-h-[40%] min-h-0 shrink-0 overflow-y-auto border-t border-border bg-card/40"
    >
      <header className="sticky top-0 z-10 flex h-10 items-center gap-2 border-b border-border bg-background ps-3 pe-2">
        <kind.Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <SharedTooltipTrigger
          label={node.title}
          render={<h3 className="min-w-0 flex-1 truncate text-sm font-semibold" />}
        >
          {node.title}
        </SharedTooltipTrigger>
        <AgentRunStatusBadge status={node.status} {...timing} />
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Close details`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </header>
      {openProps || replyProps || stopMode !== null ? (
        <div className="flex flex-wrap items-center gap-2 px-3 pt-2.5">
          {replyProps ? (
            <Button size="xs" variant="warning-outline" {...replyProps}>
              <MessageSquareReplyIcon />
              {gt`Reply`}
            </Button>
          ) : null}
          {openProps ? (
            <Button size="xs" variant="outline" {...openProps}>
              <ExternalLinkIcon />
              {gt`Open thread`}
            </Button>
          ) : null}
          {stopMode === null ? null : (
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={stopping}
              onClick={() => void stop()}
            >
              <SquareIcon />
              {stopMode === "workflow" ? gt`Stop workflow` : gt`Stop`}
            </Button>
          )}
        </div>
      ) : null}
      <dl className="grid grid-cols-1 px-3 pt-1 pb-3 @[900px]:grid-cols-2 @[900px]:gap-x-8">
        <Field label={gt`Type`}>{m(kind.label)}</Field>
        <Field label={gt`Model`}>
          {node.model === null ? <Unknown /> : <span className="font-mono">{node.model}</span>}
        </Field>
        {node.needs !== null ? (
          <Field label={gt`Waiting for you`}>
            {needsLabel}
            {node.needs.blocking === false ? (
              <span className="text-muted-foreground"> · {gt`does not block the agent`}</span>
            ) : null}
          </Field>
        ) : null}
        {node.phase !== null ? (
          <Field label={gt`Phase`}>
            {node.phase.title ?? gt`Phase ${{ number: node.phase.index + 1 }}`}
          </Field>
        ) : null}
        {node.attempt !== null && node.attempt > 1 ? (
          <Field label={gt`Attempt`}>
            <span className="tabular-nums">{node.attempt}</span>
          </Field>
        ) : null}
        {node.progressText !== null ? (
          <Field label={gt`Progress`}>{node.progressText}</Field>
        ) : null}
        {node.runs.length > 0 ? (
          <Field label={gt`Runs`}>
            <span className="tabular-nums">{node.runs.length}</span>
            {failedRuns > 0 ? (
              <span className="text-destructive-foreground">
                {" · "}
                {gt`${{ failed: failedRuns }} failed`}
              </span>
            ) : null}
          </Field>
        ) : null}
        {node.tokens === null && node.ref.threadId !== null && node.kind !== "root" ? (
          <ThreadTokenFields node={node} />
        ) : (
          <TokenFields
            tokens={node.tokens}
            cachedTokens={node.cachedTokens}
            tokensAtLeast={node.tokensAtLeast}
          />
        )}
        <Field label={gt`Tool calls`}>
          {node.toolCalls === null ? (
            <Unknown />
          ) : (
            <span className="tabular-nums">{node.toolCalls.toLocaleString()}</span>
          )}
        </Field>
        {node.status === "working" ? <RunningNow node={node} /> : null}
        {node.kind === "root" && graph.goal !== null ? (
          <Field label={gt`Goal`}>
            <span className="line-clamp-3">{graph.goal.objective}</span>
          </Field>
        ) : null}
        {parent ? (
          <Field label={gt`Launched by`}>
            <button
              type="button"
              onClick={() => onSelect(parent.id)}
              className="max-w-full cursor-pointer truncate rounded-sm text-left text-info-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {parent.title}
            </button>
          </Field>
        ) : null}
      </dl>
    </section>
  );
}
