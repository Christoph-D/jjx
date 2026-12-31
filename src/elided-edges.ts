// Similar to lib/src/default_index/revset_graph_iterator.rs
// in https://github.com/jj-vcs/jj.git

import type { LogEntry, ParentRef } from "./types";
import { ELIDED_EXPANSION_LIMIT } from "./constants";

type GraphEdgeType = "direct" | "indirect" | "missing";

export interface ClassifiedEdge {
  targetId: string;
  edgeType: GraphEdgeType;
}

interface SyntheticNode {
  id: string;
  targetId: string;
  edgeType: GraphEdgeType;
  hiddenIds?: string[];
}

export interface SyntheticNodeInfo {
  hiddenIds: string[];
}

function getUniqueEntryId(entry: LogEntry): string {
  return entry.change_offset ? `${entry.change_id}/${entry.change_offset}` : entry.change_id;
}

function getParentUniqueId(parent: ParentRef): string {
  return parent.change_offset ? `${parent.change_id}/${parent.change_offset}` : parent.change_id;
}

interface AncestryInfo {
  visibleIds: Set<string>;
  parentMap: Map<string, string[]>;
  ancestorOfVisible: Set<string>;
  reachableVisibleFrom: Map<string, string>;
}

function buildAncestryInfo(
  entries: LogEntry[],
  elideImmutableCommits: boolean,
  immutableParentDepth: number,
  revealedIds?: ReadonlySet<string>,
): AncestryInfo {
  const visibleIds = new Set<string>();
  const parentMap = new Map<string, string[]>();
  const allEntryIds = new Set<string>();
  const mutableIds = new Set<string>();

  for (const entry of entries) {
    const id = getUniqueEntryId(entry);
    allEntryIds.add(id);

    const parentIds = entry.parents.map(getParentUniqueId);
    parentMap.set(id, parentIds);

    if (!entry.immutable) {
      mutableIds.add(id);
    }

    const isVisible =
      entry.current_working_copy ||
      entry.working_copies.length > 0 ||
      (elideImmutableCommits ? !entry.immutable : true) ||
      entry.local_bookmarks.length > 0 ||
      entry.remote_bookmarks.length > 0 ||
      entry.local_tags.length > 0 ||
      entry.remote_tags.length > 0;

    if (isVisible) {
      visibleIds.add(id);
    }
  }

  if (revealedIds) {
    for (const id of revealedIds) {
      if (allEntryIds.has(id)) {
        visibleIds.add(id);
      }
    }
  }

  const levels = immutableParentDepth;
  let currentLevel = new Set(mutableIds);
  for (let i = 0; i < levels; i++) {
    const nextLevel = new Set<string>();
    for (const id of currentLevel) {
      const parents = parentMap.get(id);
      if (parents) {
        for (const pid of parents) {
          if (allEntryIds.has(pid)) {
            visibleIds.add(pid);
            nextLevel.add(pid);
          }
        }
      }
    }
    currentLevel = nextLevel;
  }

  const reverseMap = new Map<string, string[]>();
  for (const [id, parentIds] of parentMap) {
    for (const pid of parentIds) {
      let children = reverseMap.get(pid);
      if (!children) {
        children = [];
        reverseMap.set(pid, children);
      }
      children.push(id);
    }
  }

  const ancestorOfVisible = new Set<string>();
  const reachableVisibleFrom = new Map<string, string>();
  const queue: string[] = [];
  for (const vid of visibleIds) {
    reachableVisibleFrom.set(vid, vid);
    queue.push(vid);
  }

  let queueIdx = 0;
  while (queueIdx < queue.length) {
    const current = queue[queueIdx++];
    const children = reverseMap.get(current);
    if (!children) {
      continue;
    }
    for (const child of children) {
      if (reachableVisibleFrom.has(child)) {
        continue;
      }
      reachableVisibleFrom.set(child, reachableVisibleFrom.get(current)!);
      if (!visibleIds.has(child)) {
        ancestorOfVisible.add(child);
      }
      queue.push(child);
    }
  }

  return { visibleIds, parentMap, ancestorOfVisible, reachableVisibleFrom };
}

