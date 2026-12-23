"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Download, Maximize2, Minimize2, RefreshCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useToast } from "@/components/ToastProvider";
import type { MindMap, MindMapNode } from "@/lib/types";
import * as d3 from "d3";
import {
  getCategoryColor,
  processMindMap,
  type LayoutData,
} from "./mindMapNormalizer";
import {
  exportMindMapAsPng,
  exportMindMapAsPdf,
  generateFilename,
} from "./mindMapExport";

export interface MindMapViewerProps {
  map: MindMap | {
    id: string;
    title: string;
    nodes: MindMapNode[];
  };
  onDelete?: () => void;
  onFullscreenToggle?: () => void;
  isFullscreen?: boolean;
}

const CATEGORY_ICON_PATHS: Record<string, string[]> = {
  monitor: [
    "M2 3h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z",
    "M5 14h6",
    "M8 12v2",
  ],
  settings: [
    "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
    "M12.9 10a1.1 1.1 0 0 0 .2 1.2l.1.1a1.3 1.3 0 0 1-1.9 1.9l-.1-.1a1.1 1.1 0 0 0-1.2-.2 1.1 1.1 0 0 0-.7 1v.2a1.3 1.3 0 0 1-2.6 0v-.1a1.1 1.1 0 0 0-.8-1 1.1 1.1 0 0 0-1.2.2l-.1.1a1.3 1.3 0 0 1-1.9-1.9l.1-.1a1.1 1.1 0 0 0 .2-1.2 1.1 1.1 0 0 0-1-.7H1.8a1.3 1.3 0 0 1 0-2.6h.1a1.1 1.1 0 0 0 1-.8 1.1 1.1 0 0 0-.2-1.2l-.1-.1a1.3 1.3 0 0 1 1.9-1.9l.1.1a1.1 1.1 0 0 0 1.2.2h.1a1.1 1.1 0 0 0 .6-1V1.8a1.3 1.3 0 0 1 2.6 0v.1a1.1 1.1 0 0 0 .7 1 1.1 1.1 0 0 0 1.2-.2l.1-.1a1.3 1.3 0 0 1 1.9 1.9l-.1.1a1.1 1.1 0 0 0-.2 1.2v.1a1.1 1.1 0 0 0 1 .6h.2a1.3 1.3 0 0 1 0 2.6h-.1a1.1 1.1 0 0 0-1 .7Z",
  ],
  globe: [
    "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12Z",
    "M2 8h12",
    "M8 2a9.5 9.5 0 0 1 2.5 6A9.5 9.5 0 0 1 8 14a9.5 9.5 0 0 1-2.5-6A9.5 9.5 0 0 1 8 2Z",
  ],
  cpu: [
    "M4 4h8v8H4z",
    "M6 1v3M10 1v3M6 12v3M10 12v3M1 6h3M1 10h3M12 6h3M12 10h3",
  ],
  clipboard: [
    "M6 2h4a1 1 0 0 1 1 1v1H5V3a1 1 0 0 1 1-1Z",
    "M4 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1h-1",
    "M5 8h6M5 11h4",
  ],
  lightbulb: [
    "M6 12h4M6.5 14h3",
    "M10.5 10.5c.6-.7 1.5-1.6 1.5-3.2a4 4 0 1 0-8 0c0 1.6.9 2.5 1.5 3.2.4.5.5 1 .5 1.5h4c0-.5.1-1 .5-1.5Z",
  ],
  database: [
    "M3 4c0-1.1 2.2-2 5-2s5 .9 5 2-2.2 2-5 2-5-.9-5-2Z",
    "M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4",
    "M3 8c0 1.1 2.2 2 5 2s5-.9 5-2",
  ],
  code: ["M5 5 2 8l3 3", "M11 5l3 3-3 3", "M9.5 3.5 6.5 12.5"],
  server: [
    "M2 3h12v4H2z",
    "M2 9h12v4H2z",
    "M5 5h.01M5 11h.01",
  ],
  shield: ["M8 1.5 13 3.5v4c0 3.3-2.1 5.7-5 7-2.9-1.3-5-3.7-5-7v-4l5-2Z"],
  brain: [
    "M6 2.5a2.5 2.5 0 0 0-2.5 2.5c0 .4.1.8.3 1.1A2.5 2.5 0 0 0 2 8.5c0 1 .6 1.9 1.5 2.3-.1.3-.1.6-.1.9A2.3 2.3 0 0 0 5.7 14c.9 0 1.7-.5 2.1-1.3V3.2A2.5 2.5 0 0 0 6 2.5Z",
    "M10 2.5a2.5 2.5 0 0 1 2.5 2.5c0 .4-.1.8-.3 1.1A2.5 2.5 0 0 1 14 8.5c0 1-.6 1.9-1.5 2.3.1.3.1.6.1.9a2.3 2.3 0 0 1-2.3 2.3c-.9 0-1.7-.5-2.1-1.3V3.2a2.5 2.5 0 0 1 1.8-.7Z",
  ],
  layers: [
    "M8 2 2 5.5 8 9l6-3.5L8 2Z",
    "M2 8.5 8 12l6-3.5",
    "M2 11.5 8 15l6-3.5",
  ],
  "book-open": [
    "M2 3.5A2 2 0 0 1 4 2h3.5a1.5 1.5 0 0 1 1.5 1.5v10a1 1 0 0 0-1-1H2v-9Z",
    "M14 3.5A2 2 0 0 0 12 2H8.5A1.5 1.5 0 0 0 7 3.5v10a1 1 0 0 1 1-1h6v-9Z",
  ],
};

