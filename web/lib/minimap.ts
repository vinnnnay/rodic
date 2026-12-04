export type ChainageWindow = {
  start_m: number;
  end_m: number;
};

export type ChainageBounds = {
  start_m: number;
  end_m: number;
};

export const MIN_WINDOW_M = 500;

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

/**
 * Clamp a chainage window to the package bounds and enforce the minimum
 * visible length. The window is expanded around its centre when it is too
 * small, then shifted back inside the bounds if necessary.
 */
export function normalizeWindow(
  start: number,
  end: number,
  bounds: ChainageBounds,
  minWindow = MIN_WINDOW_M,
): ChainageWindow {
  const packageLength = bounds.end_m - bounds.start_m;
  if (packageLength <= 0) {
    return { start_m: bounds.start_m, end_m: bounds.end_m };
  }
  const minimum = Math.min(minWindow, packageLength);
  let low = clamp(Math.min(start, end), bounds.start_m, bounds.end_m);
  let high = clamp(Math.max(start, end), bounds.start_m, bounds.end_m);

  if (high - low < minimum) {
    const centre = (low + high) / 2;
    low = centre - minimum / 2;
    high = centre + minimum / 2;
    if (low < bounds.start_m) {
      low = bounds.start_m;
      high = low + minimum;
    }
    if (high > bounds.end_m) {
      high = bounds.end_m;
      low = high - minimum;
    }
  }

  return {
    start_m: Math.round(clamp(low, bounds.start_m, bounds.end_m)),
    end_m: Math.round(clamp(high, bounds.start_m, bounds.end_m)),
  };
}

/** Convert two pixel positions on the mini-map track into a chainage window. */
export function windowFromPixels(
  fromPx: number,
  toPx: number,
  trackWidth: number,
  bounds: ChainageBounds,
  minWindow = MIN_WINDOW_M,
): ChainageWindow {
  const width = Math.max(1, trackWidth);
  const span = bounds.end_m - bounds.start_m;
  const toMetres = (pixel: number) => bounds.start_m + (clamp(pixel, 0, width) / width) * span;
  return normalizeWindow(toMetres(fromPx), toMetres(toPx), bounds, minWindow);
}

/** Pan a window by a pixel delta, keeping its length and clamping to bounds. */
export function panWindow(
  window: ChainageWindow,
  deltaPx: number,
  trackWidth: number,
  bounds: ChainageBounds,
  minWindow = MIN_WINDOW_M,
): ChainageWindow {
  const width = Math.max(1, trackWidth);
  const span = bounds.end_m - bounds.start_m;
  const length = window.end_m - window.start_m;
  const deltaM = (deltaPx / width) * span;
  let start = window.start_m + deltaM;
  let end = window.end_m + deltaM;

  if (start < bounds.start_m) {
    start = bounds.start_m;
    end = start + length;
  }
  if (end > bounds.end_m) {
    end = bounds.end_m;
    start = end - length;
  }
  return normalizeWindow(start, end, bounds, minWindow);
}

/** Move one edge of the window to a pixel position and enforce the minimum. */
export function resizeWindow(
  window: ChainageWindow,
  edge: "start" | "end",
  pixel: number,
  trackWidth: number,
  bounds: ChainageBounds,
  minWindow = MIN_WINDOW_M,
): ChainageWindow {
  const width = Math.max(1, trackWidth);
  const span = bounds.end_m - bounds.start_m;
  const metres = bounds.start_m + (clamp(pixel, 0, width) / width) * span;

  if (edge === "start") {
    return normalizeWindow(Math.min(metres, window.end_m - minWindow), window.end_m, bounds, minWindow);
  }
  return normalizeWindow(window.start_m, Math.max(metres, window.start_m + minWindow), bounds, minWindow);
}

/** Format metres using the road convention, for example 10600 -> "10+600". */
export function formatChainage(metres: number): string {
  const value = Math.max(0, Math.round(metres));
  return `${Math.floor(value / 1000)}+${String(value % 1000).padStart(3, "0")}`;
}

/** Accept both "10+600" and plain metres when the user types a chainage. */
export function parseChainageInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const kilometre = /^(\d+)\+(\d{1,3})$/.exec(trimmed);
  if (kilometre) {
    return Number(kilometre[1]) * 1000 + Number(kilometre[2].padEnd(3, "0"));
  }

  const plain = Number(trimmed.replace(/[,\s]/g, ""));
  if (!Number.isFinite(plain) || plain < 0) return null;
  return Math.round(plain);
}