interface ClassifyEdgesOptions {
  elideImmutableCommits?: boolean;
  elidedVisibleImmutableParents?: number;
  revealedIds?: ReadonlySet<string>;
}

export function classifyEdges(
  entries: LogEntry[],
  options?: ClassifyEdgesOptions,
): {
  edges: Map<string, ClassifiedEdge[]>;
  visibleIds: Set<string>;
  parentMap: Map<string, string[]>;
  reachableVisibleFrom: Map<string, string>;
} {
  const elideImmutableCommits = options?.elideImmutableCommits ?? true;
  const immutableParentDepth = options?.elidedVisibleImmutableParents ?? 1;
  const edges = new Map<string, ClassifiedEdge[]>();
  const { visibleIds, parentMap, ancestorOfVisible, reachableVisibleFrom } = buildAncestryInfo(
    entries,
    elideImmutableCommits,
    immutableParentDepth,
    options?.revealedIds,
  );

  const externalEdgesCache = new Map<string, ClassifiedEdge[]>();

  for (const entry of entries) {
    const id = getUniqueEntryId(entry);
    const classifiedEdges: ClassifiedEdge[] = [];
    const knownAncestors = new Set<string>();
    let sawIndirectEdge = false;

    for (const parent of entry.parents) {
      const parentId = getParentUniqueId(parent);

      if (visibleIds.has(parentId)) {
        if (knownAncestors.has(parentId)) {
          const existingIndex = classifiedEdges.findIndex((edge) => edge.targetId === parentId);
          if (existingIndex !== -1) {
            classifiedEdges.splice(existingIndex, 1);
          }
        }
        classifiedEdges.push({ targetId: parentId, edgeType: "direct" });
        knownAncestors.add(parentId);
      } else if (ancestorOfVisible.has(parentId)) {
        const parentEdges = resolveExternalEdges(parentId, visibleIds, parentMap, externalEdgesCache);
        if (parentEdges.every((e) => e.edgeType === "missing")) {
          if (!knownAncestors.has(parentId)) {
            classifiedEdges.push({ targetId: parentId, edgeType: "missing" });
            knownAncestors.add(parentId);
          }
        } else {
          for (const edge of parentEdges) {
            if (!knownAncestors.has(edge.targetId)) {
              classifiedEdges.push(edge);
              knownAncestors.add(edge.targetId);
              if (edge.edgeType === "indirect") {
                sawIndirectEdge = true;
              }
            }
          }
        }
      } else {
        if (!knownAncestors.has(parentId)) {
          classifiedEdges.push({ targetId: parentId, edgeType: "missing" });
          knownAncestors.add(parentId);
        }
      }
    }

    if (entry.parents.length > 1) {
      removeTransitiveEdges(classifiedEdges, parentMap, visibleIds, sawIndirectEdge);
    }
    edges.set(id, sortMissingEdgesLast(classifiedEdges));
  }

  return { edges, visibleIds, parentMap, reachableVisibleFrom };
}

function sortMissingEdgesLast(edges: ClassifiedEdge[]): ClassifiedEdge[] {
  const nonMissing = edges.filter((edge) => edge.edgeType !== "missing");
  if (nonMissing.length === edges.length) {
    return edges;
  }
  return [...nonMissing, ...edges.filter((edge) => edge.edgeType === "missing")];
}

