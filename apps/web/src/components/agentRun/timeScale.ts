const MIN_GAP_MS = 5 * 60_000;
const MIN_FOLD_MS = 30_000;
const FOLD_SHARE = 0.01;

export interface TimeGap {
  readonly startMs: number;
  readonly endMs: number;
  /** where the folded gap starts on the scale */
  readonly at: number;
}

/**
 * Maps wall-clock time to a position, in milliseconds from `startMs`. Stretches where nothing
 * ran are folded to `foldMs` each, so a few short runs spread over a night stay visible.
 */
export interface TimeScale {
  readonly startMs: number;
  readonly foldMs: number;
  readonly gaps: ReadonlyArray<TimeGap>;
  readonly toScale: (ms: number) => number;
  readonly toElapsed: (position: number) => number;
}

/** `endMs` null means still running: nothing after its start is idle. */
export type TimeSpan = readonly [startMs: number, endMs: number | null];

export function buildTimeScale(
  startMs: number,
  spans: ReadonlyArray<TimeSpan>,
  fold: boolean,
): TimeScale {
  const idle: Array<readonly [number, number]> = [];
  let activeMs = 0;
  if (fold) {
    let coveredTo = startMs;
    for (const [from, to] of spans.toSorted((a, b) => a[0] - b[0])) {
      if (from > coveredTo) idle.push([coveredTo, from]);
      const end = to ?? Number.POSITIVE_INFINITY;
      if (end > coveredTo) {
        if (to !== null) activeMs += to - Math.max(from, coveredTo);
        coveredTo = end;
      }
    }
  }
  const foldMs = Math.max(activeMs * FOLD_SHARE, MIN_FOLD_MS);
  const gaps: TimeGap[] = [];
  let folded = 0;
  for (const [from, to] of idle) {
    if (to - from < Math.max(MIN_GAP_MS, foldMs * 2)) continue;
    gaps.push({ startMs: from, endMs: to, at: from - startMs - folded });
    folded += to - from - foldMs;
  }

  const toScale = (ms: number) => {
    let position = ms - startMs;
    for (const gap of gaps) {
      if (ms <= gap.startMs) break;
      const length = gap.endMs - gap.startMs;
      position -= (Math.min(ms, gap.endMs) - gap.startMs) * (1 - foldMs / length);
    }
    return position;
  };
  const toElapsed = (position: number) => {
    let elapsed = position;
    for (const gap of gaps) {
      if (position <= gap.at) break;
      const length = gap.endMs - gap.startMs;
      elapsed += (Math.min(position - gap.at, foldMs) / foldMs) * (length - foldMs);
    }
    return elapsed;
  };
  return { startMs, foldMs, gaps, toScale, toElapsed };
}
