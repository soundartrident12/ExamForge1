"use client";

import { jsPDF } from "jspdf";
import "svg2pdf.js";

export interface ExportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExportOptions {
  format: "png" | "pdf";
  filename: string;
  padding?: number;
  scale?: number;
  fallbackBounds?: ExportBounds;
}

function isValidBounds(b: { x: number; y: number; width: number; height: number } | null | undefined): b is ExportBounds {
  return Boolean(
    b &&
      Number.isFinite(b.x) &&
      Number.isFinite(b.y) &&
      Number.isFinite(b.width) &&
      Number.isFinite(b.height) &&
      b.width > 0 &&
      b.height > 0
  );
}

export function prepareExportSvg(
  svgElement: SVGSVGElement,
  padding = 40,
  fallbackBounds?: ExportBounds
): {
  exportSvg: SVGSVGElement;
  width: number;
  height: number;
} {
  const origGraphContent = svgElement.querySelector<SVGGElement>("g.graph-content");
  if (!origGraphContent || !origGraphContent.isConnected) {
    throw new Error("Graph content is not mounted in the DOM");
  }

  // Measure the ORIGINAL mounted graph-content element before cloning
  let bbox: ExportBounds | null = null;
  try {
    const measured = origGraphContent.getBBox();
    if (isValidBounds(measured)) {
      bbox = {
        x: measured.x,
        y: measured.y,
        width: measured.width,
        height: measured.height,
      };
    }
  } catch {
    bbox = null;
  }

  if (!bbox && isValidBounds(fallbackBounds)) {
    bbox = fallbackBounds;
  }

  if (!isValidBounds(bbox)) {
    throw new Error("Graph content has invalid bounds");
  }

  // Clone the complete SVG after measuring original bounds
  const clonedSvg = svgElement.cloneNode(true) as SVGSVGElement;
  const viewport = clonedSvg.querySelector<SVGGElement>("g.viewport");
  if (!viewport) {
    throw new Error("Viewport group not found in SVG");
  }

  // Remove interactive pan/zoom transform so the entire graph is exported
  viewport.removeAttribute("transform");

  const vx = bbox.x - padding;
  const vy = bbox.y - padding;
  const exportWidth = Math.ceil(bbox.width + padding * 2);
  const exportHeight = Math.ceil(bbox.height + padding * 2);

  const exportSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  exportSvg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  exportSvg.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  exportSvg.setAttribute("viewBox", `${vx} ${vy} ${exportWidth} ${exportHeight}`);
  exportSvg.setAttribute("width", `${exportWidth}`);
  exportSvg.setAttribute("height", `${exportHeight}`);

  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = `
    text { font-family: Inter, system-ui, -apple-system, sans-serif; }
    .connections path { stroke: #94A3B8; stroke-width: 1.2; fill: none; }
    .relationship-labels text { font-size: 12px; font-weight: 400; fill: #334155; }
    .nodes .root text { font-size: 14px; font-weight: 400; fill: #020618; }
    .nodes .topic text { font-size: 14px; font-weight: 400; fill: #020618; }
    .nodes .subtopic text { font-size: 14px; font-weight: 400; fill: #020618; }
  `;
  exportSvg.appendChild(style);

  const defs = clonedSvg.querySelector("defs");
  if (defs) {
    exportSvg.appendChild(defs);
  }

  // Solid white background for clean PNG/PDF export
  const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bgRect.setAttribute("x", `${vx}`);
  bgRect.setAttribute("y", `${vy}`);
  bgRect.setAttribute("width", `${exportWidth}`);
  bgRect.setAttribute("height", `${exportHeight}`);
  bgRect.setAttribute("fill", "#FFFFFF");
  exportSvg.appendChild(bgRect);

  exportSvg.appendChild(viewport);

  return { exportSvg, width: exportWidth, height: exportHeight };
}