function resolveExternalEdges(
  startId: string,
  visibleIds: Set<string>,
  parentMap: Map<string, string[]>,
  cache: Map<string, ClassifiedEdge[]>,
): ClassifiedEdge[] {
  if (cache.has(startId)) {
    return cache.get(startId)!;
  }

  const stack: string[] = [startId];
  while (stack.length > 0) {
    const current = stack[stack.length - 1];

    if (cache.has(current)) {
      stack.pop();
      continue;
    }

    const parents = parentMap.get(current);
    if (!parents) {
      cache.set(current, [{ targetId: current, edgeType: "missing" }]);
      stack.pop();
      continue;
    }

    let allParentsResolved = true;
    for (const parent of parents) {
      if (visibleIds.has(parent) || cache.has(parent) || !parentMap.has(parent)) {
        continue;
      }
      if (!cache.has(parent)) {
        stack.push(parent);
        allParentsResolved = false;
      }
    }

    if (!allParentsResolved) {
      continue;
    }

    const edges: ClassifiedEdge[] = [];
    const knownTargets = new Set<string>();
    for (const parent of parents) {
      if (visibleIds.has(parent)) {
        if (!knownTargets.has(parent)) {
          edges.push({ targetId: parent, edgeType: "indirect" });
          knownTargets.add(parent);
        }
      } else if (cache.has(parent)) {
        const parentEdges = cache.get(parent)!;
        if (parentEdges.every((e) => e.edgeType === "missing")) {
          if (!knownTargets.has(parent)) {
            edges.push({ targetId: parent, edgeType: "missing" });
            knownTargets.add(parent);
          }
        } else {
          for (const edge of parentEdges) {
            if (!knownTargets.has(edge.targetId)) {
              edges.push({ ...edge });
              knownTargets.add(edge.targetId);
            }
          }
        }
      } else {
        if (!knownTargets.has(parent)) {
          edges.push({ targetId: parent, edgeType: "missing" });
          knownTargets.add(parent);
        }
      }
    }

    if (parents.length > 1) {
      removeTransitiveEdges(edges, parentMap, visibleIds);
    }

    cache.set(current, edges);
    stack.pop();
  }

  return cache.get(startId)!;
}

function removeTransitiveEdges(
  edges: ClassifiedEdge[],
  parentMap: Map<string, string[]>,
  visibleIds: Set<string>,
  hasIndirectEdge: boolean = edges.some((edge) => edge.edgeType === "indirect"),
): void {
  if (!hasIndirectEdge) {
    return;
  }

  const initialTargets = new Set<string>();
  for (const edge of edges) {
    if (edge.edgeType !== "missing") {
      initialTargets.add(edge.targetId);
    }
  }

  const resolvedAncestors = new Map<string, Set<string>>();
  for (const target of initialTargets) {
    if (!visibleIds.has(target)) {
      const ancestors = findVisibleAncestors(target, visibleIds, parentMap);
      resolvedAncestors.set(target, ancestors);
    }
  }

  const unwanted = new Set<string>();
  const work: string[] = [];

  for (const target of initialTargets) {
    if (visibleIds.has(target)) {
      const parents = parentMap.get(target);
      if (parents) {
        work.push(...parents);
      }
    } else {
      const ancestors = resolvedAncestors.get(target);
      if (ancestors) {
        for (const ancestor of ancestors) {
          const parents = parentMap.get(ancestor);
          if (parents) {
            work.push(...parents);
          }
        }
      }
    }
  }

  while (work.length > 0) {
    const pos = work.pop()!;
    if (unwanted.has(pos)) {
      continue;
    }
    unwanted.add(pos);
    if (initialTargets.has(pos)) {
      continue;
    }

    const parents = parentMap.get(pos);
    if (!parents) {
      continue;
    }

    work.push(...parents);
  }

  for (let i = edges.length - 1; i >= 0; i--) {
    const edge = edges[i];
    if (edge.edgeType === "missing") {
      continue;
    }

    const target = edge.targetId;
    if (unwanted.has(target)) {
      edges.splice(i, 1);
    } else if (!visibleIds.has(target)) {
      const ancestors = resolvedAncestors.get(target);
      if (ancestors && ancestors.size > 0 && [...ancestors].every((a) => unwanted.has(a))) {
        edges.splice(i, 1);
      }
    }
  }
}

function findVisibleAncestors(startId: string, visibleIds: Set<string>, parentMap: Map<string, string[]>): Set<string> {
  const result = new Set<string>();
  const visited = new Set<string>();
  const stack = [startId];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    const parents = parentMap.get(current);
    if (!parents) {
      continue;
    }

    for (const parent of parents) {
      if (visibleIds.has(parent)) {
        result.add(parent);
      } else {
        stack.push(parent);
      }
    }
  }

  return result;
}