function appendCategoryIcon(
  parent: d3.Selection<SVGGElement, unknown, null, undefined>,
  iconName: string | undefined,
  strokeColor: string,
  yCenter: number
) {
  const paths = CATEGORY_ICON_PATHS[iconName || "book-open"] || CATEGORY_ICON_PATHS["book-open"];
  const iconG = parent
    .append("g")
    .attr("transform", `translate(10, ${yCenter - 8})`)
    .attr("fill", "none")
    .attr("stroke", strokeColor)
    .attr("stroke-width", "1.35")
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round");

  for (const d of paths) {
    iconG.append("path").attr("d", d);
  }
}

export function MindMapViewer({
  map,
  onFullscreenToggle,
  isFullscreen: initialFullscreen = false,
}: MindMapViewerProps) {
  const { pushToast } = useToast();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);

  const [layoutData, setLayoutData] = useState<LayoutData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(initialFullscreen);
  const [exporting, setExporting] = useState<"png" | "pdf" | null>(null);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);

  // Close download dropdown when clicking outside
  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDownloadMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  // Process mind map data into horizontal hierarchical layout
  useEffect(() => {
    let cancelled = false;

    async function process() {
      await Promise.resolve();
      if (cancelled) return;
      setIsLoading(true);
      setRenderError(null);
      try {
        const layout = await processMindMap(map as MindMap);
        if (!cancelled) {
          if (!layout.nodes || layout.nodes.length === 0) {
            throw new Error("Mind map has no nodes to render");
          }
          setLayoutData(layout);
        }
      } catch (error) {
        console.error("Failed to process mind map:", error);
        if (!cancelled) {
          setRenderError(error instanceof Error ? error.message : "Failed to render mind map");
          pushToast("Failed to render mind map", "error");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    process();
    return () => {
      cancelled = true;
    };
  }, [map, pushToast]);

  const computeInitialTransform = useCallback(
    (svgEl: SVGSVGElement, layout: LayoutData): d3.ZoomTransform => {
      const rect = svgEl.getBoundingClientRect();
      const vw = Math.max(rect.width, 320);
      const vh = Math.max(rect.height, 320);
      const { bounds, nodes } = layout;

      const fitScale = Math.min(
        (vw - 64) / bounds.width,
        (vh - 64) / bounds.height,
        1
      );

      // Small/medium maps: fit the complete graph cleanly
      if (fitScale >= 0.45) {
        const tx = vw / 2 - (bounds.minX + bounds.width / 2) * fitScale;
        const ty = vh / 2 - (bounds.minY + bounds.height / 2) * fitScale;
        return d3.zoomIdentity.translate(tx, ty).scale(fitScale);
      }

      // Large maps (71+ / 108+ nodes): prioritize readable text around root & main branches
      const comfortableScale = Math.min(0.75, Math.max(0.55, (vw - 80) / Math.min(bounds.width, 1350)));
      const rootNode = nodes.find((n) => n.type === "root") ?? nodes[0];
      const rootCenterY = rootNode.y + rootNode.height / 2;
      const tx = 40 - bounds.minX * comfortableScale;
      const ty = vh / 2 - rootCenterY * comfortableScale;
      return d3.zoomIdentity.translate(tx, ty).scale(comfortableScale);
    },
    []
  );

  // Render D3 SVG and attach interactive pan/zoom
  useEffect(() => {
    if (!layoutData || !svgRef.current) return;

    const svgEl = svgRef.current;
    const svg = d3.select(svgEl);
    const { nodes, links } = layoutData;

    try {
      svg.selectAll("*").remove();

      const defs = svg.append("defs");
      defs
        .append("marker")
        .attr("id", "mindmap-arrow")
        .attr("viewBox", "0 0 10 10")
        .attr("markerWidth", 6)
        .attr("markerHeight", 6)
        .attr("refX", 8)
        .attr("refY", 5)
        .attr("orient", "auto")
        .append("path")
        .attr("d", "M 0 1.5 L 9 5 L 0 8.5 Z")
        .attr("fill", "#94A3B8");

      const viewport = svg.append("g").attr("class", "viewport");
      const graph = viewport.append("g").attr("class", "graph-content");
      const connectionsGroup = graph.append("g").attr("class", "connections");
      const relLabelsGroup = graph.append("g").attr("class", "relationship-labels");
      const nodesGroup = graph.append("g").attr("class", "nodes");

      // Smooth cubic Bezier connections
      connectionsGroup
        .selectAll("path")
        .data(links)
        .enter()
        .append("path")
        .attr("d", (d) => {
          const sx = d.sourceX;
          const sy = d.sourceY;
          const tx = d.targetX;
          const ty = d.targetY;
          const cp1x = sx + (tx - sx) * 0.45;
          const cp2x = sx + (tx - sx) * 0.55;
          return `M ${sx} ${sy} C ${cp1x} ${sy}, ${cp2x} ${ty}, ${tx} ${ty}`;
        })
        .attr("stroke", "#94A3B8")
        .attr("stroke-width", 1.2)
        .attr("fill", "none")
        .attr("marker-end", "url(#mindmap-arrow)");

      // Relationship labels
      const relData = links.filter((l) => Boolean(l.relationship));
      relLabelsGroup
        .selectAll("g")
        .data(relData)
        .enter()
        .append("g")
        .attr(
          "transform",
          (d) => `translate(${(d.sourceX + d.targetX) / 2}, ${(d.sourceY + d.targetY) / 2})`
        )
        .each(function (d) {
          const g = d3.select(this);
          const text = d.relationship || "";
          const pillWidth = text.length * 6.5 + 10;

          g.append("rect")
            .attr("x", -pillWidth / 2)
            .attr("y", -9)
            .attr("width", pillWidth)
            .attr("height", 18)
            .attr("rx", 3)
            .attr("fill", "#FAFBFC");

          g.append("text")
            .attr("text-anchor", "middle")
            .attr("dominant-baseline", "central")
            .attr("font-size", "12px")
            .attr("font-weight", "400")
            .attr("font-family", "Inter, system-ui, sans-serif")
            .attr("fill", "#334155")
            .text(text);
        });

      // Nodes
      const nodeGroups = nodesGroup
        .selectAll("g")
        .data(nodes)
        .enter()
        .append("g")
        .attr("class", (d) => `node ${d.type}`)
        .attr("transform", (d) => `translate(${d.x}, ${d.y})`)
        .attr("data-node-id", (d) => d.id);

      nodeGroups.each(function (d) {
        const g = d3.select(this);
        const lines = Array.isArray(d.lines) && d.lines.length > 0 ? d.lines : [d.label];
        const lineHeight = 18;

        if (d.type === "root") {
          const radius = d.width / 2;

          g.append("circle")
            .attr("cx", radius)
            .attr("cy", radius)
            .attr("r", radius)
            .attr("fill", "#EFFBCC")
            .attr("stroke", "#A0E509")
            .attr("stroke-width", 1.3);

          const textGroup = g.append("g").attr("transform", `translate(${radius}, ${radius})`);
          lines.forEach((line, i) => {
            textGroup
              .append("text")
              .attr("text-anchor", "middle")
              .attr("dominant-baseline", "central")
              .attr("x", 0)
              .attr("y", (i - (lines.length - 1) / 2) * lineHeight)
              .attr("font-size", "14px")
              .attr("font-weight", "400")
              .attr("font-family", "Inter, system-ui, sans-serif")
              .attr("fill", "#020618")
              .text(line);
          });
        } else if (d.type === "topic") {
          const color = getCategoryColor(d.branchIndex);

          g.append("rect")
            .attr("x", 0)
            .attr("y", 0)
            .attr("width", d.width)
            .attr("height", d.height)
            .attr("rx", 6)
            .attr("ry", 6)
            .attr("fill", color.bg)
            .attr("stroke", color.border)
            .attr("stroke-width", 1.2);

          appendCategoryIcon(g, d.iconName, color.border, d.height / 2);

          const textGroup = g.append("g").attr("transform", `translate(32, ${d.height / 2})`);
          lines.forEach((line, i) => {
            textGroup
              .append("text")
              .attr("text-anchor", "start")
              .attr("dominant-baseline", "central")
              .attr("x", 0)
              .attr("y", (i - (lines.length - 1) / 2) * lineHeight)
              .attr("font-size", "14px")
              .attr("font-weight", "400")
              .attr("font-family", "Inter, system-ui, sans-serif")
              .attr("fill", "#020618")
              .text(line);
          });
        } else {
          g.append("rect")
            .attr("x", 0)
            .attr("y", 0)
            .attr("width", d.width)
            .attr("height", d.height)
            .attr("rx", 6)
            .attr("ry", 6)
            .attr("fill", "#EFFBCC")
            .attr("stroke", "#A0E509")
            .attr("stroke-width", 1.2);

          const textGroup = g
            .append("g")
            .attr("transform", `translate(${d.width / 2}, ${d.height / 2})`);
          lines.forEach((line, i) => {
            textGroup
              .append("text")
              .attr("text-anchor", "middle")
              .attr("dominant-baseline", "central")
              .attr("x", 0)
              .attr("y", (i - (lines.length - 1) / 2) * lineHeight)
              .attr("font-size", "14px")
              .attr("font-weight", "400")
              .attr("font-family", "Inter, system-ui, sans-serif")
              .attr("fill", "#020618")
              .text(line);
          });
        }
      });

      // Attach D3 pan and zoom
      const zoomBehavior = d3
        .zoom<SVGSVGElement, unknown>()
        .scaleExtent([0.08, 3])
        .on("zoom", (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
          viewport.attr("transform", event.transform.toString());
          setZoom(event.transform.k);
        });

      zoomBehaviorRef.current = zoomBehavior;
      svg.call(zoomBehavior);

      const initialTransform = computeInitialTransform(svgEl, layoutData);
      svg.call(zoomBehavior.transform, initialTransform);
      setZoom(initialTransform.k);
    } catch (error) {
      console.error("D3 render error:", error);
      setRenderError(error instanceof Error ? error.message : "Failed to render mind map");
      pushToast("Failed to render mind map", "error");
    }
  }, [layoutData, computeInitialTransform, pushToast]);

  const handleRetry = useCallback(() => {
    setRenderError(null);
    setIsLoading(true);
    setLayoutData(null);
    processMindMap(map as MindMap)
      .then((layout) => setLayoutData(layout))
      .catch((err) => setRenderError(err instanceof Error ? err.message : "Failed to render mind map"))
      .finally(() => setIsLoading(false));
  }, [map]);

  const handleFitView = useCallback(() => {
    if (!layoutData || !svgRef.current || !zoomBehaviorRef.current) return;
    const svgEl = svgRef.current;
    const rect = svgEl.getBoundingClientRect();
    const vw = Math.max(rect.width, 320);
    const vh = Math.max(rect.height, 320);

    const graphEl = svgEl.querySelector<SVGGElement>("g.graph-content");
    const bbox = graphEl?.getBBox();
    const bx = bbox && bbox.width > 0 ? bbox.x : layoutData.bounds.minX;
    const by = bbox && bbox.height > 0 ? bbox.y : layoutData.bounds.minY;
    const bw = bbox && bbox.width > 0 ? bbox.width : layoutData.bounds.width;
    const bh = bbox && bbox.height > 0 ? bbox.height : layoutData.bounds.height;

    const scale = Math.min((vw - 64) / bw, (vh - 64) / bh, 1);
    const tx = vw / 2 - (bx + bw / 2) * scale;
    const ty = vh / 2 - (by + bh / 2) * scale;
    const transform = d3.zoomIdentity.translate(tx, ty).scale(scale);

    d3.select(svgEl).transition().duration(200).call(zoomBehaviorRef.current.transform, transform);
  }, [layoutData]);

  const handleZoomIn = useCallback(() => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current).transition().duration(150).call(zoomBehaviorRef.current.scaleBy, 1.25);
  }, []);

  const handleZoomOut = useCallback(() => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current).transition().duration(150).call(zoomBehaviorRef.current.scaleBy, 0.8);
  }, []);

  const handleFullscreenToggle = useCallback(() => {
    setIsFullscreen((prev) => !prev);
    onFullscreenToggle?.();
  }, [onFullscreenToggle]);

  // Refit slightly when toggling fullscreen
  useEffect(() => {
    if (!layoutData || !svgRef.current || !zoomBehaviorRef.current) return;
    const timer = setTimeout(() => {
      if (!svgRef.current || !zoomBehaviorRef.current) return;
      const transform = computeInitialTransform(svgRef.current, layoutData);
      d3.select(svgRef.current).call(zoomBehaviorRef.current.transform, transform);
    }, 50);
    return () => clearTimeout(timer);
  }, [isFullscreen, layoutData, computeInitialTransform]);

  const getFallbackBounds = useCallback(() => {
    if (!layoutData) return undefined;
    return {
      x: layoutData.bounds.minX,
      y: layoutData.bounds.minY,
      width: layoutData.bounds.width,
      height: layoutData.bounds.height,
    };
  }, [layoutData]);

  const handleExportPng = useCallback(async () => {
    if (!svgRef.current || !layoutData) return;
    setDownloadMenuOpen(false);
    setExporting("png");
    try {
      await exportMindMapAsPng(svgRef.current, generateFilename(map.title, "png"), {
        padding: 40,
        scale: 2,
        fallbackBounds: getFallbackBounds(),
      });
      pushToast("PNG downloaded successfully", "success");
    } catch (error) {
      console.error("PNG export failed:", error);
      pushToast("Failed to export PNG", "error");
    } finally {
      setExporting(null);
    }
  }, [layoutData, map.title, pushToast, getFallbackBounds]);

  const handleExportPdf = useCallback(async () => {
    if (!svgRef.current || !layoutData) return;
    setDownloadMenuOpen(false);
    setExporting("pdf");
    try {
      await exportMindMapAsPdf(svgRef.current, generateFilename(map.title, "pdf"), {
        padding: 40,
        fallbackBounds: getFallbackBounds(),
      });
      pushToast("PDF downloaded successfully", "success");
    } catch (error) {
      console.error("PDF export failed:", error);
      pushToast("Failed to export PDF", "error");
    } finally {
      setExporting(null);
    }
  }, [layoutData, map.title, pushToast, getFallbackBounds]);

  const controlsDisabled = isLoading || !layoutData || Boolean(renderError);

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-[100] bg-[#FAFBFC] flex flex-col"
          : "relative flex flex-col h-[75vh] min-h-[580px] w-full rounded-xl border border-[#E5E7EB] bg-[#FAFBFC]"
      }
    >
      {/* Top-right compact toolbar */}
      <div className="flex h-12 items-center justify-end gap-1.5 border-b border-[#E5E7EB] bg-white px-4 shrink-0 rounded-t-xl">
        <button
          type="button"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#475569] hover:bg-[#F1F5F9] transition-colors disabled:opacity-40"
          onClick={handleZoomOut}
          aria-label="Zoom out"
          title="Zoom out"
          disabled={controlsDisabled}
        >
          <ZoomOut className="h-4 w-4" />
        </button>

        <button
          type="button"
          className="inline-flex h-8 min-w-[3.25rem] items-center justify-center rounded-md px-1.5 text-[#334155] hover:bg-[#F1F5F9] transition-colors font-mono font-medium text-xs disabled:opacity-40"
          onClick={handleFitView}
          aria-label="Fit to view"
          title="Click to fit entire mind map"
          disabled={controlsDisabled}
        >
          {Math.round(zoom * 100)}%
        </button>

        <button
          type="button"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#475569] hover:bg-[#F1F5F9] transition-colors disabled:opacity-40"
          onClick={handleZoomIn}
          aria-label="Zoom in"
          title="Zoom in"
          disabled={controlsDisabled}
        >
          <ZoomIn className="h-4 w-4" />
        </button>

        <button
          type="button"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#475569] hover:bg-[#F1F5F9] transition-colors disabled:opacity-40"
          onClick={handleFullscreenToggle}
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          disabled={controlsDisabled}
        >
          {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>

        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#475569] hover:bg-[#F1F5F9] transition-colors disabled:opacity-40"
            onClick={() => setDownloadMenuOpen((open) => !open)}
            aria-label="Download options"
            aria-expanded={downloadMenuOpen}
            title="Download"
            disabled={Boolean(exporting) || controlsDisabled}
          >
            <Download className="h-4 w-4" />
          </button>

          {downloadMenuOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-48 rounded-lg border border-[#E5E7EB] bg-white py-1 shadow-lg z-30">
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-sm text-[#020618] hover:bg-[#F1F5F9] flex items-center gap-2 disabled:opacity-50"
                onClick={handleExportPng}
                disabled={exporting === "png" || controlsDisabled}
              >
                <Download className="h-4 w-4 text-[#475569]" />
                {exporting === "png" ? "Exporting PNG..." : "Download as PNG"}
              </button>
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-sm text-[#020618] hover:bg-[#F1F5F9] flex items-center gap-2 disabled:opacity-50"
                onClick={handleExportPdf}
                disabled={exporting === "pdf" || controlsDisabled}
              >
                <Download className="h-4 w-4 text-[#475569]" />
                {exporting === "pdf" ? "Exporting PDF..." : "Download as PDF"}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* SVG Canvas */}
      <div className="mindmap-viewer-svg relative flex-1 min-h-0 bg-[#FAFBFC] overflow-hidden rounded-b-xl">
        <svg
          ref={svgRef}
          className="w-full h-full cursor-grab active:cursor-grabbing select-none"
          style={{ background: "#FAFBFC" }}
        />

        {isLoading && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#FAFBFC] z-10">
            <div className="flex flex-col items-center gap-3 text-[#6B7280]">
              <svg className="animate-spin h-8 w-8 text-[#A0E509]" viewBox="0 0 24 24">
                <circle
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="3"
                  fill="none"
                  strokeDasharray="60"
                  strokeDashoffset="20"
                  strokeLinecap="round"
                />
              </svg>
              <span className="text-sm">Laying out mind map…</span>
            </div>
          </div>
        )}

        {renderError && !layoutData && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#FAFBFC]/95 z-20">
            <div className="flex flex-col items-center gap-3 text-center p-6">
              <span className="text-sm font-medium text-[#020618]">Rendering failed</span>
              <p className="text-xs text-[#6B7280] max-w-xs">{renderError}</p>
              <button
                type="button"
                onClick={handleRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium text-[#020618] bg-[#EFFBCC] border border-[#A0E509] hover:bg-[#DCFCE7] transition-colors"
              >
                <RefreshCcw className="h-4 w-4" /> Retry Rendering
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
