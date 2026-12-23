"use client";
import * as d3 from "d3";
import type { MindMap } from "@/lib/types";
import {
  calculateNodeDimensions,
  measureRelationshipWidth,
  waitForFonts,
} from "./mindMapTextMeasure";

export const CATEGORY_COLORS = [
  { bg: "#FEE2E2", border: "#F87171" },
  { bg: "#FFEDD5", border: "#F59E0B" },
  { bg: "#FEF9C3", border: "#EAB308" },
  { bg: "#EFFBCC", border: "#A0E509" },
  { bg: "#DCFCE7", border: "#4ADE80" },
  { bg: "#DDF8F0", border: "#2DD4BF" },
];

export function getCategoryColor(branchIndex: number) {
  return CATEGORY_COLORS[Math.abs(branchIndex) % CATEGORY_COLORS.length];
}

export function getIconForLabel(label: string): string {
  const lower = (label || "").toLowerCase().trim();
  const iconMap: Array<[string, string]> = [
    ["multimedia", "monitor"],
    ["still image", "image"],
    ["bitmap", "image"],
    ["vector", "pen"],
    ["scanning", "search"],
    ["animation", "play"],
    ["video", "video"],
    ["display", "monitor"],
    ["authoring", "settings"],
    ["software tool", "wrench"],
    ["tool", "wrench"],
    ["internet", "globe"],
    ["web", "globe"],
    ["advanced system", "cpu"],
    ["project", "clipboard"],
    ["application", "lightbulb"],
    ["database", "database"],
    ["programming", "code"],
    ["algorithm", "code"],
    ["operating system", "server"],
    ["rtos", "cpu"],
    ["real-time", "clock"],
    ["handheld", "smartphone"],
    ["palm", "smartphone"],
    ["symbian", "smartphone"],
    ["android", "smartphone"],
    ["linux", "server"],
    ["windows", "monitor"],
    ["macintosh", "monitor"],
    ["network", "network"],
    ["security", "shield"],
    ["safety", "shield"],
    ["fault", "shield"],
    ["scheduling", "clock"],
    ["deadlock", "layers"],
    ["process", "git-branch"],
    ["memory", "hard-drive"],
    ["storage", "hard-drive"],
    ["component", "layers"],
    ["characteristic", "list"],
    ["functionalit", "settings"],
    ["purpose", "lightbulb"],
    ["advantage", "sparkles"],
    ["comparison", "layers"],
    ["overview", "book-open"],
    ["introduction", "book-open"],
    ["definition", "book-open"],
    ["what is", "book-open"],
    ["making", "wrench"],
    ["production", "video"],
    ["desktop", "monitor"],
    ["television", "monitor"],
    ["hdtv", "monitor"],
    ["knowledge", "brain"],
    ["ai", "brain"],
    ["intelligence", "brain"],
    ["machine learning", "brain"],
    ["cloud", "cloud"],
    ["mobile", "smartphone"],
    ["math", "calculator"],
    ["science", "flask"],
  ];

  for (const [key, icon] of iconMap) {
    if (lower.includes(key)) return icon;
  }
  return "book-open";
}

export interface RenderedNode {
  id: string;
  label: string;
  type: "root" | "topic" | "subtopic";
  depth: number;
  x: number;
  y: number;
  width: number;
  height: number;
  lines: string[];
  relationship?: string;
  branchIndex: number;
  iconName?: string;
  originalNode?: {
    id: string;
    parentId: string | null;
    label: string;
    type: string;
    unit_number: number | null;
    topic_title: string | null;
    position: { x: number; y: number };
    collapsed: boolean;
  };
}

export interface RenderedLink {
  source: string;
  target: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  relationship?: string;
}

export interface LayoutData {
  nodes: RenderedNode[];
  links: RenderedLink[];
  bounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  };
  stats: {
    nodeCount: number;
    linkCount: number;
    maxDepth: number;
    rootChildrenCount: number;
  };
}

