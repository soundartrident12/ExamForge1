import type { MindMapNode } from "@/lib/types";

export interface D3NodeData {
  id: string;
  label: string;
  type: "root" | "topic" | "subtopic";
  relationship?: string;
  branchIndex?: number;
  originalNode?: MindMapNode;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface D3LinkData {
  source: string;
  target: string;
  relationship?: string;
}

export interface LayoutResult {
  nodes: Array<{
    id: string;
    label: string;
    type: "root" | "topic" | "subtopic";
    x: number;
    y: number;
    width: number;
    height: number;
    relationship?: string;
    branchIndex: number;
    originalNode?: MindMapNode;
  }>;
  links: Array<{
    source: string;
    target: string;
    sourceX: number;
    sourceY: number;
    targetX: number;
    targetY: number;
    relationship?: string;
  }>;
  bounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  };
}

export interface ExportOptions {
  format: "png" | "pdf";
  filename: string;
  padding?: number;
  scale?: number;
}