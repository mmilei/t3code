import {
  BotIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleEllipsisIcon,
  CirclePauseIcon,
  CircleQuestionMarkIcon,
  CircleStopIcon,
  CircleXIcon,
  GaugeIcon,
  HandIcon,
  HourglassIcon,
  MessageCircleQuestionMarkIcon,
  MessageSquareIcon,
  NetworkIcon,
  SendIcon,
  SquareTerminalIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import { msg, useMessages, type Msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { tickTextContent } from "~/lib/tickTextContent";
import type { AgentRunNode, AgentRunNodeKind, AgentRunStatus } from "./agentRunTypes";

interface StatusMeta {
  readonly label: string | Msg;
  readonly Icon: LucideIcon;
  /** Border, fill and text of the badge: state reads from icon, border style and label, not hue alone. */
  readonly badge: string;
  readonly icon: string;
}

export const AGENT_RUN_STATUS_META: Record<AgentRunStatus, StatusMeta> = {
  needs_you: {
    label: msg({ context: "agent status" })`Needs you`,
    Icon: HandIcon,
    badge:
      "border-warning bg-warning/10 text-warning-foreground ring-1 ring-warning/30 ring-offset-1 ring-offset-background",
    icon: "text-warning-foreground",
  },
  asks_coordinator: {
    label: msg({ context: "agent status, a subagent asks its coordinator" })`Asks coordinator`,
    Icon: MessageCircleQuestionMarkIcon,
    badge: "border-dashed border-info/50 bg-info/8 text-info-foreground",
    icon: "text-info-foreground",
  },
  working: {
    label: msg({ context: "agent status" })`Working`,
    Icon: CircleDotIcon,
    badge: "border-info/40 bg-info/8 text-info-foreground",
    icon: "text-info-foreground",
  },
  preparing: {
    label: msg({ context: "agent status" })`Starting`,
    Icon: CircleEllipsisIcon,
    badge: "border-dotted border-info/50 text-info-foreground",
    icon: "text-info-foreground",
  },
  queued: {
    label: msg({ context: "agent status" })`Queued`,
    Icon: CircleDashedIcon,
    badge: "border-dotted border-muted-foreground/60 text-muted-foreground",
    icon: "text-muted-foreground",
  },
  waiting_thread: {
    label: msg({ context: "agent status, waiting for another thread" })`Waiting`,
    Icon: HourglassIcon,
    badge: "border-dashed border-info/40 text-info-foreground",
    icon: "text-info-foreground",
  },
  idle: {
    label: msg({ context: "agent status" })`Idle`,
    Icon: CirclePauseIcon,
    badge: "border-transparent text-muted-foreground",
    icon: "text-muted-foreground",
  },
  failed: {
    label: msg({ context: "agent status" })`Failed`,
    Icon: CircleXIcon,
    badge: "border-dashed border-destructive/60 bg-destructive/8 text-destructive-foreground",
    icon: "text-destructive-foreground",
  },
  limited: {
    label: msg({ context: "agent status, usage limit reached" })`Limit reached`,
    Icon: GaugeIcon,
    badge: "border-dashed border-destructive/60 bg-destructive/8 text-destructive-foreground",
    icon: "text-destructive-foreground",
  },
  stopped: {
    label: msg({ context: "agent status" })`Stopped`,
    Icon: CircleStopIcon,
    badge: "border-border text-muted-foreground",
    icon: "text-muted-foreground",
  },
  done: {
    label: msg({ context: "agent status" })`Done`,
    Icon: CircleCheckIcon,
    badge: "border-border/60 text-muted-foreground",
    icon: "text-success",
  },
  unknown: {
    label: msg({ context: "agent status" })`Unknown`,
    Icon: CircleQuestionMarkIcon,
    badge: "border-dotted border-muted-foreground/50 text-muted-foreground",
    icon: "text-muted-foreground",
  },
};

export const AGENT_RUN_KIND_META: Record<
  AgentRunNodeKind,
  { readonly label: string | Msg; readonly Icon: LucideIcon }
> = {
  root: { label: msg("Orchestrator thread"), Icon: NetworkIcon },
  thread: { label: msg({ context: "agent kind" })`Thread`, Icon: MessageSquareIcon },
  subagent: { label: msg({ context: "agent kind" })`Subagent`, Icon: BotIcon },
  delegated: { label: msg("Delegated task"), Icon: SendIcon },
  workflow: { label: msg({ context: "agent kind" })`Workflow`, Icon: WorkflowIcon },
  workflow_agent: { label: msg("Workflow agent"), Icon: BotIcon },
  background: { label: msg("Background task"), Icon: SquareTerminalIcon },
};

export function isActiveAgentStatus(status: AgentRunStatus): boolean {
  return (
    status === "needs_you" ||
    status === "asks_coordinator" ||
    status === "working" ||
    status === "preparing" ||
    status === "queued" ||
    status === "waiting_thread"
  );
}

/** The state that heads each group of the lanes: several states share one heading. */
export const AGENT_RUN_GROUP_ORDER: ReadonlyArray<AgentRunStatus> = [
  "needs_you",
  "working",
  "queued",
  "failed",
  "stopped",
  "unknown",
  "done",
];

export function agentRunGroupOf(status: AgentRunStatus): AgentRunStatus {
  switch (status) {
    case "asks_coordinator":
    case "preparing":
    case "waiting_thread":
      return "working";
    case "limited":
      return "failed";
    case "idle":
      return "done";
    default:
      return status;
  }
}

export function formatAgentDuration(ms: number, resolve: MessageResolver): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes === 0) {
    return resolve(msg({ context: "elapsed time, seconds" })`${{ seconds: totalSeconds }}s`);
  }
  const hours = Math.floor(minutes / 60);
  if (hours === 0) {
    return resolve(msg({ context: "elapsed time, minutes" })`${{ minutes }}m`);
  }
  return resolve(
    msg({
      context: "elapsed time, hours and minutes",
    })`${{ hours }}h ${{ minutes: String(minutes % 60).padStart(2, "0") }}m`,
  );
}

