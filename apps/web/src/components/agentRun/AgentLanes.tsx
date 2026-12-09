import { secondTick } from "@t3tools/client-runtime/clock";
import { ChevronRightIcon, FoldHorizontalIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { part, plural, useGT, useMessages } from "gt-react";
import { useState, type CSSProperties, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle } from "../ui/toggle";
import { tickTextContent } from "~/lib/tickTextContent";
import {
  AGENT_RUN_GROUP_ORDER,
  AGENT_RUN_KIND_META,
  AGENT_RUN_STATUS_META,
  agentBadgeTiming,
  agentRunGroupOf,
  AgentRunStatusBadge,
  formatAgentDuration,
  formatAgentTokens,
  isActiveAgentStatus,
} from "./agentRunStatus";
import type { AgentRunGraph, AgentRunNode, AgentRunStatus } from "./agentRunTypes";
import { buildTimeScale, type TimeGap, type TimeSpan } from "./timeScale";

const clockTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const MIN_SPAN_MS = 60_000;
const INDENT_PX = 18;
const TICK_FRACTIONS = [0.25, 0.5, 0.75] as const;

type LaneRow =
  | { readonly type: "node"; readonly id: string; readonly depth: number }
  | { readonly type: "run"; readonly id: string; readonly index: number; readonly depth: number }
  | {
      readonly type: "group";
      readonly status: AgentRunStatus;
      readonly count: number;
      readonly open: boolean;
    }
  | {
      readonly type: "fold";
      readonly key: string;
      readonly ids: ReadonlyArray<string>;
      readonly depth: number;
      readonly open: boolean;
    };

function foldKey(node: AgentRunNode): string {
  return `${node.kind}:${node.title.split(/[\s:]/)[0] ?? ""}`;
}

/** Four or more finished siblings that start alike ("Investigate: a", "Investigate: b") fold into one row. */
function buildRows(
  graph: AgentRunGraph,
  isOpen: (key: string, defaultOpen: boolean) => boolean,
): ReadonlyArray<LaneRow> {
  const rows: LaneRow[] = [];
  const existing = (ids: ReadonlyArray<string>) => ids.filter((id) => graph.nodes.has(id));

  const pushNode = (id: string, depth: number) => {
    const node = graph.nodes.get(id);
    if (!node) return;
    rows.push({ type: "node", id, depth });
    if (node.runs.length > 0 && isOpen(`r:${id}`, false)) {
      for (let index = node.runs.length - 1; index >= 0; index -= 1) {
        rows.push({ type: "run", id, index, depth: depth + 1 });
      }
    }
    const kids = existing(graph.childrenOf.get(id) ?? []);
    if (kids.length > 0 && isOpen(`n:${id}`, node.status !== "done")) emit(kids, depth + 1, id);
  };

  const emit = (ids: ReadonlyArray<string>, depth: number, parentId: string) => {
    const doneByKey = new Map<string, string[]>();
    for (const id of ids) {
      const node = graph.nodes.get(id);
      if (node?.status !== "done") continue;
      const key = foldKey(node);
      doneByKey.set(key, [...(doneByKey.get(key) ?? []), id]);
    }
    const folds = new Map<string, { key: string; ids: ReadonlyArray<string> }>();
    const folded = new Set<string>();
    for (const [key, list] of doneByKey) {
      if (list.length < 4) continue;
      folds.set(list[0]!, { key: `${parentId}|${key}`, ids: list });
      for (const id of list) folded.add(id);
    }
    for (const id of ids) {
      const fold = folds.get(id);
      if (fold) {
        const open = isOpen(`f:${fold.key}`, false);
        rows.push({ type: "fold", key: fold.key, ids: fold.ids, depth, open });
        if (open) for (const foldedId of fold.ids) pushNode(foldedId, depth + 1);
        continue;
      }
      if (!folded.has(id)) pushNode(id, depth);
    }
  };

  rows.push({ type: "node", id: graph.rootId, depth: 0 });
  const kids = existing(graph.childrenOf.get(graph.rootId) ?? []);
  for (const status of AGENT_RUN_GROUP_ORDER) {
    const members = kids.filter((id) => agentRunGroupOf(graph.nodes.get(id)!.status) === status);
    if (members.length === 0) continue;
    const open = isOpen(`g:${status}`, status !== "done");
    rows.push({ type: "group", status, count: members.length, open });
    if (open) emit(members, 1, graph.rootId);
  }
  return rows;
}

/** The orchestrator runs the whole time, so only what it launched says where the idle stretches are. */
function axisOf(graph: AgentRunGraph, sinceMs: number | null) {
  let startMs: number | null = null;
  let endMs: number | null = null;
  let live = false;
  const spans: TimeSpan[] = [];
  for (const node of graph.nodes.values()) {
    if (node.startedAtMs !== null) {
      startMs = startMs === null ? node.startedAtMs : Math.min(startMs, node.startedAtMs);
      endMs = Math.max(endMs ?? 0, node.endedAtMs ?? node.startedAtMs);
    }
    if (isActiveAgentStatus(node.status)) live = true;
    if (node.id === graph.rootId) continue;
    for (const item of node.runs.length > 0 ? node.runs : [node]) {
      if (item.startedAtMs === null) continue;
      const open = item.endedAtMs === null && isActiveAgentStatus(item.status);
      spans.push([item.startedAtMs, open ? null : (item.endedAtMs ?? item.startedAtMs)]);
    }
  }
  if (startMs !== null && sinceMs !== null) startMs = Math.max(startMs, sinceMs);
  const from = startMs ?? 0;
  return {
    startMs,
    endMs,
    live,
    spans: spans.map(([start, end]): TimeSpan => [Math.max(start, from), end]),
  };
}

const barStyle = (from: number, to: number | null): CSSProperties => ({
  left: `calc(${from} / var(--agent-span) * 100%)`,
  width:
    to === null
      ? `calc((var(--agent-span) - ${from}) / var(--agent-span) * 100%)`
      : `calc(${to - from} / var(--agent-span) * 100%)`,
});

const BAR_BASE = "absolute top-1/2 h-2 min-w-[5px] -translate-y-1/2 rounded-full";

interface BarLook {
  readonly className: string;
  readonly style?: CSSProperties;
}

const BAR_WAITING: BarLook = {
  className: "bg-warning/15 ring-1 ring-warning ring-inset",
  style: {
    backgroundImage: "repeating-linear-gradient(135deg, var(--warning) 0 2px, transparent 2px 6px)",
  },
};

function barLook(status: AgentRunStatus): BarLook {
  switch (status) {
    case "working":
    case "preparing":
    case "asks_coordinator":
    case "waiting_thread":
      return { className: "bg-info" };
    case "needs_you":
      return BAR_WAITING;
    case "queued":
      return {
        className: "ring-1 ring-muted-foreground/70 ring-inset",
        style: {
          backgroundImage:
            "repeating-linear-gradient(90deg, var(--background) 0 3px, transparent 3px 6px)",
        },
      };
    case "failed":
    case "limited":
      return { className: "bg-destructive/80" };
    case "stopped":
      return { className: "bg-muted-foreground/30" };
    case "unknown":
      return { className: "border border-dashed border-muted-foreground/60" };
    default:
      return { className: "bg-muted-foreground/45" };
  }
}

function Bar({
  look,
  style,
  className,
}: {
  readonly look: BarLook;
  readonly style: CSSProperties;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(BAR_BASE, look.className, className)}
      style={{ ...look.style, ...style }}
    />
  );
}

