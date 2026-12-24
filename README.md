# Unofficial no-telemetry local build (based on T3 Code)

An unofficial personal fork based on the MIT-licensed source code of [pingdotgg/t3code](https://github.com/pingdotgg/t3code), with three small changes and one added feature on top of upstream tag `v0.1.17` (`7d83e0cad`, 2026-12-18). This project is not affiliated with, endorsed by, or maintained by T3 Tools, Inc., and does not distribute binaries. Everything else is upstream as-is.

The original upstream README is kept in [README_old.md](./README_old.md). See [TRADEMARK.md](./TRADEMARK.md) for upstream's trademark policy.

## Why

I run a local desktop build on my own machine to drive coding agents (mainly Claude Code). On that machine, the only outbound traffic I want is the agent providers' own. Upstream ships with product analytics enabled by default and pointing at its ingest endpoint, so a stock build sends usage events unless you opt out through an environment variable or managed policy. I wanted a local build where telemetry is off by default and has nowhere to go even if something turns it back on.

The second change is only needed to produce that build on Windows. The third is a preference for a machine with memory to spare. The Agents tab exists because I run threads that launch several agents at once and wanted to see all of them in one place.

## What changed

| Commit                                                                | File                                                         | Change                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chore(local): telemetry off by default and no telemetry destination` | `apps/server/src/telemetry/AnalyticsService.ts`              | Default `enabledByDefault` set to `false` (covers both startup and shell-consent fallback). Default `T3CODE_TELEMETRY_KEY` emptied, default `T3CODE_TELEMETRY_HOST` changed from `https://ingest.t3.codes` to `http://127.0.0.1:9` (discard port). |
| `chore(local): raise Windows payload file guard for local build`      | `scripts/build-desktop-artifact.ts`                          | `WINDOWS_PACKAGED_PAYLOAD_FILE_LIMIT` raised from `80` to `350`.                                                                                                                                                                                   |
| `chore(local): keep idle agent sessions alive for 60 minutes`         | `apps/server/src/orchestration-v2/ProviderSessionManager.ts` | `DEFAULT_IDLE_TIMEOUT_MS` raised from 2 minutes to 60, so an idle agent process is not stopped and restarted between messages. Costs memory: every thread used in the last hour keeps its process.                                                 |

A fourth housekeeping commit, `chore(local): stop exporting isCiEnvironment`, removes an export in `packages/shared/src/otelEnvironment.ts` that nothing uses once telemetry is off by default, so the unused-export check passes.

### Security updates taken ahead of upstream's next release

- Electron 44.13.3 (upstream `c0594dce5`) and the preview browser's Chrome build (upstream `2c4daef53`), both cherry-picked from upstream `main`.
- `cross-spawn` 7 is pinned to 7.1.2 in `pnpm-workspace.yaml`: earlier 7.x releases have a command injection advisory on Windows (GHSA-ghv9-86vm-4v8m).

### Agents tab

A tab in the right panel of each thread that shows the agents that thread launched: provider-native subagents, delegated subagents, workflow agents and background tasks. The panel is web code; on the server, finished subagents and delegated tasks also record the tokens they used, with cache reads and writes kept apart.

- **Lanes**: a tree with one row per agent, time bars, a strip listing what is waiting on you, and a detail pane for the selected agent.
- **Live**: the same run as a flow diagram, with the lanes list underneath on wide panels.

Open it from the right panel's add menu, or from the button in a thread's lineage popover. Upstream's own **Subagents** panel (added in v0.1.16) is still there: it is a plain list with stop buttons, while this tab adds the timeline, the diagram, who needs you and token totals. The code lives in `apps/web/src/components/agentRun/`. Known gaps: threads started with `t3_thread_launch` appear as "origin not recorded" because they carry no parent link.

### Telemetry

Three layers, so no single setting re-enables sending data:

1. **Disabled by default.** With no env var set, the analytics service starts disabled (`enabledByDefault = false`).
2. **No key.** The baked-in ingest key is gone; an empty key means events have no project to land in.
3. **Dead-end host.** If telemetry were enabled anyway, events would go to `127.0.0.1:9`, which drops them locally instead of reaching `ingest.t3.codes`.

All three are still regular config defaults: setting `T3CODE_TELEMETRY_ENABLED`, `T3CODE_TELEMETRY_KEY` and `T3CODE_TELEMETRY_HOST` explicitly overrides them, exactly as upstream.

### Windows build guard

The desktop build script checks that the packaged Windows server payload stays under a file-count limit. A local Windows build crossed upstream's limit of 80 files and the build stopped there. Most of a local payload is the V8 compile cache (242 of 313 files on v0.1.17), which only builds that run on Windows include. Raising the limit to 350 lets the local artifact build; nothing else in packaging changes.

## How to build

Same as upstream (see [README_old.md](./README_old.md) and [docs/](./docs/README.md)). The desktop artifact is produced by `scripts/build-desktop-artifact.ts`.

## Keeping up with upstream

Updating is a merge of an upstream release tag into this fork's `main`:

```sh
git remote add upstream https://github.com/pingdotgg/t3code.git
git fetch upstream --tags
git merge <release tag>
```

If upstream changes the telemetry config shape, re-apply the same three defaults by hand. The translation catalogs in `apps/web/src/i18n/translations/` conflict on most updates: keep upstream's side, regenerate them, and restore the Agents tab strings. A larger upstream release can also push the Windows payload past the file guard again.

## License

MIT for the source code, same as upstream. See [LICENSE](./LICENSE) and [TRADEMARK.md](./TRADEMARK.md).