export interface NormalizedNode {
  id: string;
  label: string;
  type: "root" | "topic" | "subtopic";
  relationship?: string;
  branchIndex: number;
  children: NormalizedNode[];
  originalNode?: {
    id: string;
    parentId: string | null;
    label: string;
    type: string;
    unit_number: number | null;
    topic_title: string | null;
    position: { x: number; y: number };
    collapsed: boolean;
  };
}

type LayoutNodeData = NormalizedNode & {
  width?: number;
  height?: number;
  lines?: string[];
  x?: number;
  y?: number;
  iconName?: string;
};

type LayoutHierarchyNode = d3.HierarchyNode<LayoutNodeData> & {
  x?: number;
  y?: number;
  subtreeHeight?: number;
};

function inferRelationship(
  parentLabel: string,
  childLabel: string,
  depth: number,
  siblingIndex: number
): string {
  const combined = `${parentLabel} ${childLabel}`.toLowerCase();

  if (/\b(require|prerequisite|need|install|hardware|software)\b/.test(combined)) {
    return "requires";
  }
  if (/\b(application|education|business|banking|industry|use case)\b/.test(combined)) {
    return "applies to";
  }
  if (/\b(stage|phase|step|planning|design|production|process|workflow)\b/.test(combined)) {
    return "follows";
  }
  if (/\b(type|category|format|standard|classification|kind|method)\b/.test(combined)) {
    return "categorized as";
  }
  if (/\b(feature|characteristic|advantage|property|capability)\b/.test(combined)) {
    return "features";
  }
  if (/\b(tool|protocol|tcp|html|algorithm|technique|system)\b/.test(combined)) {
    return "uses";
  }
  if (/\b(support|enable|internet|web|desktop|integration)\b/.test(combined)) {
    return "supports";
  }
  if (/\b(component|element|part|comprise|consist)\b/.test(combined)) {
    return "comprises";
  }

  if (depth === 1) {
    const rootRels = ["includes", "requires", "supports", "utilizes", "comprises"];
    return rootRels[siblingIndex % rootRels.length];
  }
  if (depth === 2) {
    const midRels = ["comprises", "includes", "uses", "features", "applies to"];
    return midRels[siblingIndex % midRels.length];
  }
  return "includes";
}

