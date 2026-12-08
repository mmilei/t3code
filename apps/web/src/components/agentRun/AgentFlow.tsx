import { EllipsisIcon, RotateCcwIcon, TargetIcon } from "lucide-react";
import { part, plural, useGT, useMessages } from "gt-react";
import { useState, type CSSProperties, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  AGENT_RUN_KIND_META,
  AGENT_RUN_STATUS_META,
  agentBadgeTiming,
  AgentRunElapsed,
} from "./agentRunStatus";
import type { AgentFlowProps, AgentRunNode, AgentRunStatus } from "./agentRunTypes";
import {
  HEADER_H,
  NODE_H,
  NODE_W,
  layoutAgentFlow,
  sameSlots,
  type EdgeTone,
  type FlowBox,
  type FlowColumnHeader,
  type FlowEdge,
  type FlowSlots,
} from "./flowLayout";

const NO_SLOTS: FlowSlots = new Map();

const ENTER =
  "transition-[opacity,translate] duration-300 starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none motion-reduce:starting:translate-y-0 motion-reduce:starting:opacity-100";
const BOX_BASE =
  "flex size-full items-center gap-2 rounded-lg border bg-background px-2.5 text-left shadow-xs outline-none transition-colors duration-300 motion-reduce:transition-none";
const BOX_CLICKABLE = "cursor-pointer focus-visible:outline-2 focus-visible:outline-ring";
const BOX_SELECTED = "outline-2 outline-ring";

const TONE_STROKE: Record<EdgeTone, string> = {
  working: "stroke-info",
  waiting: "stroke-warning",
  neutral: "stroke-muted-foreground/40",
};

function edgeStroke(edge: FlowEdge): string {
  if (edge.style === "retry") return "stroke-destructive/70";
  if (edge.style === "loop") return "stroke-info/60";
  return TONE_STROKE[edge.tone];
}

function boxStatusClass(status: AgentRunStatus): string {
  return cn(AGENT_RUN_STATUS_META[status].badge, status === "idle" && "border-border/60");
}

function Slot({ box, children }: { readonly box: FlowBox; readonly children: ReactNode }) {
  const style: CSSProperties = { left: box.x, top: box.y, width: NODE_W, height: NODE_H };
  return (
    <div className={cn("absolute", ENTER)} style={style}>
      {children}
    </div>
  );
}

function StatusLine({
  status,
  label,
  timing,
}: {
  readonly status: AgentRunStatus;
  readonly label: string;
  readonly timing?: ReturnType<typeof agentBadgeTiming>;
}) {
  const meta = AGENT_RUN_STATUS_META[status];
  return (
    <span className="flex min-w-0 items-center gap-1 text-2xs leading-4 whitespace-nowrap">
      <meta.Icon aria-hidden className={cn("size-3 shrink-0", meta.icon)} />
      <span className="truncate font-medium">{label}</span>
      {timing === undefined || timing.sinceMs === null ? null : (
        <span className="shrink-0 font-normal text-muted-foreground">
          <span aria-hidden>· </span>
          <AgentRunElapsed sinceMs={timing.sinceMs} untilMs={timing.untilMs} />
        </span>
      )}
    </span>
  );
}

function RetryBadge({ label }: { readonly label: string }) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <span className="absolute -end-1.5 -top-1.5 grid size-4 place-items-center rounded-full border border-warning bg-background text-warning-foreground" />
      }
    >
      <RotateCcwIcon aria-hidden className="size-2.5" />
    </SharedTooltipTrigger>
  );
}

