import { useLayoutEffect, useRef } from "preact/hooks";
import { tooltip, diffStatsCache, postMessage } from "../signals";
import { createTooltipTimers } from "../hooks/tooltip-timers";
import { escapeInvisibleChars } from "../utils";
import { BookmarkPill, RemoteBookmarkPill, RemoteTagPill, TagPill } from "./pill";
import styles from "./tooltip.module.css";
import type { RegularChangeNode } from "../../../graph-protocol";

// Remote refs of the git remote duplicate local refs, so hide those.
function TooltipPills({ change }: { change: RegularChangeNode }) {
  const localBookmarkNames = new Set(change.localBookmarks.map((b) => b.name));
  const localTagNames = new Set(change.localTags.map((t) => t.name));
  const filteredRemoteBookmarks = change.remoteBookmarks.filter(
    (b) => !(b.remote === "git" && localBookmarkNames.has(b.name)),
  );
  const filteredRemoteTags = change.remoteTags.filter((t) => !(t.remote === "git" && localTagNames.has(t.name)));
  if (
    change.localBookmarks.length === 0 &&
    filteredRemoteBookmarks.length === 0 &&
    change.localTags.length === 0 &&
    filteredRemoteTags.length === 0
  ) {
    return null;
  }
  return (
    <div class={styles.tooltipPills}>
      {change.localBookmarks.map((b) => (
        <BookmarkPill key={b.name} conflict={b.conflict} synced={b.synced}>
          {escapeInvisibleChars(b.name)}
        </BookmarkPill>
      ))}
      {filteredRemoteBookmarks.map((b) => (
        <RemoteBookmarkPill key={b.name + "@" + b.remote}>
          {escapeInvisibleChars(b.name)}@{b.remote}
        </RemoteBookmarkPill>
      ))}
      {change.localTags.map((t) => (
        <TagPill key={t.name} conflict={t.conflict} synced={t.synced}>
          {escapeInvisibleChars(t.name)}
        </TagPill>
      ))}
      {filteredRemoteTags.map((t) => (
        <RemoteTagPill key={t.name + "@" + t.remote}>
          {escapeInvisibleChars(t.name)}@{t.remote}
        </RemoteTagPill>
      ))}
    </div>
  );
}

export function Tooltip() {
  const ref = useRef<HTMLDivElement>(null);
  const state = tooltip.value;
  const { startHoverTimers, clearHideTimer, scheduleHideTooltip } = createTooltipTimers();

  const handleMouseEnter = () => {
    clearHideTimer();
    if (state) {
      startHoverTimers(state.change, state.pageX, state.pageY);
    }
  };

  const handleMouseLeave = () => {
    scheduleHideTooltip();
  };

  useLayoutEffect(() => {
    if (!state || !ref.current) {
      return;
    }

    const el = ref.current;
    el.style.maxWidth = "";
    el.style.left = "-9999px";
    el.style.top = "-9999px";

    const scrollY = window.scrollY || window.pageYOffset;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const maxAllowedWidth = Math.floor(viewportWidth * 0.35);
    el.style.maxWidth = maxAllowedWidth + "px";

    const tooltipRect = el.getBoundingClientRect();
    const offset = 15;

    const rowEl = document.querySelector(`#nodes > [data-change-id="${state.change.id.changeId}"]`);
    const left = viewportWidth - tooltipRect.width - 10;

    const minTop = scrollY + 10;
    const maxBottom = viewportHeight + scrollY - 10;
    let top = state.pageY + offset;

    if (top + tooltipRect.height > maxBottom) {
      top = state.pageY - tooltipRect.height - offset;
    }

    if (top < minTop) {
      top = minTop;
    }

    if (top + tooltipRect.height > maxBottom) {
      top = Math.max(minTop, maxBottom - tooltipRect.height);
    }

    if (rowEl) {
      const rowRect = rowEl.getBoundingClientRect();
      const rowTop = rowRect.top + scrollY;
      const rowBottom = rowRect.bottom + scrollY;
      const minRowOverlap = 4;
      if (top + tooltipRect.height < rowTop + minRowOverlap) {
        top = rowTop + minRowOverlap - tooltipRect.height;
      } else if (top > rowBottom - minRowOverlap) {
        top = rowBottom - minRowOverlap;
      }
      top = Math.max(minTop, Math.min(top, Math.max(minTop, maxBottom - tooltipRect.height)));
    }

    el.style.left = left + "px";
    el.style.top = top + "px";
  }, [state]);

  if (!state) {
    return null;
  }

  const { change } = state;
  const stats = diffStatsCache.value.get(change.id.changeId);

  return (
    <div id="tooltip" class={styles.tooltip} ref={ref} onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave}>
      <div class={styles.tooltipHeader}>
        <button
          class={styles.tooltipDetailButton}
          type="button"
          title="Show Details of This Change"
          aria-label="Show Details of This Change"
          onClick={() => postMessage({ command: "showChangeDetails", changeId: change.id.changeId })}
        >
          <i class="codicon codicon-info" aria-hidden="true"></i>
        </button>
        <div class={styles.tooltipAuthorInfo}>
          {change.authorName && <div class={styles.tooltipAuthor}>{change.authorName}</div>}
          {change.authorEmail && <div class={styles.tooltipEmail}>{change.authorEmail}</div>}
        </div>
      </div>
      {change.authorTimestamp && <div class={styles.tooltipTimestamp}>{change.authorTimestamp}</div>}
      <TooltipPills change={change} />
      {stats ? (
        <div class={styles.tooltipSummary}>
          {stats.filesChanged} file{stats.filesChanged !== 1 ? "s" : ""} changed,{" "}
          <span class={styles.tooltipAdded}>+{stats.linesAdded}</span>{" "}
          <span class={styles.tooltipRemoved}>-{stats.linesRemoved}</span>
        </div>
      ) : (
        <div class={styles.tooltipSummary}>Loading...</div>
      )}
      {change.fullDescription && <div class={styles.tooltipDescription}>{change.fullDescription}</div>}
    </div>
  );
}
