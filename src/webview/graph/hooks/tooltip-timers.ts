import {
  tooltipTimeout,
  tooltipHideTimeout,
  diffStatsPrefetchTimeout,
  tooltip,
  postMessage,
  diffStatsCache,
  clearAllTooltipTimers,
} from "../signals";
import type { RegularChangeNode } from "../../../graph-protocol";

const TOOLTIP_DELAY_MS = 600;
const TOOLTIP_HIDE_DELAY_MS = 100;
const DIFF_STATS_PREFETCH_DELAY_MS = 100;

export function createTooltipTimers() {
  const startHoverTimers = (change: RegularChangeNode, pageX: number, pageY: number) => {
    if (!diffStatsCache.value.has(change.id.changeId)) {
      if (diffStatsPrefetchTimeout.value) {
        clearTimeout(diffStatsPrefetchTimeout.value);
      }
      diffStatsPrefetchTimeout.value = setTimeout(() => {
        diffStatsPrefetchTimeout.value = null;
        postMessage({ command: "fetchDiffStats", changeId: change.id.changeId });
      }, DIFF_STATS_PREFETCH_DELAY_MS);
    }
    const activeTooltip = tooltip.value;
    if (activeTooltip && activeTooltip.change.id.changeId === change.id.changeId) {
      return;
    }
    if (tooltipTimeout.value) {
      clearTimeout(tooltipTimeout.value);
      tooltipTimeout.value = null;
    }
    if (activeTooltip) {
      tooltip.value = { change, pageX, pageY };
      return;
    }
    tooltipTimeout.value = setTimeout(() => {
      tooltipTimeout.value = null;
      tooltip.value = { change, pageX, pageY };
    }, TOOLTIP_DELAY_MS);
  };

  const clearHoverTimers = () => {
    if (diffStatsPrefetchTimeout.value) {
      clearTimeout(diffStatsPrefetchTimeout.value);
      diffStatsPrefetchTimeout.value = null;
    }
    if (tooltipTimeout.value) {
      clearTimeout(tooltipTimeout.value);
      tooltipTimeout.value = null;
    }
  };

  const clearHideTimer = () => {
    if (tooltipHideTimeout.value) {
      clearTimeout(tooltipHideTimeout.value);
      tooltipHideTimeout.value = null;
    }
  };

  const scheduleHideTooltip = () => {
    clearHideTimer();
    tooltipHideTimeout.value = setTimeout(() => {
      tooltipHideTimeout.value = null;
      tooltip.value = null;
    }, TOOLTIP_HIDE_DELAY_MS);
  };

  return {
    startHoverTimers,
    clearHoverTimers,
    clearHideTimer,
    clearAllTimers: clearAllTooltipTimers,
    scheduleHideTooltip,
  };
}
