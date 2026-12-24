import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useState } from "react";

import { useQuietThreadProjection } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadShells } from "../../state/threads";
import { buildAgentRunGraph } from "./agentRunGraph";

const NO_THREAD_SHELLS = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);

/**
 * The orchestrator's descendants, from the shells the app already holds plus the root's own
 * projection. The family read costs a request, so it runs only once the user asks for it.
 * The projection holds only the records of its loaded turns, so the rest are read once the tab
 * shows; without them a long thread's older agents have no record and show as bare threads.
 */
export function useAgentRunGraph(threadRef: ScopedThreadRef, enabled: boolean) {
  // Complete on purpose: a thread the sidebar's tag filter hides is still an agent of this run.
  const shells = useAtomValue(
    enabled ? environmentThreadShells.threadShellsAtom : NO_THREAD_SHELLS,
  );
  const projection = useQuietThreadProjection(enabled ? threadRef : null)?.projection ?? null;
  const key = scopedThreadKey(threadRef);
  const [familyKey, setFamilyKey] = useState<string | null>(null);
  const family = useEnvironmentQuery(
    familyKey === key
      ? orchestrationEnvironment.threadFamily({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        })
      : null,
  );

  const older = useEnvironmentQuery(
    enabled
      ? orchestrationEnvironment.threadSubagents({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        })
      : null,
  );
  const live = projection?.subagents ?? [];
  const liveIds = new Set(live.map((record) => record.id));

  const graph = buildAgentRunGraph({
    root: threadRef,
    shells: shells.filter((shell) => shell.environmentId === threadRef.environmentId),
    rootSubagents: [
      ...(older.data?.subagents ?? []).filter((record) => !liveIds.has(record.id)),
      ...live,
    ],
    rootTurns: projection?.providerTurns ?? [],
    familyShells: (family.data?.threads ?? []).map((thread) =>
      presentThreadShell(threadRef.environmentId, thread),
    ),
  });

  return {
    graph,
    loadMore: () => setFamilyKey(key),
    loadingMore: familyKey === key && family.isPending,
    loadedMore: familyKey === key && family.isSuccess,
    loadMoreFailed: familyKey === key && family.error !== null,
  };
}