type BarItem = Pick<AgentRunNode, "status" | "startedAtMs" | "endedAtMs"> & {
  readonly needs?: AgentRunNode["needs"];
};

function LaneBar({ node, at }: { readonly node: BarItem; readonly at: (ms: number) => number }) {
  const start = node.startedAtMs;
  if (start === null) return null;
  const from = at(start);
  const to = node.endedAtMs === null ? null : at(node.endedAtMs);
  const open = to === null && isActiveAgentStatus(node.status);
  if (to === null && !open) {
    return (
      <Bar
        look={barLook(node.status)}
        className="w-[5px]"
        style={{ left: `calc(${from} / var(--agent-span) * 100%)` }}
      />
    );
  }
  const waitingFrom = node.status === "needs_you" ? (node.needs?.sinceMs ?? null) : null;
  if (waitingFrom !== null && waitingFrom > start) {
    const split = at(waitingFrom);
    return (
      <>
        <Bar look={{ className: "bg-info" }} style={barStyle(from, split)} />
        <Bar look={BAR_WAITING} style={barStyle(split, to)} />
      </>
    );
  }
  return (
    <>
      <Bar look={barLook(node.status)} style={barStyle(from, to)} />
      {to !== null && (node.status === "failed" || node.status === "limited") ? (
        <XIcon
          aria-hidden
          className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-background text-destructive-foreground"
          style={{ left: `calc(${to} / var(--agent-span) * 100%)` }}
        />
      ) : null}
    </>
  );
}

