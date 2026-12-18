"use client";

import type { Node, Edge, NodeProps, EdgeProps } from "@xyflow/react";

/**
 * Custom node data for mind map nodes
 */
export interface MindMapNodeData {
  label: string;
  type: "unit" | "topic" | "subtopic";
  unitNumber?: number | null;
  branchColor?: { bg: string; border: string };
  isRoot?: boolean;
  collapsed?: boolean;
  childrenCount?: number;
  onExpandCollapse?: () => void;
  onAddChild?: () => void;
  onDelete?: () => void;
  onSelect?: () => void;
  branchIndex?: number;
  [key: string]: unknown;
}

/**
 * Custom edge data for mind map edges
 */
export interface MindMapEdgeData {
  label?: string;
  [key: string]: unknown;
}

/**
 * Type for mind map nodes used in React Flow
 */
export type MindMapNode = Node<MindMapNodeData>;

/**
 * Type for mind map edges used in React Flow
 */
export type MindMapEdge = Edge<MindMapEdgeData>;

/**
 * Props for custom node components
 * These components receive the node's data as props
 */
export type RootNodeProps = MindMapNodeData & { selected?: boolean };
export type BranchNodeProps = MindMapNodeData & { selected?: boolean };
export type SubtopicNodeProps = MindMapNodeData & { selected?: boolean };

/**
 * Props for custom edge component
 * These components receive the edge's data as props
 */
export type MindMapEdgeProps = MindMapEdgeData;