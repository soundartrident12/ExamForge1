"use client";

import {
  ChevronDown,
  ChevronRight,
  Download,
  GripVertical,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { MindMap, MindMapNode } from "@/lib/types";
import { studyButtonClass, studySecondaryButtonClass } from "@/components/StudyUi";

const NODE_WIDTH = 210;
const NODE_HEIGHT = 66;

function descendants(nodes: MindMapNode[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node.id);
    children.set(node.parentId, list);
  }
  const found = new Set<string>();
  const stack = [...(children.get(rootId) ?? [])];
  while (stack.length) {
    const current = stack.pop();
    if (!current || found.has(current)) continue;
    found.add(current);
    stack.push(...(children.get(current) ?? []));
  }
  return found;
}

function hiddenByCollapse(nodes: MindMapNode[]): Set<string> {
  const hidden = new Set<string>();
  for (const node of nodes) {
    if (!node.collapsed) continue;
    for (const id of descendants(nodes, node.id)) hidden.add(id);
  }
  return hidden;
}

const TYPE_STYLE: Record<MindMapNode["type"], string> = {
  unit: "border-foreground bg-foreground text-background",
  topic: "border-border bg-card text-foreground",
  subtopic: "border-border bg-muted text-foreground",
};

export function MindMapCanvas({
  map,
  saving,
  onSave,
  onExport,
  onDelete,
  onRegenerate,
  regenerating = false,
}: {
  map: MindMap;
  saving: boolean;
  onSave: (input: { title: string; nodes: MindMapNode[] }) => Promise<void>;
  onExport: () => void;
  onDelete: () => void;
  onRegenerate?: () => Promise<void>;
  regenerating?: boolean;
}) {
  const [nodes, setNodes] = useState<MindMapNode[]>(map.nodes);
  const [title, setTitle] = useState(map.title);
  const [selectedId, setSelectedId] = useState<string | null>(map.nodes[0]?.id ?? null);
  const [dirty, setDirty] = useState(false);
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{
    id: string;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const visibleNodes = useMemo(() => {
    const hidden = hiddenByCollapse(nodes);
    return nodes.filter((node) => !hidden.has(node.id));
  }, [nodes]);

  const byId = useMemo(
    () => new Map(visibleNodes.map((node) => [node.id, node])),
    [visibleNodes],
  );

  const selected = nodes.find((node) => node.id === selectedId) ?? null;

  const canvasWidth = Math.max(
    1100,
    ...visibleNodes.map((node) => node.position.x + NODE_WIDTH + 220),
  );
  const canvasHeight = Math.max(
    620,
    ...visibleNodes.map((node) => node.position.y + NODE_HEIGHT + 180),
  );

  function updateNode(id: string, patch: Partial<MindMapNode>) {
    setNodes((current) =>
      current.map((node) => (node.id === id ? { ...node, ...patch } : node)),
    );
    setDirty(true);
  }

  function handlePointerDown(
    event: React.PointerEvent<HTMLButtonElement>,
    node: MindMapNode,
  ) {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: node.id,
      startX: event.clientX,
      startY: event.clientY,
      originX: node.position.x,
      originY: node.position.y,
      moved: false,
    };
    suppressClick.current = false;
  }

  function handlePointerMove(event: React.PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current) return;
    const dx = (event.clientX - current.startX) / zoom;
    const dy = (event.clientY - current.startY) / zoom;
    if (Math.abs(dx) + Math.abs(dy) > 3) {
      current.moved = true;
      suppressClick.current = true;
    }
    if (!current.moved) return;
    updateNode(current.id, {
      position: {
        x: Math.max(0, Math.round(current.originX + dx)),
        y: Math.max(0, Math.round(current.originY + dy)),
      },
    });
  }

  function handlePointerUp(event: React.PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (current && !current.moved) setSelectedId(current.id);
  }

  function addChild() {
    if (!selected) return;
    const nextType: MindMapNode["type"] =
      selected.type === "unit" ? "topic" : "subtopic";
    const node: MindMapNode = {
      id: `custom-${Date.now().toString(36)}`,
      parentId: selected.id,
      label: nextType === "topic" ? "New topic" : "New idea",
      type: nextType,
      unit_number: selected.unit_number,
      topic_title: selected.type === "unit" ? null : selected.topic_title,
      position: {
        x: selected.position.x + 290,
        y: selected.position.y + 90,
      },
      collapsed: false,
    };
    setNodes((current) => [...current, node]);
    setSelectedId(node.id);
    setDirty(true);
  }

  function addRoot() {
    const node: MindMapNode = {
      id: `custom-${Date.now().toString(36)}`,
      parentId: null,
      label: "New unit",
      type: "unit",
      unit_number: null,
      topic_title: null,
      position: { x: 40, y: canvasHeight - 140 },
      collapsed: false,
    };
    setNodes((current) => [...current, node]);
    setSelectedId(node.id);
    setDirty(true);
  }

  function deleteSelected() {
    if (!selected) return;
    const remaining = nodes
      .filter((node) => node.id !== selected.id)
      .map((node) =>
        node.parentId === selected.id
          ? { ...node, parentId: selected.parentId }
          : node,
      );
    setNodes(remaining);
    setSelectedId(selected.parentId ?? null);
    setDirty(true);
  }

  async function handleSave() {
    await onSave({ title: title.trim() || map.title, nodes });
    setDirty(false);
  }

  function fitToScreen() {
    if (!containerRef.current) return;
    const container = containerRef.current;
    const containerWidth = container.clientWidth;
    const containerHeight = container.clientHeight - 200; // Account for toolbar
    if (canvasWidth === 0 || canvasHeight === 0) return;
    const scaleX = containerWidth / canvasWidth;
    const scaleY = containerHeight / canvasHeight;
    const newZoom = Math.min(scaleX, scaleY, 1.6);
    setZoom(Math.max(0.3, newZoom));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-[240px] flex-1">
          <input
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-medium text-foreground shadow-xs outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
            value={title}
            maxLength={160}
            onChange={(event) => {
              setTitle(event.target.value);
              setDirty(true);
            }}
            aria-label="Mind map title"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            Drag any card to move it. Select a card to rename it or add a branch.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-border bg-card p-1">
            <button
              type="button"
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
              onClick={() => setZoom((value) => Math.max(0.55, value - 0.1))}
              aria-label="Zoom out"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <span className="w-10 text-center text-[11px] font-semibold text-muted-foreground">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
              onClick={() => setZoom((value) => Math.min(1.6, value + 0.1))}
              aria-label="Zoom in"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
              onClick={fitToScreen}
              aria-label="Fit to screen"
              title="Fit to screen"
            >
              <Maximize className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            className={studySecondaryButtonClass}
            onClick={onRegenerate}
            disabled={regenerating}
            title="Regenerate mind map with AI"
          >
            {regenerating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RotateCcw className="h-4 w-4" />
            )}
            Regenerate
          </button>
          <button
            type="button"
            className={studyButtonClass}
            onClick={() => void handleSave()}
            disabled={saving || !dirty}
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            {dirty ? "Save changes" : "Saved"}
          </button>
          <button type="button" className={studySecondaryButtonClass} onClick={onExport}>
            <Download className="h-4 w-4" /> Export JSON
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
            onClick={onDelete}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div ref={containerRef} className="overflow-auto rounded-lg border border-border bg-muted/40">
        <div
          className="relative"
          style={{
            width: canvasWidth * zoom,
            height: canvasHeight * zoom,
          }}
        >
          <div
            className="absolute left-0 top-0 origin-top-left"
            style={{
              width: canvasWidth,
              height: canvasHeight,
              transform: `scale(${zoom})`,
              backgroundImage:
                "radial-gradient(circle, rgba(0,0,0,.08) 1px, transparent 1px)",
              backgroundSize: "22px 22px",
            }}
          >
            <svg
              className="pointer-events-none absolute inset-0"
              width={canvasWidth}
              height={canvasHeight}
              aria-hidden
            >
              {visibleNodes.map((node) => {
                if (!node.parentId) return null;
                const parent = byId.get(node.parentId);
                if (!parent) return null;
                const x1 = parent.position.x + NODE_WIDTH;
                const y1 = parent.position.y + NODE_HEIGHT / 2;
                const x2 = node.position.x;
                const y2 = node.position.y + NODE_HEIGHT / 2;
                const mid = Math.max(40, Math.abs(x2 - x1) / 2);
                return (
                  <path
                    key={node.id}
                    d={`M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={node.type === "subtopic" ? "#d4d4d4" : "#a3a3a3"}
                    strokeWidth={2}
                  />
                );
              })}
            </svg>

            {visibleNodes.map((node) => {
              const childCount = nodes.filter((item) => item.parentId === node.id).length;
              return (
                <button
                  key={node.id}
                  type="button"
                  onPointerDown={(event) => handlePointerDown(event, node)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onClick={() => {
                    if (!suppressClick.current) setSelectedId(node.id);
                    suppressClick.current = false;
                  }}
                  className={`absolute flex cursor-grab touch-none items-start gap-2 rounded-lg border px-3 py-2 text-left shadow-md transition active:cursor-grabbing ${
                    TYPE_STYLE[node.type]
                  } ${
                    selectedId === node.id
                      ? "ring-2 ring-foreground/30 ring-offset-2 ring-offset-background"
                      : ""
                  }`}
                  style={{
                    left: node.position.x,
                    top: node.position.y,
                    width: NODE_WIDTH,
                    minHeight: NODE_HEIGHT,
                  }}
                >
                  <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-45" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[10px] font-semibold uppercase tracking-[0.1em] opacity-60">
                      {node.type}
                      {node.unit_number ? ` · Unit ${node.unit_number}` : ""}
                    </span>
                    <span className="mt-0.5 block text-xs font-semibold leading-4">
                      {node.label}
                    </span>
                    {childCount ? (
                      <span className="mt-1 flex items-center gap-0.5 text-[10px] opacity-65">
                        {node.collapsed ? (
                          <ChevronRight className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                        {childCount} branch{childCount === 1 ? "" : "es"}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-[1fr_auto]">
        {selected ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-medium text-muted-foreground">
              Selected node label
              <input
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-medium text-foreground outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                value={selected.label}
                maxLength={255}
                onChange={(event) =>
                  updateNode(selected.id, { label: event.target.value })
                }
              />
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <button type="button" className={studySecondaryButtonClass} onClick={addChild}>
                <Plus className="h-3.5 w-3.5" /> Add branch
              </button>
              <button
                type="button"
                className={studySecondaryButtonClass}
                onClick={() =>
                  updateNode(selected.id, { collapsed: !selected.collapsed })
                }
              >
                {selected.collapsed ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <Minus className="h-3.5 w-3.5" />
                )}
                {selected.collapsed ? "Expand" : "Collapse"}
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                onClick={deleteSelected}
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove node
              </button>
            </div>
          </div>
        ) : (
          <p className="self-center text-sm text-muted-foreground">
            Select a node to edit it, or add a new root branch.
          </p>
        )}
        <div className="flex items-end">
          <button type="button" className={studySecondaryButtonClass} onClick={addRoot}>
            <Plus className="h-3.5 w-3.5" /> Add root idea
          </button>
        </div>
      </div>
    </div>
  );
}
