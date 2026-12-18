/**
 * Mind Map Layout Engine
 * 
 * Provides automatic hierarchical layout for mind maps.
 * Uses a pure JavaScript implementation (Reingold-Tilford inspired)
 * for deterministic, browser-compatible layout without external dependencies.
 */

import type { MindMapNode } from "@/lib/types";

/**
 * Estimate node dimensions based on label text
 */
export function estimateNodeDimensions(label: string, type: MindMapNode["type"]): { width: number; height: number } {
  const charWidth = 7.5; // Approximate character width for 14px font
  const paddingX = type === "unit" ? 28 : 24; // Horizontal padding
  const paddingY = type === "unit" ? 18 : 16; // Vertical padding
  const maxWidth = type === "unit" ? 240 : 200;
  
  const textWidth = Math.min(label.length * charWidth, maxWidth - paddingX);
  const lines = Math.ceil((label.length * charWidth) / (maxWidth - paddingX));
  
  return {
    width: Math.min(Math.max(textWidth + paddingX, 100), maxWidth),
    height: Math.max(paddingY * lines, type === "unit" ? 44 : 38),
  };
}

/**
 * Branch colors for main topic nodes (Level 1)
 */
export const BRANCH_COLORS = [
  { bg: "#FEE2E2", border: "#F87171" }, // Red
  { bg: "#FFEDD5", border: "#F59E0B" }, // Orange
  { bg: "#FEF9C3", border: "#EAB308" }, // Yellow
  { bg: "#ECFCCB", border: "#A3D900" }, // Green
  { bg: "#DCFCE7", border: "#4ADE80" }, // Emerald
  { bg: "#CFFAFE", border: "#22D3EE" }, // Cyan
  { bg: "#DBEAFE", border: "#60A5FA" }, // Blue
  { bg: "#F3E8FF", border: "#C084FC" }, // Purple
];

// Root node style
export const ROOT_STYLE = {
  bg: "#ECFCCB",
  border: "#A3D900",
};

// Subtopic node style (Level 2+)
export const SUBTOPIC_STYLE = {
  bg: "#ECFCCB",
  border: "#A3D900",
};

/**
 * Get all descendants of a node
 */
export function getDescendants(nodes: MindMapNode[], rootId: string): MindMapNode[] {
  const children = new Map<string, MindMapNode[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node);
    children.set(node.parentId, list);
  }
  
  const found: MindMapNode[] = [];
  const stack = [...(children.get(rootId) ?? [])];
  while (stack.length) {
    const current = stack.pop();
    if (!current || found.some((f) => f.id === current.id)) continue;
    found.push(current);
    stack.push(...(children.get(current.id) ?? []));
  }
  return found;
}

/**
 * Assign branch colors to level 1 nodes (topics directly under root)
 */
export function assignBranchColors(nodes: MindMapNode[]): Map<string, { bg: string; border: string }> {
  const colorMap = new Map<string, { bg: string; border: string }>();
  const rootNodes = nodes.filter((n) => n.parentId === null);
  
  // Find all level 1 nodes (direct children of roots)
  const level1Nodes: MindMapNode[] = [];
  for (const root of rootNodes) {
    const children = nodes.filter((n) => n.parentId === root.id);
    level1Nodes.push(...children);
  }
  
  level1Nodes.forEach((node, index) => {
    const color = BRANCH_COLORS[index % BRANCH_COLORS.length];
    colorMap.set(node.id, color);
    
    // Propagate color to all descendants
    const descendants = getDescendants(nodes, node.id);
    descendants.forEach((desc) => {
      if (!colorMap.has(desc.id)) {
        colorMap.set(desc.id, color);
      }
    });
  });
  
  return colorMap;
}

/**
 * Get relationship label for an edge based on parent and child types
 */
export function getRelationshipLabel(parentType: MindMapNode["type"], childType: MindMapNode["type"]): string {
  if (parentType === "unit" && childType === "topic") {
    return "includes";
  }
  if (parentType === "topic" && childType === "subtopic") {
    return "comprises";
  }
  if (parentType === "topic" && childType === "topic") {
    return "relates to";
  }
  if (parentType === "subtopic" && childType === "subtopic") {
    return "details";
  }
  return "contains";
}

/**
 * Calculate subtree bounding box
 */
