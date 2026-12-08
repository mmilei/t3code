import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useState } from "react";

import { useQuietThreadProjection, useThreadShells } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { buildAgentRunGraph } from "./agentRunGraph";

/**
 * The orchestrator's descendants, from the shells the app already holds plus the root's own
 * projection. The family read costs a request, so it runs only once the user asks for it.
 */
export function useAgentRunGraph(threadRef: ScopedThreadRef, enabled: boolean) {
  const shells = useThreadShells(enabled);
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

  const graph = buildAgentRunGraph({
    root: threadRef,
    shells: shells.filter((shell) => shell.environmentId === threadRef.environmentId),
    rootSubagents: projection?.subagents ?? [],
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
