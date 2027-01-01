import { useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import {
  currentChanges,
  currentGraph,
  graphStyle,
  maxPrefixLength,
  offsetWidth,
  changeIdHorizontalOffset,
  scrollY,
  scrollAnchors,
  scrollToWorkingCopy,
  showChangedFiles,
  selectedNodes,
  selectionAnchorId,
  isDragging,
  justFinishedDrag,
  postMessage,
} from "../signals";
import { ChangeNodeRow } from "./change-node";
import { NodeCircles } from "./node-circle";
import { ConnectionLines } from "./connection-lines";
import { useKeyboardShortcuts } from "../hooks/use-keyboard-shortcuts";
import { getUniqueId } from "../../../graph-protocol";
import { restoreScrollAnchor, scrollWorkingCopyToTop } from "../scroll-anchor";

export function Graph() {
  const firstChangeIdRef = useRef<HTMLDivElement>(null);

  useKeyboardShortcuts();

  const handleBackgroundClick = (e: MouseEvent) => {
    if (isDragging.value || justFinishedDrag.value) {
      return;
    }
    if ((e.target as Element).closest?.("[data-change-id]")) {
      return;
    }
    selectionAnchorId.value = null;
    if (selectedNodes.value.size === 0) {
      return;
    }
    selectedNodes.value = new Set();
    postMessage({ command: "selectChange", selectedNodes: [] });
  };

  useSignalEffect(() => {
    const changes = currentChanges.value;
    const shouldScrollToWorkingCopy = scrollToWorkingCopy.value;
    document.fonts.ready.then(() => {
      // A newer graph update may have queued its own callback while we were
      // waiting for fonts; a superseded callback must do nothing so the most
      // recent measurements and scroll position win.
      if (changes !== currentChanges.value) {
        return;
      }
      if (firstChangeIdRef.current) {
        changeIdHorizontalOffset.value = firstChangeIdRef.current.offsetWidth;
      }
      if (shouldScrollToWorkingCopy && scrollWorkingCopyToTop()) {
        return;
      }
      if (!restoreScrollAnchor(scrollAnchors.value)) {
        window.scrollTo(0, scrollY.value);
      }
    });
  });

  const changes = currentChanges.value;
  const graph = currentGraph.value;
  const style = graphStyle.value;
  const showingFiles = showChangedFiles.value;
  const compact = style === "compact";

  return (
    <div
      id="graph"
      data-mode={compact ? "compact" : "full"}
      onClick={handleBackgroundClick}
      style={{
        "--change-id-ch-width": `${maxPrefixLength.value}ch`,
        "--change-id-offset-width": `${offsetWidth.value}ch`,
      }}
    >
      <svg id="connections">
        <defs id="svg-defs"></defs>
        <ConnectionLines />
        <NodeCircles />
      </svg>
      <div id="nodes">
        {changes.map((change, index) => {
          const nodeData = graph?.nodes[index];
          return (
            <ChangeNodeRow
              key={getUniqueId(change)}
              change={change}
              index={index}
              nodeData={nodeData ?? null}
              changeIdRef={index === 0 ? firstChangeIdRef : undefined}
              compact={compact}
              showingFiles={showingFiles}
            />
          );
        })}
      </div>
    </div>
  );
}