function calculateSubtreeBounds(
  nodeId: string,
  nodes: MindMapNode[],
  nodeMap: Map<string, MindMapNode>,
  assignedPositions: Map<string, { x: number; y: number }>,
  layerSpacing: number,
  nodeSpacing: number
): { width: number; height: number; children: MindMapNode[] } {
  const children = nodes.filter((n) => n.parentId === nodeId);
  
  if (children.length === 0) {
    const dims = estimateNodeDimensions(
      nodeMap.get(nodeId)?.label || "",
      nodeMap.get(nodeId)?.type || "subtopic"
    );
    return { width: dims.width, height: dims.height, children: [] };
  }
  
  let maxWidth = 0;
  let totalHeight = 0;
  
  for (const child of children) {
    const bounds = calculateSubtreeBounds(child.id, nodes, nodeMap, assignedPositions, layerSpacing, nodeSpacing);
    maxWidth = Math.max(maxWidth, bounds.width);
    totalHeight += bounds.height + nodeSpacing;
  }
  
  totalHeight = Math.max(0, totalHeight - nodeSpacing); // Remove last spacing
  
  const nodeDims = estimateNodeDimensions(
    nodeMap.get(nodeId)?.label || "",
    nodeMap.get(nodeId)?.type || "subtopic"
  );
  
  return {
    width: Math.max(nodeDims.width, maxWidth) + layerSpacing,
    height: Math.max(nodeDims.height, totalHeight),
    children,
  };
}

/**
 * Assign positions using Reingold-Tilford algorithm (tidy tree layout)
 */
function assignPositions(
  nodeId: string,
  x: number,
  y: number,
  nodes: MindMapNode[],
  nodeMap: Map<string, MindMapNode>,
  assignedPositions: Map<string, { x: number; y: number }>,
  layerSpacing: number,
  nodeSpacing: number,
  isRoot: boolean = false
): void {
  const children = nodes.filter((n) => n.parentId === nodeId);
  assignedPositions.set(nodeId, { x, y });
  
  if (children.length === 0) return;
  
  // Calculate positions for children
  const childBounds = children.map((child) => {
    const bounds = calculateSubtreeBounds(child.id, nodes, nodeMap, assignedPositions, layerSpacing, nodeSpacing);
    return { child, bounds };
  });
  
  // Total height needed
  const totalHeight = childBounds.reduce((sum, cb) => sum + cb.bounds.height, 0) + 
                     (children.length - 1) * nodeSpacing;
  
  let currentY = y - totalHeight / 2;
  
  for (const { child, bounds } of childBounds) {
    const childY = currentY + bounds.height / 2;
    assignPositions(
      child.id,
      x + layerSpacing,
      childY,
      nodes,
      nodeMap,
      assignedPositions,
      layerSpacing,
      nodeSpacing
    );
    currentY += bounds.height + nodeSpacing;
  }
}

/**
 * Pure JavaScript hierarchical layout (Reingold-Tilford inspired)
 * Produces deterministic, clean horizontal tree layouts
 */
function calculateJSSLayout(nodes: MindMapNode[]): MindMapNode[] {
  if (nodes.length === 0) return nodes;
  
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const roots = nodes.filter((n) => n.parentId === null);
  const assignedPositions = new Map<string, { x: number; y: number }>();
  
  const layerSpacing = 300;
  const nodeSpacing = 80;
  
  // Position each root
  let rootY = 100;
  for (const root of roots) {
    assignPositions(
      root.id,
      100,
      rootY,
      nodes,
      nodeMap,
      assignedPositions,
      layerSpacing,
      nodeSpacing,
      true
    );
    rootY += 200; // Space between multiple roots
  }
  
  // Apply positions
  return nodes.map((node) => {
    const pos = assignedPositions.get(node.id);
    if (pos) {
      return { ...node, position: { x: Math.round(pos.x), y: Math.round(pos.y) } };
    }
    return node;
  });
}

/**
 * Calculate automatic layout for mind map nodes
 * Returns nodes with updated positions
 */
export async function calculateLayout(nodes: MindMapNode[]): Promise<MindMapNode[]> {
  if (nodes.length === 0) return nodes;
  
  // Use pure JS layout for deterministic, browser-compatible results
  return calculateJSSLayout(nodes);
}

/**
 * Synchronous layout calculation (for immediate use)
 */
export function calculateLayoutSync(nodes: MindMapNode[]): MindMapNode[] {
  return calculateJSSLayout(nodes);
}