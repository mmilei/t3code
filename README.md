# Unofficial no-telemetry local build (based on T3 Code)

An unofficial personal fork based on the MIT-licensed source code of [pingdotgg/t3code](https://github.com/pingdotgg/t3code), with three small changes on top of upstream `c6837d14f` (2026-12-06). This project is not affiliated with, endorsed by, or maintained by T3 Tools, Inc., and does not distribute binaries. Everything else is upstream as-is.

The original upstream README is kept in [README_old.md](./README_old.md). See [TRADEMARK.md](./TRADEMARK.md) for upstream's trademark policy.

## Why

I run a local desktop build on my own machine to drive coding agents (mainly Claude Code). On that machine, the only outbound traffic I want is the agent providers' own. Upstream ships with product analytics enabled by default and pointing at its ingest endpoint, so a stock build sends usage events unless you opt out through an environment variable or managed policy. I wanted a local build where telemetry is off by default and has nowhere to go even if something turns it back on.

The second change is only needed to produce that build on Windows. The third is a preference for a machine with memory to spare.

## What changed

| Commit                                                                | File                                                         | Change                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chore(local): telemetry off by default and no telemetry destination` | `apps/server/src/telemetry/AnalyticsService.ts`              | Default `enabledByDefault` set to `false` (covers both startup and shell-consent fallback). Default `T3CODE_TELEMETRY_KEY` emptied, default `T3CODE_TELEMETRY_HOST` changed from `https://ingest.t3.codes` to `http://127.0.0.1:9` (discard port). |
| `chore(local): raise Windows payload file guard for local build`      | `scripts/build-desktop-artifact.ts`                          | `WINDOWS_PACKAGED_PAYLOAD_FILE_LIMIT` raised from `80` to `120`.                                                                                                                                                                                   |
| `chore(local): keep idle agent sessions alive for 60 minutes`         | `apps/server/src/orchestration-v2/ProviderSessionManager.ts` | `DEFAULT_IDLE_TIMEOUT_MS` raised from 2 minutes to 60, so an idle agent process is not stopped and restarted between messages. Costs memory: every thread used in the last hour keeps its process.                                                 |

### Telemetry

Three layers, so no single setting re-enables sending data:

1. **Disabled by default.** With no env var set, the analytics service starts disabled (`enabledByDefault = false`).
2. **No key.** The baked-in ingest key is gone; an empty key means events have no project to land in.
3. **Dead-end host.** If telemetry were enabled anyway, events would go to `127.0.0.1:9`, which drops them locally instead of reaching `ingest.t3.codes`.

All three are still regular config defaults: setting `T3CODE_TELEMETRY_ENABLED`, `T3CODE_TELEMETRY_KEY` and `T3CODE_TELEMETRY_HOST` explicitly overrides them, exactly as upstream.

### Windows build guard

The desktop build script checks that the packaged Windows server payload stays under a file-count limit. A local Windows build crossed upstream's limit of 80 files and the build stopped there. Raising it to 120 lets the local artifact build; nothing else in packaging changes.

## How to build

Same as upstream (see [README_old.md](./README_old.md) and [docs/](./docs/README.md)). The desktop artifact is produced by `scripts/build-desktop-artifact.ts`.

## Keeping up with upstream

The changes are three isolated commits, so updating is a rebase onto the new upstream `main`:

```sh
git remote add upstream https://github.com/pingdotgg/t3code.git
git fetch upstream
git rebase upstream/main
```

If upstream changes the telemetry config shape, re-apply the same three defaults by hand.

## License

MIT for the source code, same as upstream. See [LICENSE](./LICENSE) and [TRADEMARK.md](./TRADEMARK.md).
