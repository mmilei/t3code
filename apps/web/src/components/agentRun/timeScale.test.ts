import { describe, expect, it } from "vite-plus/test";

import { buildTimeScale } from "./timeScale";

const MIN = 60_000;

describe("buildTimeScale", () => {
  it("folds a long idle stretch and maps both ways across it", () => {
    // 10 min of work, 3 h of nothing, 10 min of work
    const scale = buildTimeScale(
      0,
      [
        [0, 10 * MIN],
        [190 * MIN, 200 * MIN],
      ],
      true,
    );
    expect(scale.gaps).toEqual([{ startMs: 10 * MIN, endMs: 190 * MIN, at: 10 * MIN }]);
    expect(scale.foldMs).toBe(MIN / 2);
    expect(scale.toScale(10 * MIN)).toBe(10 * MIN);
    expect(scale.toScale(100 * MIN)).toBe(10.25 * MIN);
    expect(scale.toScale(200 * MIN)).toBe(20.5 * MIN);
    expect(scale.toElapsed(20.5 * MIN)).toBe(200 * MIN);
    expect(scale.toElapsed(10.25 * MIN)).toBe(100 * MIN);
  });

  it("keeps short pauses, overlapping work and everything after a running span", () => {
    const scale = buildTimeScale(
      0,
      [
        [0, 20 * MIN],
        [10 * MIN, 30 * MIN],
        [33 * MIN, null],
        [500 * MIN, 510 * MIN],
      ],
      true,
    );
    expect(scale.gaps).toEqual([]);
    expect(scale.toScale(600 * MIN)).toBe(600 * MIN);
  });

  it("is linear when folding is off", () => {
    const scale = buildTimeScale(
      1000,
      [
        [1000, 2000],
        [9_000_000, 9_000_500],
      ],
      false,
    );
    expect(scale.gaps).toEqual([]);
    expect(scale.toScale(9_000_000)).toBe(8_999_000);
  });
});
