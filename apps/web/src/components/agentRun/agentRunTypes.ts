import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell"; // [V] así lo importa ThreadHandoffBanner.tsx:11
import type {
  EnvironmentId,
  NodeId,
  OrchestrationV2ProviderGoal,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
  RunId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";

/** Un solo estado de vista. El color sale de acá y de nada más. */
export type AgentRunStatus =
  | "needs_you" // aprobación, tarjeta solo-tuya o invitado esperando
  | "asks_coordinator" // pregunta (user_input) de un hijo: la contesta el coordinador
  | "working"
  | "preparing"
  | "queued"
  | "waiting_thread" // blockedOnThreadWait
  | "idle"
  | "failed"
  | "limited" // límite de uso
  | "stopped" // cancelled | interrupted
  | "done"
  | "unknown"; // connecting | reconnecting | offline | sin dato

export type AgentRunNodeKind =
  | "root" // el hilo orquestador
  | "thread" // hilo hijo sin registro Subagent visible (p. ej. nieto)
  | "subagent" // Subagent origin provider_native
  | "delegated" // Subagent origin app_owned (delegate_task)
  | "workflow" // Subagent con workflow (coordinador)
  | "workflow_agent" // agente de un workflow
  | "background"; // pendingBackgroundTasks de kind command | monitor | background_task

export type AgentRunNeedKind = "approval" | "user_only" | "user_input" | "guest";

/** One send to a delegate that keeps its thread across sends. */
export interface AgentRunRun {
  readonly subagentId: NodeId;
  readonly status: AgentRunStatus;
  readonly startedAtMs: number | null;
  readonly endedAtMs: number | null;
}

export interface AgentRunNode {
  /**
   * "t:<threadId>" | "s:<subagentId>" | "w:<subagentId>:<index>" | "b:<threadId>:<taskId>".
   * A delegate sent work more than once keeps the id of its first send.
   */
  readonly id: string;
  readonly parentId: string | null;
  readonly kind: AgentRunNodeKind;
  readonly title: string;
  readonly status: AgentRunStatus;
  /** null = desconocido; nunca "" */
  readonly model: string | null;
  readonly startedAtMs: number | null;
  /** null mientras corre o si no se sabe */
  readonly endedAtMs: number | null;
  readonly needs: {
    readonly kind: AgentRunNeedKind;
    readonly sinceMs: number | null;
    readonly blocking: boolean | null;
  } | null;
  /** null = desconocido (subagentes nativos en la etapa 1), nunca 0 por defecto */
  readonly tokens: number | null;
  /** The parts of `tokens` read from and written to the prompt cache; null when only a total is known. */
  readonly cachedTokens: { readonly read: number; readonly written: number } | null;
  /** `tokens` counts only the turns the app has loaded, so the real figure can be higher. */
  readonly tokensAtLeast: boolean;
  readonly toolCalls: number | null;
  readonly phase: { readonly index: number; readonly title: string | null } | null;
  /** > 1 = reintento */
  readonly attempt: number | null;
  /** Subagent.progress (texto que manda el proveedor) */
  readonly progressText: string | null;
  readonly lastToolName: string | null;
  /** oldest first; empty unless the agent was sent work more than once */
  readonly runs: ReadonlyArray<AgentRunRun>;
  readonly ref: {
    readonly environmentId: EnvironmentId;
    /** hilo a abrir; null si el nodo no tiene hilo propio */
    readonly threadId: ThreadId | null;
    /** hilo dueño del registro o del pedido (el padre, en el caso nativo) */
    readonly hostThreadId: ThreadId;
    readonly subagentId: NodeId | null;
    readonly runId: RunId | null;
  };
}

export type AgentRunMode = "goal" | "subagents" | "workflow";

export interface AgentRunGraph {
  readonly rootId: string;
  readonly nodes: ReadonlyMap<string, AgentRunNode>;
  /** hijos en orden de llegada (startedAt, luego createdAt, luego id): solo se agregan, nada se reordena */
  readonly childrenOf: ReadonlyMap<string, ReadonlyArray<string>>;
  /** de afuera hacia adentro: goal > subagents > workflow; vacío si no orquesta */
  readonly modes: ReadonlyArray<AgentRunMode>;
  readonly goal: OrchestrationV2ProviderGoal | null;
  /** hilos lanzados por un agente sin vínculo registrado (decisión 6) */
  readonly unlinked: ReadonlyArray<AgentRunNode>;
  /** el shell omite hijos ociosos: un hijo ausente no prueba que no exista */
  readonly mayHaveMore: boolean;
  readonly counts: {
    readonly launched: number; // nodos sin contar la raíz
    readonly working: number;
    readonly needsYou: number;
    readonly failed: number;
    readonly done: number;
    readonly tokensKnown: number; // suma de tokens no null
    readonly tokensReporting: number; // cuántos agentes informan tokens (sin la raíz)
    /** Of `tokensKnown`: read from or written to the prompt cache. */
    readonly tokensCached: number;
    /** Of `tokensKnown`: from agents that report only a total. */
    readonly tokensUnsplit: number;
    readonly tokensAtLeast: boolean;
  };
}

export interface AgentRunGraphInput {
  readonly root: ScopedThreadRef;
  /** shells del entorno (se pasan todos; la función filtra la descendencia) */
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
  /** projection.subagents del hilo raíz, o [] si todavía no cargó */
  readonly rootSubagents: ReadonlyArray<OrchestrationV2Subagent>;
  /** The root's loaded provider turns: what the orchestrator itself spent. */
  readonly rootTurns?: OrchestrationV2ThreadProjection["providerTurns"];
  /** shells extra que trajo getThreadFamily al pedir "puede haber más" */
  readonly familyShells?: ReadonlyArray<EnvironmentThreadShell>;
}

/** Props de la pestaña (las usa RightPanelSurfaceContent). */
export interface AgentRunPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
}

/** Props del flujo (vista B). */
export interface AgentFlowProps {
  readonly graph: AgentRunGraph;
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
}