function NodeBox({
  box,
  node,
  selected,
  retry,
  onSelect,
}: {
  readonly box: FlowBox;
  readonly node: AgentRunNode;
  readonly selected: boolean;
  readonly retry: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const kind = AGENT_RUN_KIND_META[node.kind];
  const attempt = node.attempt !== null && node.attempt > 1 ? node.attempt : null;
  return (
    <Slot box={box}>
      <SharedTooltipTrigger
        label={node.title}
        render={
          <button
            type="button"
            aria-current={selected ? "true" : undefined}
            onClick={() => onSelect(node.id)}
            className={cn(
              BOX_BASE,
              BOX_CLICKABLE,
              boxStatusClass(node.status),
              selected && BOX_SELECTED,
            )}
          />
        }
      >
        <kind.Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={cn(
              "truncate text-xs leading-4 font-semibold",
              node.status === "done" || node.status === "idle" || node.status === "stopped"
                ? "text-muted-foreground"
                : "text-foreground",
            )}
          >
            {node.title}
          </span>
          <StatusLine
            status={node.status}
            label={m(AGENT_RUN_STATUS_META[node.status].label)}
            timing={agentBadgeTiming(node)}
          />
        </span>
      </SharedTooltipTrigger>
      {attempt !== null || retry ? (
        <RetryBadge label={attempt === null ? gt`Retry` : gt`Attempt ${{ attempt }}`} />
      ) : null}
    </Slot>
  );
}

function JudgeBox({
  box,
  goal,
  selected,
  onSelect,
}: {
  readonly box: FlowBox;
  readonly goal: NonNullable<AgentFlowProps["graph"]["goal"]>;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const status: AgentRunStatus =
    goal.status === "active"
      ? "working"
      : goal.status === "complete"
        ? "done"
        : goal.status === "paused"
          ? "idle"
          : goal.status === "blocked"
            ? "waiting_thread"
            : "limited";
  const label =
    goal.status === "active"
      ? gt`Active`
      : goal.status === "complete"
        ? gt`Complete`
        : goal.status === "paused"
          ? gt`Paused`
          : goal.status === "blocked"
            ? gt`Blocked`
            : goal.status === "usage_limited"
              ? gt`Usage limit`
              : gt`Budget limit`;
  const checks = goal.checks;
  const detail = [
    goal.objective,
    checks === undefined ? null : gt`${{ count: checks }} checks`,
    goal.lastCheck === undefined || goal.lastCheck === ""
      ? null
      : gt`Last check: ${{ check: goal.lastCheck }}`,
  ]
    .filter(Boolean)
    .join("\n");
  const meta = AGENT_RUN_STATUS_META[status];
  return (
    <Slot box={box}>
      <SharedTooltipTrigger
        label={detail}
        render={
          <button
            type="button"
            aria-current={selected ? "true" : undefined}
            onClick={onSelect}
            className={cn(
              BOX_BASE,
              BOX_CLICKABLE,
              boxStatusClass(status),
              selected && BOX_SELECTED,
            )}
          />
        }
      >
        <TargetIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-xs leading-4 font-semibold text-foreground">
            {gt`Goal check`}
          </span>
          <span className="flex min-w-0 items-center gap-1 text-2xs leading-4 whitespace-nowrap">
            <meta.Icon aria-hidden className={cn("size-3 shrink-0", meta.icon)} />
            <span className="truncate font-medium">{label}</span>
            {checks === undefined ? null : (
              <span className="shrink-0 font-normal text-muted-foreground tabular-nums">
                <span aria-hidden>· </span>
                {gt`${plural(
                  { count: checks },
                  {
                    one: part`${{ count: checks }} check`,
                    other: part`${{ count: checks }} checks`,
                  },
                )}`}
              </span>
            )}
          </span>
        </span>
      </SharedTooltipTrigger>
    </Slot>
  );
}

function MoreBox({
  box,
  graph,
}: {
  readonly box: Extract<FlowBox, { kind: "more" }>;
  readonly graph: AgentFlowProps["graph"];
}) {
  const gt = useGT();
  const m = useMessages();
  const titles = box.hiddenIds
    .slice(0, 10)
    .flatMap((id) => {
      const node = graph.nodes.get(id);
      return node === undefined
        ? []
        : [`${node.title} · ${m(AGENT_RUN_STATUS_META[node.status].label)}`];
    })
    .join("\n");
  return (
    <Slot box={box}>
      <SharedTooltipTrigger
        label={titles}
        render={
          <div
            className={cn(
              BOX_BASE,
              "border-dashed border-muted-foreground/50 bg-muted/30 text-muted-foreground",
            )}
          />
        }
      >
        <EllipsisIcon aria-hidden className="size-4 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-xs leading-4 font-semibold tabular-nums">
            {gt`+${{ count: box.hiddenIds.length }} more`}
          </span>
          <span className="truncate text-2xs leading-4">
            {box.working > 0 ? gt`${{ count: box.working }} working` : gt`See Lanes`}
          </span>
        </span>
      </SharedTooltipTrigger>
    </Slot>
  );
}

function ColumnTitle({ header }: { readonly header: FlowColumnHeader }) {
  const gt = useGT();
  switch (header.type) {
    case "orchestrator":
      return gt({ context: "agent flow column heading" })`Orchestrator`;
    case "goal":
      return gt({ context: "agent flow column heading" })`Goal`;
    case "phase":
      return header.title === null
        ? gt`Phase ${{ number: header.phaseIndex + 1 }}`
        : gt({
            context: "agent flow column heading",
          })`Phase ${{ number: header.phaseIndex + 1 }} · ${{ title: header.title }}`;
    case "kind":
      switch (header.kind) {
        case "subagent":
          return gt({ context: "agent flow column heading" })`Subagents`;
        case "delegated":
          return gt({ context: "agent flow column heading" })`Delegated tasks`;
        case "workflow":
          return gt({ context: "agent flow column heading" })`Workflows`;
        case "workflow_agent":
          return gt({ context: "agent flow column heading" })`Workflow agents`;
        case "background":
          return gt({ context: "agent flow column heading" })`Background tasks`;
        case "thread":
          return gt({ context: "agent flow column heading" })`Threads`;
        case "root":
          return gt({ context: "agent flow column heading" })`Orchestrator`;
        case "mixed":
          return gt({ context: "agent flow column heading" })`Launched`;
      }
  }
}

export function AgentFlow({ graph, selectedId, onSelect }: AgentFlowProps) {
  const gt = useGT();
  const [slots, setSlots] = useState<FlowSlots>(NO_SLOTS);
  const layout = layoutAgentFlow(graph, slots);
  if (!sameSlots(slots, layout.slots)) setSlots(layout.slots);

  return (
    <div className="flex flex-col">
      <div className="overflow-x-auto overflow-y-hidden">
        <div className="relative" style={{ width: layout.width, height: layout.height }}>
          <div
            aria-hidden
            className="absolute inset-x-3 border-t border-border/60"
            style={{ top: HEADER_H - 8 }}
          />
          {layout.columns.map(({ col, x, header }) => (
            <h4
              key={col}
              className="absolute top-2 truncate text-2xs leading-4 font-semibold tracking-wide text-muted-foreground uppercase"
              style={{ left: x + 2, width: NODE_W - 2 }}
            >
              <ColumnTitle header={header} />
            </h4>
          ))}
          <svg
            role="img"
            aria-label={gt`Flow of the agents this thread launched, from left to right`}
            width={layout.width}
            height={layout.height}
            className="pointer-events-none absolute inset-0"
          >
            {layout.edges.map((edge) => (
              <g
                key={edge.id}
                fill="none"
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={cn(
                  "transition-[stroke] duration-300 motion-reduce:transition-none",
                  edgeStroke(edge),
                )}
              >
                <path d={edge.d} strokeDasharray={edge.style === "flow" ? undefined : "4 4"} />
                {edge.arrow === null ? null : <path d={edge.arrow} />}
              </g>
            ))}
          </svg>
          {layout.edges.flatMap((edge) =>
            edge.label === null
              ? []
              : [
                  <span
                    key={`label:${edge.id}`}
                    className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-info/40 bg-background px-2 text-3xs leading-4 whitespace-nowrap text-info-foreground"
                    style={{ left: edge.label.x, top: edge.label.y }}
                  >
                    {gt`until met`}
                  </span>,
                ],
          )}
          {layout.boxes.map((box) => {
            if (box.kind === "judge") {
              return graph.goal === null ? null : (
                <JudgeBox
                  key={box.id}
                  box={box}
                  goal={graph.goal}
                  selected={selectedId === graph.rootId}
                  onSelect={() => onSelect(graph.rootId)}
                />
              );
            }
            if (box.kind === "more") return <MoreBox key={box.id} box={box} graph={graph} />;
            const node = graph.nodes.get(box.id);
            return node === undefined ? null : (
              <NodeBox
                key={box.id}
                box={box}
                node={node}
                selected={selectedId === box.id}
                retry={layout.retryTargets.has(box.id)}
                onSelect={onSelect}
              />
            );
          })}
        </div>
      </div>
      <p className="px-3 pt-1 pb-3 text-2xs text-muted-foreground">
        {gt`No signal in T3 for the orchestrator's verification, merge or gate, so they are not drawn.`}
      </p>
    </div>
  );
}