function Chevron({
  open,
  label,
  onToggle,
}: {
  readonly open: boolean;
  readonly label: string;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className="grid size-[18px] shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <ChevronRightIcon
        className={cn(
          "size-3 transition-transform duration-150 motion-reduce:transition-none",
          open && "rotate-90",
        )}
      />
    </button>
  );
}

const ROW_CLASS =
  "relative flex min-h-7 w-full border-b border-border/60 transition-[opacity,translate] duration-300 starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none motion-reduce:starting:translate-y-0 motion-reduce:starting:opacity-100";
const TREE_CELL_CLASS = "flex min-w-0 flex-1 items-center gap-1.5 pe-2";
const LANE_CELL_CLASS =
  "relative hidden w-[40%] shrink-0 overflow-hidden border-s border-border/60 @[560px]:block";

function LaneCell({ children }: { readonly children?: ReactNode }) {
  return (
    <div aria-hidden className={LANE_CELL_CLASS}>
      <div className="absolute inset-x-3 inset-y-0">{children}</div>
    </div>
  );
}

export function AgentLanes({
  graph,
  sinceMs = null,
  selectedId,
  onSelect,
}: {
  readonly graph: AgentRunGraph;
  /** start of the time window, or null for the whole run */
  readonly sinceMs?: number | null;
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [openState, setOpenState] = useState<Readonly<Record<string, boolean>>>({});
  const [foldIdle, setFoldIdle] = useState(true);
  const isOpen = (key: string, defaultOpen: boolean) => openState[key] ?? defaultOpen;
  const toggle = (key: string, defaultOpen: boolean) =>
    setOpenState((current) => ({ ...current, [key]: !(current[key] ?? defaultOpen) }));

  const rows = buildRows(graph, isOpen);
  const { startMs, endMs, live, spans } = axisOf(graph, sinceMs);
  const folded = buildTimeScale(startMs ?? 0, spans, true);
  const scale = foldIdle ? folded : buildTimeScale(startMs ?? 0, spans, false);
  const at = (ms: number) => scale.toScale(Math.max(ms, scale.startMs));
  const spanAt = (nowMs: number) => Math.max(at(live ? nowMs : (endMs ?? 0)), MIN_SPAN_MS);
  const labelledGaps = new Set(
    scale.gaps.toSorted((a, b) => b.endMs - b.startMs - (a.endMs - a.startMs)).slice(0, 1),
  );
  const writeSpan = (node: HTMLElement | null) => {
    if (!node || startMs === null) return;
    const write = () => node.style.setProperty("--agent-span", String(spanAt(Date.now())));
    write();
    return live ? secondTick.subscribe(write) : undefined;
  };

  const renderNode = (id: string, depth: number) => {
    const node = graph.nodes.get(id);
    if (!node) return null;
    const kids = (graph.childrenOf.get(id) ?? []).filter((kid) => graph.nodes.has(kid));
    const key = `n:${id}`;
    const open = isOpen(key, node.status !== "done");
    const selected = selectedId === id;
    const { Icon } = AGENT_RUN_KIND_META[node.kind];
    const timing = agentBadgeTiming(node);
    return (
      <div
        key={id}
        onClick={() => onSelect(id)}
        className={cn(
          ROW_CLASS,
          "cursor-default hover:bg-accent/50",
          selected &&
            "bg-info/8 before:absolute before:inset-y-0 before:start-0 before:w-0.5 before:bg-info",
        )}
      >
        <div className={TREE_CELL_CLASS} style={{ paddingInlineStart: 8 + depth * INDENT_PX }}>
          {kids.length > 0 && node.kind !== "root" ? (
            <Chevron
              open={open}
              label={
                open ? gt`Collapse ${{ title: node.title }}` : gt`Expand ${{ title: node.title }}`
              }
              onToggle={() => toggle(key, node.status !== "done")}
            />
          ) : (
            <span className="size-[18px] shrink-0" />
          )}
          <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <SharedTooltipTrigger
            label={node.title}
            render={
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                className={cn(
                  "min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left text-xs leading-7 font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  node.status === "done" && "text-muted-foreground",
                )}
              />
            }
          >
            {node.title}
          </SharedTooltipTrigger>
          {node.attempt !== null && node.attempt > 1 ? (
            <SharedTooltipTrigger
              label={gt`Attempt ${{ attempt: node.attempt }}`}
              render={
                <span className="inline-flex h-4 shrink-0 items-center gap-0.5 rounded-sm bg-muted px-1 text-3xs font-medium text-muted-foreground tabular-nums" />
              }
            >
              <RotateCcwIcon aria-hidden className="size-2.5" />
              {node.attempt}
            </SharedTooltipTrigger>
          ) : null}
          {node.runs.length > 0 ? (
            <SharedTooltipTrigger
              label={runsLabel(node)}
              render={
                <button
                  type="button"
                  aria-expanded={isOpen(`r:${id}`, false)}
                  onClick={(event) => {
                    event.stopPropagation();
                    toggle(`r:${id}`, false);
                  }}
                  className="inline-flex h-4 shrink-0 cursor-pointer items-center rounded-sm bg-muted px-1 text-3xs font-medium text-muted-foreground tabular-nums outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
            >
              ×{node.runs.length}
            </SharedTooltipTrigger>
          ) : null}
          {node.model !== null ? (
            <span className="hidden h-4 max-w-28 shrink-0 items-center truncate rounded-sm bg-muted px-1 font-mono text-3xs text-muted-foreground @[900px]:inline-flex">
              {node.model}
            </span>
          ) : null}
          <AgentRunStatusBadge status={node.status} {...timing} />
        </div>
        <LaneCell>
          {startMs === null ? null : node.runs.length > 0 ? (
            node.runs.map((run) => <LaneBar key={run.subagentId} node={run} at={at} />)
          ) : (
            <LaneBar node={node} at={at} />
          )}
        </LaneCell>
      </div>
    );
  };

  const runsLabel = (node: AgentRunNode) => {
    const failed = node.runs.filter(
      (run) => run.status === "failed" || run.status === "limited",
    ).length;
    const count = node.runs.length;
    const total = gt`${plural({ count }, { one: part`${{ count }} run`, other: part`${{ count }} runs` })}`;
    return failed === 0 ? total : `${total} · ${gt`${{ failed }} failed`}`;
  };

  const renderRun = (row: Extract<LaneRow, { type: "run" }>) => {
    const run = graph.nodes.get(row.id)?.runs[row.index];
    if (!run) return null;
    return (
      <div
        key={`${row.id}:${run.subagentId}`}
        onClick={() => onSelect(row.id)}
        className={cn(ROW_CLASS, "cursor-default hover:bg-accent/50")}
      >
        <div
          className={TREE_CELL_CLASS}
          style={{ paddingInlineStart: 8 + row.depth * INDENT_PX + 18 }}
        >
          <span className="min-w-0 flex-1 truncate text-xs leading-7 text-muted-foreground tabular-nums">
            {gt`Run ${{ number: row.index + 1 }}`}
            {run.startedAtMs === null ? null : (
              <span className="ms-1.5 text-2xs text-muted-foreground/70">
                {clockTime.format(run.startedAtMs)}
              </span>
            )}
          </span>
          <AgentRunStatusBadge status={run.status} {...agentBadgeTiming(run)} />
        </div>
        <LaneCell>{startMs === null ? null : <LaneBar node={run} at={at} />}</LaneCell>
      </div>
    );
  };

  const renderFold = (row: Extract<LaneRow, { type: "fold" }>) => {
    const list = row.ids.flatMap((id) => graph.nodes.get(id) ?? []);
    const first = list[0];
    if (!first) return null;
    const { Icon } = AGENT_RUN_KIND_META[first.kind];
    const key = `f:${row.key}`;
    const word = first.title.split(/[\s:]/)[0] ?? first.title;
    const tokensKnown = list.every((node) => node.tokens !== null);
    const tokens = list.reduce((sum, node) => sum + (node.tokens ?? 0), 0);
    const foldStart = Math.min(...list.map((node) => node.startedAtMs ?? Infinity));
    const foldEnd = Math.max(...list.map((node) => node.endedAtMs ?? -Infinity));
    const total =
      Number.isFinite(foldStart) && Number.isFinite(foldEnd) ? foldEnd - foldStart : null;
    const detail = [
      gt`${{ count: list.length }} done`,
      tokensKnown ? gt`${{ tokens: formatAgentTokens(tokens) }} tokens` : null,
      total === null ? null : gt`${{ duration: formatAgentDuration(total, m) }} total`,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <div key={key} className={cn(ROW_CLASS, "hover:bg-accent/50")}>
        <div className={TREE_CELL_CLASS} style={{ paddingInlineStart: 8 + row.depth * INDENT_PX }}>
          <Chevron
            open={row.open}
            label={row.open ? gt`Collapse ${{ title: word }}` : gt`Expand ${{ title: word }}`}
            onToggle={() => toggle(key, false)}
          />
          <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <SharedTooltipTrigger
            label={detail}
            render={
              <span className="min-w-0 truncate text-xs leading-7 font-medium text-muted-foreground" />
            }
          >
            {word}
          </SharedTooltipTrigger>
          <span className="inline-flex h-4 shrink-0 items-center rounded-sm bg-muted px-1 text-3xs font-medium text-muted-foreground tabular-nums">
            ×{list.length}
          </span>
          <span className="hidden min-w-0 flex-1 truncate text-2xs text-muted-foreground @[900px]:block">
            {detail}
          </span>
          <span className="flex-1 @[900px]:hidden" />
          <AgentRunStatusBadge status="done" />
        </div>
        <LaneCell>
          {startMs === null || !Number.isFinite(foldStart) || !Number.isFinite(foldEnd) ? null : (
            <Bar
              look={{ className: "bg-muted-foreground/45" }}
              style={barStyle(at(foldStart), at(foldEnd))}
            />
          )}
        </LaneCell>
      </div>
    );
  };

  const renderGroup = (row: Extract<LaneRow, { type: "group" }>) => {
    const meta = AGENT_RUN_STATUS_META[row.status];
    const key = `g:${row.status}`;
    return (
      <div key={key} className={cn(ROW_CLASS, "min-h-7 bg-muted/40")}>
        <div className={cn(TREE_CELL_CLASS, "ps-2")}>
          <Chevron
            open={row.open}
            label={
              row.open
                ? gt`Collapse ${{ group: m(meta.label) }}`
                : gt`Expand ${{ group: m(meta.label) }}`
            }
            onToggle={() => toggle(key, row.status !== "done")}
          />
          <meta.Icon aria-hidden className={cn("size-3.5 shrink-0", meta.icon)} />
          <span className="text-xs leading-7 font-semibold text-muted-foreground">
            {m(meta.label)}
          </span>
          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-muted px-1.5 text-2xs font-semibold text-muted-foreground tabular-nums">
            {row.count}
          </span>
        </div>
        <LaneCell />
      </div>
    );
  };

  const agentCount = graph.counts.launched;
  const elapsedAt = (nowMs: number, fraction: number) =>
    formatAgentDuration(scale.toElapsed(spanAt(nowMs) * fraction), m);
  const gapStyle = (gap: TimeGap) => barStyle(gap.at, gap.at + scale.foldMs);
  return (
    <div className="relative" ref={writeSpan}>
      <div className="sticky top-0 z-10 flex h-8 border-b border-border bg-background text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-2 ps-3 pe-2">
          <span className="font-semibold">{gt({ context: "agent lanes heading" })`Runs`}</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
            {gt`${plural(
              { count: agentCount },
              {
                one: part`${{ count: agentCount }} agent`,
                other: part`${{ count: agentCount }} agents`,
              },
            )}`}
          </span>
          {folded.gaps.length > 0 ? (
            <SharedTooltipTrigger
              label={foldIdle ? gt`Show idle time at full length` : gt`Fold idle time`}
              render={
                <Toggle
                  size="xs"
                  variant="outline"
                  className="hidden @[560px]:inline-flex"
                  aria-label={gt`Fold idle time`}
                  pressed={foldIdle}
                  onPressedChange={setFoldIdle}
                />
              }
            >
              <FoldHorizontalIcon />
            </SharedTooltipTrigger>
          ) : null}
        </div>
        <div aria-hidden className={cn(LANE_CELL_CLASS, "bg-background")}>
          {startMs === null ? null : (
            <div className="absolute inset-x-3 inset-y-0 text-2xs text-muted-foreground tabular-nums">
              <span className="absolute start-0 flex h-full items-center">0</span>
              {scale.gaps.length > 0
                ? scale.gaps.map((gap) =>
                    labelledGaps.has(gap) ? (
                      <span
                        key={gap.startMs}
                        className="absolute flex h-full items-center justify-center overflow-visible whitespace-nowrap"
                        style={gapStyle(gap)}
                      >
                        <span className="rounded-sm bg-background px-0.5">
                          {formatAgentDuration(gap.endMs - gap.startMs, m)}
                        </span>
                      </span>
                    ) : null,
                  )
                : TICK_FRACTIONS.map((fraction) => (
                    <span
                      key={fraction}
                      className={cn(
                        "absolute flex h-full -translate-x-1/2 items-center whitespace-nowrap",
                        fraction !== 0.5 && "hidden @[900px]:flex",
                      )}
                      style={{ left: `${fraction * 100}%` }}
                      ref={tickTextContent((nowMs) => elapsedAt(nowMs, fraction), live)}
                    />
                  ))}
              <span
                className="absolute end-0 flex h-full items-center bg-background ps-1 whitespace-nowrap"
                ref={tickTextContent((nowMs) => elapsedAt(nowMs, 1), live)}
              />
            </div>
          )}
        </div>
      </div>
      <div className="relative">
        {startMs === null ? null : (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 end-0 hidden w-[40%] @[560px]:block"
          >
            <div className="absolute inset-x-3 inset-y-0">
              {scale.gaps.length > 0
                ? scale.gaps.map((gap) => (
                    <span
                      key={gap.startMs}
                      className="absolute inset-y-0 border-x border-dashed border-border bg-muted/60"
                      style={gapStyle(gap)}
                    />
                  ))
                : TICK_FRACTIONS.map((fraction) => (
                    <span
                      key={fraction}
                      className="absolute inset-y-0 border-s border-border/50"
                      style={{ left: `${fraction * 100}%` }}
                    />
                  ))}
              {live ? (
                <span className="absolute inset-y-0 end-0 border-e-2 border-info/60" />
              ) : null}
            </div>
          </div>
        )}
        {rows.map((row) =>
          row.type === "node"
            ? renderNode(row.id, row.depth)
            : row.type === "run"
              ? renderRun(row)
              : row.type === "fold"
                ? renderFold(row)
                : renderGroup(row),
        )}
      </div>
    </div>
  );
}