export function normalizeMindMapData(mindMap: MindMap): NormalizedNode {
  const nodes = mindMap.nodes || [];
  if (nodes.length === 0) {
    throw new Error("Mind map has no nodes");
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const childrenMap = new Map<string, string[]>();
  const rootCandidates: string[] = [];

  for (const node of nodes) {
    if (!node.parentId || !nodeMap.has(node.parentId) || node.parentId === node.id) {
      rootCandidates.push(node.id);
    } else {
      const list = childrenMap.get(node.parentId) || [];
      list.push(node.id);
      childrenMap.set(node.parentId, list);
    }
  }

  const primaryRootId = rootCandidates[0] ?? nodes[0].id;

  // Ensure single-root tree: attach any extra root candidates to primaryRootId
  for (let i = 1; i < rootCandidates.length; i++) {
    const extraId = rootCandidates[i];
    if (extraId !== primaryRootId) {
      const list = childrenMap.get(primaryRootId) || [];
      list.push(extraId);
      childrenMap.set(primaryRootId, list);
    }
  }

  const visited = new Set<string>();

  function buildTree(
    nodeId: string,
    depth: number,
    branchIndex: number,
    parentLabel: string,
    siblingIndex: number
  ): NormalizedNode | null {
    if (visited.has(nodeId)) return null;
    visited.add(nodeId);

    const node = nodeMap.get(nodeId);
    if (!node) return null;

    const type: "root" | "topic" | "subtopic" =
      depth === 0 ? "root" : depth === 1 ? "topic" : "subtopic";

    const relationship =
      depth === 0 ? undefined : inferRelationship(parentLabel, node.label, depth, siblingIndex);

    const rawChildren = childrenMap.get(nodeId) || [];
    const childNodes: NormalizedNode[] = [];
    rawChildren.forEach((childId, idx) => {
      const childBranch = depth === 0 ? idx : branchIndex;
      const built = buildTree(childId, depth + 1, childBranch, node.label, idx);
      if (built) childNodes.push(built);
    });

    return {
      id: node.id,
      label: node.label,
      type,
      relationship,
      branchIndex: depth === 0 ? 0 : branchIndex,
      children: childNodes,
      originalNode: {
        id: node.id,
        parentId: node.parentId,
        label: node.label,
        type: node.type,
        unit_number: node.unit_number,
        topic_title: node.topic_title,
        position: node.position,
        collapsed: node.collapsed,
      },
    };
  }

  const root = buildTree(primaryRootId, 0, 0, "", 0);
  if (!root) {
    throw new Error("Failed to build mind map root");
  }
  return root;
}

export function buildD3Hierarchy(root: NormalizedNode): LayoutHierarchyNode {
  const hierarchy = d3.hierarchy<LayoutNodeData>(
    root as LayoutNodeData,
    (d: LayoutNodeData) => d.children
  ) as LayoutHierarchyNode;

  hierarchy.each((node) => {
    const data = node.data;
    const hasIcon = data.type === "topic";
    const dims = calculateNodeDimensions(data.label, data.type, hasIcon);
    data.width = dims.width;
    data.height = dims.height;
    data.lines = dims.lines;
    if (hasIcon) {
      data.iconName = getIconForLabel(data.label);
    }
  });

  return hierarchy;
}

export function computeLayout(
  hierarchy: LayoutHierarchyNode,
  options: {
    siblingGap?: number;
    branchGap?: number;
    padding?: number;
  } = {}
): LayoutData {
  const siblingGap = options.siblingGap ?? 18;
  const branchGap = options.branchGap ?? 32;
  const padding = options.padding ?? 40;

  // Pass 1: Compute subtree heights bottom-up
  function computeSubtreeHeight(node: LayoutHierarchyNode): number {
    const nodeHeight = node.data.height ?? 36;
    if (!node.children || node.children.length === 0) {
      node.subtreeHeight = nodeHeight;
      return nodeHeight;
    }

    const gap = node.depth === 0 ? branchGap : siblingGap;
    let totalChildrenHeight = 0;
    for (const child of node.children) {
      totalChildrenHeight += computeSubtreeHeight(child as LayoutHierarchyNode);
    }
    totalChildrenHeight += (node.children.length - 1) * gap;

    node.subtreeHeight = Math.max(nodeHeight, totalChildrenHeight);
    return node.subtreeHeight;
  }

  computeSubtreeHeight(hierarchy);

  // Pass 2: Compute horizontal column X positions based on max node width + relationship label width per depth
  const maxWidthByDepth = new Map<number, number>();
  const maxRelWidthByDepth = new Map<number, number>();
  let maxDepth = 0;

  hierarchy.each((node) => {
    const d = node.depth;
    if (d > maxDepth) maxDepth = d;
    const w = node.data.width ?? 120;
    maxWidthByDepth.set(d, Math.max(maxWidthByDepth.get(d) ?? 0, w));
    if (d > 0 && node.data.relationship) {
      const rw = measureRelationshipWidth(node.data.relationship);
      maxRelWidthByDepth.set(d, Math.max(maxRelWidthByDepth.get(d) ?? 0, rw));
    }
  });

  const columnX = new Map<number, number>();
  columnX.set(0, padding);

  for (let d = 1; d <= maxDepth; d++) {
    const prevX = columnX.get(d - 1) ?? padding;
    const prevMaxWidth = maxWidthByDepth.get(d - 1) ?? 130;
    const relWidth = maxRelWidthByDepth.get(d) ?? 60;

    // Base gap by hierarchy transition:
    // Depth 0->1: 140-180px, Depth 1->2: 120-160px, Depth 2+->3+: 90-120px
    const baseGap = d === 1 ? 155 : d === 2 ? 135 : 105;
    const gap = Math.max(baseGap, relWidth + 56);
    columnX.set(d, prevX + prevMaxWidth + gap);
  }

  // Pass 3: Assign top-left (x, y) coordinates top-down within allocated vertical intervals
  function assignPositions(node: LayoutHierarchyNode, intervalTop: number) {
    const data = node.data;
    const nodeHeight = data.height ?? 36;
    const subtreeH = node.subtreeHeight ?? nodeHeight;

    const x = columnX.get(node.depth) ?? padding;
    const centerY = intervalTop + subtreeH / 2;
    const y = centerY - nodeHeight / 2;

    node.x = x;
    node.y = y;
    data.x = x;
    data.y = y;

    if (!node.children || node.children.length === 0) return;

    const gap = node.depth === 0 ? branchGap : siblingGap;
    const childrenTotalH =
      node.children.reduce(
        (sum, c) => sum + ((c as LayoutHierarchyNode).subtreeHeight ?? c.data.height ?? 36),
        0
      ) +
      (node.children.length - 1) * gap;

    let childTop = centerY - childrenTotalH / 2;
    for (const child of node.children) {
      const typedChild = child as LayoutHierarchyNode;
      const ch = typedChild.subtreeHeight ?? typedChild.data.height ?? 36;
      assignPositions(typedChild, childTop);
      childTop += ch + gap;
    }
  }

  assignPositions(hierarchy, padding);

  // Pass 4: Collect rendered nodes and boundary-accurate links
  const nodes: RenderedNode[] = [];
  const links: RenderedLink[] = [];

  function collect(node: LayoutHierarchyNode) {
    const data = node.data;
    const nx = node.x ?? 0;
    const ny = node.y ?? 0;
    const nw = data.width ?? 120;
    const nh = data.height ?? 36;

    nodes.push({
      id: data.id,
      label: data.label,
      type: data.type,
      depth: node.depth,
      x: nx,
      y: ny,
      width: nw,
      height: nh,
      lines: data.lines ?? [data.label],
      relationship: data.relationship,
      branchIndex: data.branchIndex ?? 0,
      iconName: data.iconName,
      originalNode: data.originalNode,
    });

    if (node.children) {
      const parentCenterX = nx + nw / 2;
      const parentCenterY = ny + nh / 2;

      for (const child of node.children) {
        const c = child as LayoutHierarchyNode;
        const cx = c.x ?? 0;
        const cy = c.y ?? 0;
        const ch = c.data.height ?? 36;
        const targetCenterY = cy + ch / 2;

        let sourceX = nx + nw;
        let sourceY = parentCenterY;

        if (data.type === "root") {
          const radius = nw / 2;
          const rawAngle = Math.atan2(targetCenterY - parentCenterY, cx - parentCenterX);
          const maxAngle = Math.PI * 0.44;
          const theta = Math.max(-maxAngle, Math.min(maxAngle, rawAngle));
          sourceX = parentCenterX + radius * Math.cos(theta);
          sourceY = parentCenterY + radius * Math.sin(theta);
        }

        links.push({
          source: data.id,
          target: c.data.id,
          sourceX,
          sourceY,
          targetX: cx - 2,
          targetY: targetCenterY,
          relationship: c.data.relationship,
        });

        collect(c);
      }
    }
  }

  collect(hierarchy);

  // Calculate tight content bounds + padding
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.width);
    maxY = Math.max(maxY, node.y + node.height);
  }

  return {
    nodes,
    links,
    bounds: {
      minX: minX - padding,
      minY: minY - padding,
      maxX: maxX + padding,
      maxY: maxY + padding,
      width: maxX - minX + padding * 2,
      height: maxY - minY + padding * 2,
    },
    stats: {
      nodeCount: nodes.length,
      linkCount: links.length,
      maxDepth,
      rootChildrenCount: hierarchy.children?.length ?? 0,
    },
  };
}

export async function processMindMap(
  mindMap: MindMap,
  layoutOptions?: {
    siblingGap?: number;
    branchGap?: number;
    padding?: number;
  }
): Promise<LayoutData> {
  await waitForFonts();
  const root = normalizeMindMapData(mindMap);
  const hierarchy = buildD3Hierarchy(root);
  return computeLayout(hierarchy, layoutOptions);
}