const compactNumber = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function formatAgentTokens(tokens: number): string {
  return compactNumber.format(tokens);
}

/** Active nodes count up from `sinceMs`; finished ones show their fixed duration. Null when either end is unknown. */
export function agentBadgeTiming(
  node: Pick<AgentRunNode, "status" | "startedAtMs" | "endedAtMs"> & {
    readonly needs?: AgentRunNode["needs"];
  },
): {
  readonly sinceMs: number | null;
  readonly untilMs: number | null;
} {
  if (node.status === "needs_you") return { sinceMs: node.needs?.sinceMs ?? null, untilMs: null };
  if (isActiveAgentStatus(node.status)) return { sinceMs: node.startedAtMs, untilMs: null };
  if (node.startedAtMs !== null && node.endedAtMs !== null) {
    return { sinceMs: node.startedAtMs, untilMs: node.endedAtMs };
  }
  return { sinceMs: null, untilMs: null };
}

/** A duration that ticks through the DOM, so a running timer never re-renders the list around it. */
export function AgentRunElapsed({
  sinceMs,
  untilMs = null,
  label,
  className,
}: {
  readonly sinceMs: number;
  readonly untilMs?: number | null;
  readonly label?: (duration: string) => string;
  readonly className?: string;
}) {
  const m = useMessages();
  const format = (nowMs: number) => {
    const duration = formatAgentDuration((untilMs ?? nowMs) - sinceMs, m);
    return label ? label(duration) : duration;
  };
  return (
    <span
      className={cn("tabular-nums", className)}
      ref={tickTextContent(format, untilMs === null)}
    />
  );
}

export function AgentRunStatusBadge({
  status,
  sinceMs = null,
  untilMs = null,
  className,
}: {
  readonly status: AgentRunStatus;
  readonly sinceMs?: number | null;
  readonly untilMs?: number | null;
  readonly className?: string;
}) {
  const m = useMessages();
  const meta = AGENT_RUN_STATUS_META[status];
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-2xs font-medium leading-none whitespace-nowrap transition-colors duration-300 motion-reduce:transition-none",
        meta.badge,
        className,
      )}
    >
      <span className="relative flex size-3 shrink-0 items-center justify-center">
        {status === "needs_you" ? (
          <span
            aria-hidden
            className="absolute inset-0 rounded-full bg-warning/50 motion-safe:animate-status-ping"
          />
        ) : null}
        <meta.Icon aria-hidden className={cn("relative size-3", meta.icon)} />
      </span>
      <span>{m(meta.label)}</span>
      {sinceMs === null ? null : (
        <span className="font-normal text-muted-foreground">
          <span aria-hidden>· </span>
          <AgentRunElapsed sinceMs={sinceMs} untilMs={untilMs} />
        </span>
      )}
    </span>
  );
}