function targetIdToParentRef(targetId: string): ParentRef {
  const slashIndex = targetId.indexOf("/");
  if (slashIndex !== -1) {
    return {
      change_id: targetId.substring(0, slashIndex),
      divergent: false,
      change_offset: targetId.substring(slashIndex + 1),
    };
  }
  return { change_id: targetId, divergent: false, change_offset: "" };
}

function syntheticNodeId(sourceId: string, targetId: string): string {
  return `~${sourceId}~${targetId}`;
}

function buildParentMap(entries: LogEntry[]): Map<string, string[]> {
  const parentMap = new Map<string, string[]>();
  for (const entry of entries) {
    parentMap.set(getUniqueEntryId(entry), entry.parents.map(getParentUniqueId));
  }
  return parentMap;
}

function collectHiddenAncestry(
  startId: string,
  visibleIds: ReadonlySet<string>,
  parentMap: ReadonlyMap<string, string[]>,
): string[] {
  if (visibleIds.has(startId) || !parentMap.has(startId)) {
    return [];
  }
  const result = new Set<string>();
  const stack = [startId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id) || visibleIds.has(id) || !parentMap.has(id)) {
      continue;
    }
    result.add(id);
    for (const parent of parentMap.get(id) ?? []) {
      if (!visibleIds.has(parent)) {
        stack.push(parent);
      }
    }
  }
  return [...result];
}

function collectHiddenBetween(
  sourceId: string,
  targetId: string,
  visibleIds: ReadonlySet<string>,
  parentMap: ReadonlyMap<string, string[]>,
): string[] {
  const reachMemo = new Map<string, boolean>();
  const visiting = new Set<string>();
  const reachesTarget = (id: string): boolean => {
    if (id === targetId) {
      return true;
    }
    if (visibleIds.has(id)) {
      return false;
    }
    const memo = reachMemo.get(id);
    if (memo !== undefined) {
      return memo;
    }
    const parents = parentMap.get(id);
    if (!parents) {
      reachMemo.set(id, false);
      return false;
    }
    if (visiting.has(id)) {
      return false;
    }
    visiting.add(id);
    let reaches = false;
    for (const parent of parents) {
      if (parent === targetId || (!visibleIds.has(parent) && reachesTarget(parent))) {
        reaches = true;
        break;
      }
    }
    visiting.delete(id);
    reachMemo.set(id, reaches);
    return reaches;
  };

  const result = new Set<string>();
  const visit = (id: string) => {
    if (result.has(id) || visibleIds.has(id) || !reachesTarget(id)) {
      return;
    }
    result.add(id);
    for (const parent of parentMap.get(id) ?? []) {
      if (parent !== targetId && !visibleIds.has(parent)) {
        visit(parent);
      }
    }
  };

  for (const parent of parentMap.get(sourceId) ?? []) {
    if (!visibleIds.has(parent)) {
      visit(parent);
    }
  }
  return [...result];
}

export function collectExpansionIds(
  hiddenIds: readonly string[],
  parentMap: ReadonlyMap<string, readonly string[]>,
  limit: number,
): string[] {
  if (hiddenIds.length <= limit) {
    return hiddenIds.slice();
  }
  const hiddenSet = new Set(hiddenIds);
  const hasHiddenChild = new Set<string>();
  for (const id of hiddenIds) {
    for (const parent of parentMap.get(id) ?? []) {
      if (hiddenSet.has(parent)) {
        hasHiddenChild.add(parent);
      }
    }
  }
  const queue = hiddenIds.filter((id) => !hasHiddenChild.has(id));
  const collected: string[] = [];
  const visited = new Set<string>();
  let index = 0;
  while (index < queue.length && collected.length < limit) {
    const id = queue[index++];
    if (visited.has(id) || !hiddenSet.has(id)) {
      continue;
    }
    visited.add(id);
    collected.push(id);
    for (const parent of parentMap.get(id) ?? []) {
      if (hiddenSet.has(parent) && !visited.has(parent)) {
        queue.push(parent);
      }
    }
  }
  for (const id of hiddenIds) {
    if (collected.length >= limit) {
      break;
    }
    if (!visited.has(id)) {
      visited.add(id);
      collected.push(id);
    }
  }
  return collected;
}

