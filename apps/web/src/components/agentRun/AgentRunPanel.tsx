import type { ScopedThreadRef } from "@t3tools/contracts";
import { CheckIcon, ChevronRightIcon, HandIcon, Maximize2Icon, NetworkIcon } from "lucide-react";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react";
import { useState } from "react";

import {
  AGENT_RUN_WINDOWS as WINDOWS,
  selectThreadRightPanelState,
  useRightPanelStore,
  type AgentRunWindow,
} from "../../rightPanelStore";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { agentRunGraphSince } from "./agentRunGraph";
import { AgentFlow } from "./AgentFlow";
import { AgentLanes } from "./AgentLanes";
import { AgentRunDetail, useAgentThreadOpener } from "./AgentRunDetail";
import { AgentRunElapsed, formatAgentTokens } from "./agentRunStatus";
import type {
  AgentRunGraph,
  AgentRunMode,
  AgentRunNode,
  AgentRunPanelProps,
} from "./agentRunTypes";
import { useAgentRunGraph } from "./useAgentRunGraph";

type AgentRunView = "lanes" | "flow";

const WINDOW_LABEL: Record<AgentRunWindow, string | Msg> = {
  all: msg({ context: "agents time window" })`Whole run`,
  hour: msg({ context: "agents time window" })`Last hour`,
  four_hours: msg({ context: "agents time window" })`Last 4 hours`,
  last_night: msg({ context: "agents time window" })`Since last night`,
  today: msg({ context: "agents time window" })`Today`,
};

/** "Last night" starts at 20:00 of the previous day, the evening before the user went to bed. */
function windowStart(timeWindow: AgentRunWindow, nowMs: number): number | null {
  const midnight = new Date(nowMs).setHours(0, 0, 0, 0);
  switch (timeWindow) {
    case "all":
      return null;
    case "hour":
      return nowMs - 3_600_000;
    case "four_hours":
      return nowMs - 4 * 3_600_000;
    case "last_night":
      return new Date(midnight).setHours(-4);
    case "today":
      return midnight;
  }
}

const MODE_LABEL: Record<AgentRunMode, string | Msg> = {
  goal: msg({ context: "agent orchestration mode" })`Goal`,
  subagents: msg({ context: "agent orchestration mode" })`Subagents`,
  workflow: msg({ context: "agent orchestration mode" })`Workflow`,
};