function getSafeCanvasScale(width: number, height: number, requestedScale: number): number {
  const maxDim = 16384;
  const maxPixels = 80_000_000;
  let scale = requestedScale;
  if (width * scale > maxDim) {
    scale = maxDim / width;
  }
  if (height * scale > maxDim) {
    scale = Math.min(scale, maxDim / height);
  }
  if (width * scale * height * scale > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / (width * height)));
  }
  return Math.max(0.5, scale);
}

async function renderSvgToCanvas(
  exportSvg: SVGSVGElement,
  width: number,
  height: number,
  requestedScale = 2
): Promise<HTMLCanvasElement> {
  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(exportSvg);
  const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Failed to load serialized SVG image"));
      img.src = url;
    });

    if (typeof img.decode === "function") {
      try {
        await img.decode();
      } catch {
        // onload already succeeded; decode may reject on some SVG blobs in older browsers
      }
    }

    const scale = getSafeCanvasScale(width, height, requestedScale);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context is unavailable");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function downloadFile(blob: Blob, filename: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportMindMapAsPng(
  svgElement: SVGSVGElement,
  filename: string,
  options: { padding?: number; scale?: number; fallbackBounds?: ExportBounds } = {}
): Promise<void> {
  const { padding = 40, scale = 2, fallbackBounds } = options;
  const { exportSvg, width, height } = prepareExportSvg(svgElement, padding, fallbackBounds);
  const canvas = await renderSvgToCanvas(exportSvg, width, height, scale);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("Failed to encode PNG blob"));
    }, "image/png");
  });

  await downloadFile(blob, filename);
}

export async function exportMindMapAsPdf(
  svgElement: SVGSVGElement,
  filename: string,
  options: { padding?: number; fallbackBounds?: ExportBounds } = {}
): Promise<void> {
  const { padding = 40, fallbackBounds } = options;
  const { exportSvg, width, height } = prepareExportSvg(svgElement, padding, fallbackBounds);

  // Clamp PDF page dimensions to jsPDF/PDF spec limits (max ~14400pt) while preserving aspect ratio
  const maxPdfDim = 14000;
  const pdfScale = Math.min(1, maxPdfDim / Math.max(width, height));
  const pageWidth = Math.max(100, Math.round(width * pdfScale));
  const pageHeight = Math.max(100, Math.round(height * pdfScale));
  const orientation: "portrait" | "landscape" = pageWidth >= pageHeight ? "landscape" : "portrait";

  const pdf = new jsPDF({
    orientation,
    unit: "pt",
    format: [pageWidth, pageHeight],
    compress: true,
  });

  let vectorSucceeded = false;
  try {
    // svg2pdf.js registers pdf.svg(...) on jsPDF prototype
    const pdfWithSvg = pdf as jsPDF & {
      svg?: (el: Element, opts?: { x?: number; y?: number; width?: number; height?: number }) => Promise<jsPDF>;
    };
    if (typeof pdfWithSvg.svg === "function") {
      await pdfWithSvg.svg(exportSvg, {
        x: 0,
        y: 0,
        width: pageWidth,
        height: pageHeight,
      });
      vectorSucceeded = true;
    }
  } catch (vectorErr) {
    console.warn("Vector SVG-to-PDF conversion failed, falling back to high-res raster PDF:", vectorErr);
  }

  if (!vectorSucceeded) {
    const canvas = await renderSvgToCanvas(exportSvg, width, height, 2);
    const dataUrl = canvas.toDataURL("image/png");
    const fallbackPdf = new jsPDF({
      orientation,
      unit: "pt",
      format: [pageWidth, pageHeight],
      compress: true,
    });
    fallbackPdf.addImage(dataUrl, "PNG", 0, 0, pageWidth, pageHeight, undefined, "FAST");
    fallbackPdf.save(filename);
    return;
  }

  pdf.save(filename);
}

export function generateFilename(title: string, extension: string): string {
  const safe = (title || "")
    .replace(/[^a-z0-9]/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return `${safe || "Mind-Map"}-Mind-Map.${extension}`;
}