export function insertSyntheticNodes(
  entries: LogEntry[],
  edges: Map<string, ClassifiedEdge[]>,
  visibleIds: Set<string>,
  reachableVisibleFrom: Map<string, string>,
  syntheticInfo?: Map<string, SyntheticNodeInfo>,
): LogEntry[] {
  syntheticInfo?.clear();
  const parentMap = buildParentMap(entries);
  const syntheticNodes = new Map<string, SyntheticNode>();
  const collapsedMissingTargets = new Map<string, string>();
  for (const [id, classifiedEdges] of edges.entries()) {
    if (!visibleIds.has(id)) {
      continue;
    }
    const missingEdges = classifiedEdges.filter(
      (edge) => edge.edgeType === "missing" && !visibleIds.has(edge.targetId),
    );
    if (missingEdges.length > 0) {
      const collapsedTargetId = missingEdges[missingEdges.length - 1].targetId;
      collapsedMissingTargets.set(id, collapsedTargetId);
      const existing = syntheticNodes.get(collapsedTargetId);
      const hiddenIds = new Set(existing?.hiddenIds ?? []);
      for (const edge of missingEdges) {
        for (const hiddenId of collectHiddenAncestry(edge.targetId, visibleIds, parentMap)) {
          hiddenIds.add(hiddenId);
        }
        const hiddenBetween = collectHiddenBetween(id, edge.targetId, visibleIds, parentMap).filter((hiddenId) =>
          parentMap.has(hiddenId),
        );
        for (const hiddenId of hiddenBetween) {
          hiddenIds.add(hiddenId);
        }
      }
      if (existing) {
        existing.hiddenIds = [...hiddenIds];
      } else {
        const reachableVisible = reachableVisibleFrom.get(collapsedTargetId) ?? null;
        const synthId = reachableVisible ? syntheticNodeId(id, collapsedTargetId) : `~${collapsedTargetId}`;
        syntheticNodes.set(collapsedTargetId, {
          id: synthId,
          targetId: reachableVisible || collapsedTargetId,
          edgeType: reachableVisible ? "indirect" : "missing",
          hiddenIds: [...hiddenIds],
        });
      }
    }
    for (const edge of classifiedEdges) {
      if (edge.edgeType === "missing" || visibleIds.has(edge.targetId)) {
        continue;
      }
      const hiddenBetween = collectHiddenBetween(id, edge.targetId, visibleIds, parentMap).filter((hiddenId) =>
        parentMap.has(hiddenId),
      );
      const existing = syntheticNodes.get(edge.targetId);
      if (existing) {
        const hiddenIds = new Set(existing.hiddenIds);
        const previousSize = hiddenIds.size;
        for (const hiddenId of hiddenBetween) {
          hiddenIds.add(hiddenId);
        }
        if (hiddenIds.size !== previousSize) {
          existing.hiddenIds = [...hiddenIds];
        }
        continue;
      }
      const reachableVisible = reachableVisibleFrom.get(edge.targetId) ?? null;
      const synthId = reachableVisible ? syntheticNodeId(id, edge.targetId) : `~${edge.targetId}`;
      const hiddenIds = new Set(collectHiddenAncestry(edge.targetId, visibleIds, parentMap));
      for (const hiddenId of hiddenBetween) {
        hiddenIds.add(hiddenId);
      }
      syntheticNodes.set(edge.targetId, {
        id: synthId,
        targetId: reachableVisible || edge.targetId,
        edgeType: reachableVisible ? "indirect" : "missing",
        hiddenIds: [...hiddenIds],
      });
    }
  }

  const visibleEntries = entries.filter((e) => visibleIds.has(getUniqueEntryId(e)));

  let hasIndirectEdges = false;

  const updatedEntries = visibleEntries.map((entry) => {
    const entryId = getUniqueEntryId(entry);
    const classifiedEdges = edges.get(entryId);
    if (!classifiedEdges) {
      return entry;
    }
    const collapsedMissingTarget = collapsedMissingTargets.get(entryId);
    const newParents: ParentRef[] = [];
    for (const edge of classifiedEdges) {
      if (edge.edgeType === "indirect") {
        hasIndirectEdges = true;
        newParents.push({ change_id: syntheticNodeId(entryId, edge.targetId), divergent: false, change_offset: "" });
        continue;
      }
      if (edge.edgeType === "missing" && !visibleIds.has(edge.targetId)) {
        if (edge.targetId !== collapsedMissingTarget) {
          continue;
        }
        const synthNode = syntheticNodes.get(edge.targetId);
        if (synthNode) {
          newParents.push({ change_id: synthNode.id, divergent: false, change_offset: "" });
          continue;
        }
      }
      newParents.push(targetIdToParentRef(edge.targetId));
    }
    return { ...entry, parents: newParents };
  });

  if (syntheticNodes.size === 0 && !hasIndirectEdges) {
    return updatedEntries;
  }

  const entryIds = new Set(updatedEntries.map(getUniqueEntryId));
  const result = [...updatedEntries];
  const insertedAtRow = new Map<string, number>();

  for (let i = updatedEntries.length - 1; i >= 0; i--) {
    const entry = updatedEntries[i];
    const entryId = getUniqueEntryId(entry);
    const classifiedEdges = edges.get(entryId) || [];

    const syntheticNodesForEntry: SyntheticNode[] = [];
    for (const edge of classifiedEdges) {
      if (edge.edgeType === "indirect") {
        syntheticNodesForEntry.push({
          id: syntheticNodeId(entryId, edge.targetId),
          targetId: edge.targetId,
          edgeType: "indirect",
          hiddenIds: collectHiddenBetween(entryId, edge.targetId, visibleIds, parentMap),
        });
      } else if (!visibleIds.has(edge.targetId)) {
        if (edge.edgeType === "missing" && edge.targetId !== collapsedMissingTargets.get(entryId)) {
          continue;
        }
        const synthNode = syntheticNodes.get(edge.targetId);
        if (synthNode) {
          syntheticNodesForEntry.push(synthNode);
        }
      }
    }

    if (syntheticNodesForEntry.length > 0) {
      const insertIndex = i + 1;

      for (const synthNode of syntheticNodesForEntry) {
        if (!entryIds.has(synthNode.id) && !insertedAtRow.has(synthNode.id)) {
          const syntheticEntry = createSyntheticEntry(synthNode);
          result.splice(insertIndex, 0, syntheticEntry);
          insertedAtRow.set(synthNode.id, insertIndex);
          entryIds.add(synthNode.id);
          syntheticInfo?.set(synthNode.id, {
            hiddenIds: collectExpansionIds(synthNode.hiddenIds ?? [], parentMap, ELIDED_EXPANSION_LIMIT),
          });
        }
      }
    }
  }

  return result;
}

function createSyntheticEntry(node: SyntheticNode): LogEntry {
  const parents: ParentRef[] = node.edgeType === "indirect" ? [targetIdToParentRef(node.targetId)] : [];

  return {
    change_id: node.id,
    change_id_shortest: "",
    commit_id: "",
    commit_id_short: "",
    immutable: true,
    mine: false,
    empty: true,
    current_working_copy: false,
    root: false,
    conflict: false,
    divergent: false,
    hidden: false,
    change_offset: "",
    description: "",
    author: { name: "", email: "", timestamp: "" },
    committer: { name: "", email: "", timestamp: "" },
    parents,
    local_bookmarks: [],
    remote_bookmarks: [],
    local_tags: [],
    remote_tags: [],
    working_copies: [],
  };
}

export { getUniqueEntryId, getParentUniqueId };