function Stat({
  label,
  value,
  tone,
}: {
  readonly label: string;
  readonly value: number;
  readonly tone?: string;
}) {
  return (
    <div className="flex items-baseline gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "font-mono font-semibold tabular-nums",
          value > 0 ? tone : "text-muted-foreground/70",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function SummaryBar({
  graph,
  threadRef,
  view,
  onViewChange,
  timeWindow,
  onWindowChange,
}: {
  readonly graph: AgentRunGraph;
  readonly threadRef: ScopedThreadRef;
  readonly view: AgentRunView;
  readonly onViewChange: (view: AgentRunView) => void;
  readonly timeWindow: AgentRunWindow;
  readonly onWindowChange: (timeWindow: AgentRunWindow) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const maximized = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).maximized === true,
  );
  const { counts, modes } = graph;
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-border px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <dl className="flex min-w-0 flex-wrap items-baseline gap-x-3.5 gap-y-0.5">
          <Stat label={gt({ context: "agents summary count" })`Launched`} value={counts.launched} />
          <Stat
            label={gt({ context: "agents summary count" })`Working`}
            value={counts.working}
            tone="text-info-foreground"
          />
          <Stat
            label={gt({ context: "agents summary count" })`Needs you`}
            value={counts.needsYou}
            tone="text-warning-foreground"
          />
          <Stat
            label={gt({ context: "agents summary count" })`Failed`}
            value={counts.failed}
            tone="text-destructive-foreground"
          />
        </dl>
        <div className="flex items-center gap-2">
          <Select
            value={timeWindow}
            onValueChange={(value) => {
              if (value) onWindowChange(value);
            }}
            items={WINDOWS.map((value) => ({ value, label: m(WINDOW_LABEL[value]) }))}
          >
            <SelectTrigger size="xs" aria-label={gt`Time window`}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {WINDOWS.map((value) => (
                <SelectItem key={value} value={value}>
                  {m(WINDOW_LABEL[value])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {maximized ? null : (
            <Button
              size="xs"
              variant="outline"
              className="@[900px]:hidden"
              onClick={() => useRightPanelStore.getState().setMaximized(threadRef, true)}
            >
              <Maximize2Icon />
              {gt`Expand`}
            </Button>
          )}
          <ToggleGroup
            aria-label={gt`Agents view`}
            value={[view]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "lanes" || next === "flow") onViewChange(next);
            }}
          >
            <ToggleGroupItem value="lanes">
              {gt({ context: "agents view, timeline lanes" })`Lanes`}
            </ToggleGroupItem>
            <ToggleGroupItem value="flow">
              {gt({ context: "agents view, live flow diagram" })`Live`}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        {modes.map((mode) => (
          <span
            key={mode}
            className={cn(
              "inline-flex h-4.5 items-center gap-1 rounded-sm border px-1.5",
              mode === "goal" ? "border-border" : "border-dashed border-border",
            )}
          >
            <span className="font-medium text-foreground">{m(MODE_LABEL[mode])}</span>
            {mode === "goal" ? null : <span>{gt`inferred`}</span>}
          </span>
        ))}
        <RunTokens counts={counts} windowed={timeWindow !== "all"} />
      </div>
    </div>
  );
}

/**
 * What the run spent, with the share that was only cache traffic split out. A time window cannot
 * cut the orchestrator's own turns, so inside one the figure covers the agents alone.
 */
function RunTokens({
  counts,
  windowed,
}: {
  readonly counts: AgentRunGraph["counts"];
  readonly windowed: boolean;
}) {
  const gt = useGT();
  if (counts.tokensKnown === 0) return <span>{gt`Tokens unknown`}</span>;
  const tokens = formatAgentTokens(counts.tokensKnown);
  const fresh = Math.max(0, counts.tokensKnown - counts.tokensCached - counts.tokensUnsplit);
  const split = counts.tokensUnsplit < counts.tokensKnown;
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
      <span className="font-medium text-foreground">
        {windowed
          ? gt`Agents in this window: ${{ tokens }} tokens`
          : counts.tokensAtLeast
            ? gt`Run total: at least ${{ tokens }} tokens`
            : gt`Run total: ${{ tokens }} tokens`}
      </span>
      {split ? (
        <>
          <span aria-hidden>·</span>
          <span>{gt({
            context: "tokens not from the cache",
          })`${{ tokens: formatAgentTokens(fresh) }} new`}</span>
          <span aria-hidden>·</span>
          <span>{gt({
            context: "tokens read from or written to the prompt cache",
          })`${{ tokens: formatAgentTokens(counts.tokensCached) }} cache`}</span>
        </>
      ) : null}
      {counts.tokensUnsplit > 0 ? (
        <>
          <span aria-hidden>·</span>
          <span>{gt({
            context: "tokens whose provider gives no cache breakdown",
          })`${{ tokens: formatAgentTokens(counts.tokensUnsplit) }} not split`}</span>
        </>
      ) : null}
      {counts.tokensReporting > 0 ? (
        <>
          <span aria-hidden>·</span>
          <span>
            {gt`${plural(
              { count: counts.tokensReporting },
              {
                one: part`${{ count: counts.tokensReporting }} agent reporting`,
                other: part`${{ count: counts.tokensReporting }} agents reporting`,
              },
            )}`}
          </span>
        </>
      ) : null}
    </span>
  );
}

function NeedRow({
  node,
  panelRef,
  onSelect,
}: {
  readonly node: AgentRunNode;
  readonly panelRef: ScopedThreadRef;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const opener = useAgentThreadOpener(panelRef);
  const sameTarget = node.ref.threadId === node.ref.hostThreadId;
  const replyProps = opener(node.ref.hostThreadId);
  const openProps = sameTarget ? null : opener(node.ref.threadId);
  const kindLabel =
    node.needs === null
      ? gt`Waiting for you`
      : node.needs.kind === "approval"
        ? gt`Approval request`
        : node.needs.kind === "guest"
          ? gt`Guest message`
          : node.needs.kind === "user_only"
            ? gt`Input only you can give`
            : gt`Question`;
  const sinceMs = node.needs?.sinceMs ?? null;
  return (
    <li className="flex items-center gap-2.5 border-t border-border/60 py-1.5 ps-3 pe-2 first:border-t-0">
      <HandIcon aria-hidden className="size-4 shrink-0 text-warning-foreground" />
      <div className="min-w-0 flex-1">
        <SharedTooltipTrigger
          label={node.title}
          render={
            <button
              type="button"
              onClick={() => onSelect(node.id)}
              className="block max-w-full cursor-pointer truncate rounded-sm text-left text-sm leading-5 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          {node.title}
        </SharedTooltipTrigger>
        <p className="flex flex-wrap items-center gap-x-1.5 text-2xs text-muted-foreground">
          <span>{kindLabel}</span>
          <span aria-hidden>·</span>
          {sinceMs === null ? (
            <span>{gt`waiting`}</span>
          ) : (
            <AgentRunElapsed
              sinceMs={sinceMs}
              label={(duration) => m(msg`waiting ${{ duration }}`)}
            />
          )}
          {node.needs?.blocking === false ? (
            <>
              <span aria-hidden>·</span>
              <span>{gt`does not block`}</span>
            </>
          ) : null}
        </p>
      </div>
      {openProps ? (
        <Button size="xs" variant="outline" {...openProps}>
          {gt`Open`}
        </Button>
      ) : null}
      {replyProps ? (
        <Button size="xs" {...replyProps}>
          {gt`Reply`}
        </Button>
      ) : null}
    </li>
  );
}

function NeedsStrip({
  graph,
  panelRef,
  onSelect,
}: {
  readonly graph: AgentRunGraph;
  readonly panelRef: ScopedThreadRef;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const waiting = [...graph.nodes.values()]
    .filter((node) => node.status === "needs_you")
    .toSorted(
      (a, b) =>
        (a.needs?.sinceMs ?? Number.POSITIVE_INFINITY) -
        (b.needs?.sinceMs ?? Number.POSITIVE_INFINITY),
    );
  return (
    <section
      aria-label={gt`Needs you`}
      className={cn(
        "shrink-0 border-b border-border",
        waiting.length > 0 && "border-s-2 border-s-warning bg-warning/4",
      )}
    >
      <div className="flex h-8 items-center gap-2 ps-3 pe-2 text-xs">
        <h3 className="font-semibold">{gt`Needs you`}</h3>
        <span
          className={cn(
            "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1.5 text-2xs font-semibold tabular-nums",
            waiting.length > 0
              ? "bg-warning/16 text-warning-foreground"
              : "bg-muted text-muted-foreground",
          )}
        >
          {waiting.length}
        </span>
        {waiting.length > 1 ? (
          <span className="text-muted-foreground">{gt`oldest first`}</span>
        ) : null}
      </div>
      {waiting.length === 0 ? (
        <p className="flex h-8 items-center gap-2 border-t border-border/60 ps-3 text-xs text-muted-foreground">
          <CheckIcon aria-hidden className="size-3.5 text-success" />
          {gt`Nobody needs you`}
        </p>
      ) : (
        <ul>
          {waiting.map((node) => (
            <NeedRow key={node.id} node={node} panelRef={panelRef} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </section>
  );
}

function UnlinkedSection({
  nodes,
  panelRef,
}: {
  readonly nodes: ReadonlyArray<AgentRunNode>;
  readonly panelRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const opener = useAgentThreadOpener(panelRef);
  const [open, setOpen] = useState(false);
  if (nodes.length === 0) return null;
  return (
    <section className="border-t border-border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex h-8 w-full cursor-pointer items-center gap-1.5 ps-2.5 pe-3 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3 transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
        <span>{gt`Origin not recorded`}</span>
        <span className="tabular-nums">{nodes.length}</span>
      </button>
      {open ? (
        <ul>
          {nodes.map((node) => {
            const openProps = opener(node.ref.threadId);
            return (
              <li
                key={node.id}
                className="flex items-center gap-2 border-t border-border/60 py-1.5 ps-3 pe-2"
              >
                <div className="min-w-0 flex-1">
                  <SharedTooltipTrigger
                    label={node.title}
                    render={<p className="truncate text-xs font-medium" />}
                  >
                    {node.title}
                  </SharedTooltipTrigger>
                  <p className="text-2xs text-muted-foreground">
                    {gt`Launched by an agent, origin not recorded`}
                  </p>
                </div>
                {openProps ? (
                  <Button size="xs" variant="outline" {...openProps}>
                    {gt`Open`}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function LoadMore({
  loading,
  failed,
  onLoad,
}: {
  readonly loading: boolean;
  readonly failed: boolean;
  readonly onLoad: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">
        {failed ? gt`Could not load the rest` : gt`Idle agents may be missing`}
      </span>
      <Button size="xs" variant="outline" disabled={loading} onClick={onLoad}>
        {gt`Load more`}
      </Button>
    </div>
  );
}

export default function AgentRunPanel({ threadRef, visible }: AgentRunPanelProps) {
  const gt = useGT();
  const {
    graph: whole,
    loadMore,
    loadingMore,
    loadedMore,
    loadMoreFailed,
  } = useAgentRunGraph(threadRef, visible);
  const [view, setView] = useState<AgentRunView>("lanes");
  // The start is fixed when the window is picked or the tab opens: a start that slid with the
  // clock would drop rows out from under the user.
  const [timeWindow, setWindow] = useState<{
    readonly key: AgentRunWindow;
    readonly sinceMs: number | null;
  }>(() => {
    const { byThreadKey } = useRightPanelStore.getState();
    const key = selectThreadRightPanelState(byThreadKey, threadRef).agentRunWindow ?? "all";
    return { key, sinceMs: windowStart(key, Date.now()) };
  });
  const pickWindow = (key: AgentRunWindow) => {
    setWindow({ key, sinceMs: windowStart(key, Date.now()) });
    useRightPanelStore.getState().setAgentRunWindow(threadRef, key);
  };
  const { graph, earlier } = agentRunGraphSince(whole, timeWindow.sinceMs);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId === null ? null : (graph.nodes.get(selectedId) ?? null);
  const empty = whole.counts.launched === 0 && whole.goal === null;
  const lanes = (
    <AgentLanes
      graph={graph}
      sinceMs={timeWindow.sinceMs}
      selectedId={selectedId}
      onSelect={setSelectedId}
    />
  );
  const loadMoreNode =
    graph.mayHaveMore && !loadedMore ? (
      <LoadMore loading={loadingMore} failed={loadMoreFailed} onLoad={loadMore} />
    ) : null;

  return (
    <div
      className={cn(
        "@container flex h-full min-h-0 w-full min-w-0 flex-col bg-background text-foreground",
        !visible && "hidden",
      )}
    >
      {empty ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <Empty size="compact">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <NetworkIcon aria-hidden />
              </EmptyMedia>
              <EmptyTitle>{gt`This thread has not launched agents`}</EmptyTitle>
              <EmptyDescription>
                {gt`When it delegates tasks or launches subagents or a workflow, they appear here live.`}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
          {loadMoreNode}
          <UnlinkedSection nodes={graph.unlinked} panelRef={threadRef} />
        </div>
      ) : (
        <>
          <SummaryBar
            graph={graph}
            threadRef={threadRef}
            view={view}
            onViewChange={setView}
            timeWindow={timeWindow.key}
            onWindowChange={pickWindow}
          />
          <NeedsStrip graph={whole} panelRef={threadRef} onSelect={setSelectedId} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {view === "lanes" ? (
              lanes
            ) : (
              <>
                <AgentFlow graph={graph} selectedId={selectedId} onSelect={setSelectedId} />
                <div className="hidden border-t border-border @[900px]:block">{lanes}</div>
              </>
            )}
            {earlier > 0 ? (
              <div className="flex items-center gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 tabular-nums">
                  {gt`${plural(
                    { count: earlier },
                    {
                      one: part`${{ count: earlier }} earlier run is outside this window`,
                      other: part`${{ count: earlier }} earlier runs are outside this window`,
                    },
                  )}`}
                </span>
                <Button size="xs" variant="outline" onClick={() => pickWindow("all")}>
                  {gt`Show all`}
                </Button>
              </div>
            ) : null}
            {loadMoreNode}
            <UnlinkedSection nodes={graph.unlinked} panelRef={threadRef} />
          </div>
          {selected ? (
            <AgentRunDetail
              graph={graph}
              node={selected}
              panelRef={threadRef}
              onSelect={setSelectedId}
              onClose={() => setSelectedId(null)}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
