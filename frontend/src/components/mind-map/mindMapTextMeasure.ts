"use client";

const FONT_FAMILY = "Inter, system-ui, -apple-system, sans-serif";
const ROOT_FONT = `400 14px ${FONT_FAMILY}`;
const TOPIC_FONT = `400 14px ${FONT_FAMILY}`;
const SUBTOPIC_FONT = `400 14px ${FONT_FAMILY}`;
const REL_FONT = `400 12px ${FONT_FAMILY}`;

const MAX_TEXT_WIDTH = 220;
const ROOT_MAX_WIDTH = 106;
const MIN_ROOT_DIAMETER = 130;
const MAX_ROOT_DIAMETER = 176;

const H_PADDING = 12;
const V_PADDING = 8;
const ICON_SPACE = 22;
const LINE_HEIGHT = 18;

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;

function getContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!canvas) {
    canvas = document.createElement("canvas");
    ctx = canvas.getContext("2d");
  }
  return ctx;
}

export async function waitForFonts(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  try {
    if (document.fonts.ready) {
      await document.fonts.ready;
    }
    await Promise.allSettled([
      document.fonts.load("400 14px Inter"),
      document.fonts.load("400 12px Inter"),
    ]);
  } catch {
    // Font loading fallback: canvas measurement still works with system font metrics
  }
}

export interface MeasuredText {
  lines: string[];
  width: number;
  height: number;
  lineHeight: number;
}

function estimateTextWidth(text: string, fontSize: number): number {
  return text.length * fontSize * 0.56;
}

export function measureText(
  text: string,
  font: string,
  maxWidth: number
): MeasuredText {
  const cleanText = (text || "").trim() || "Untitled";
  const context = getContext();
  if (context) {
    context.font = font;
  }

  const measureStr = (s: string) =>
    context ? context.measureText(s).width : estimateTextWidth(s, 14);

  const words = cleanText.split(/\s+/);
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const width = measureStr(testLine);

    if (width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }

  if (currentLine) {
    lines.push(currentLine);
  }

  let maxLineWidth = 0;
  for (const line of lines) {
    const w = measureStr(line);
    if (w > maxLineWidth) {
      maxLineWidth = w;
    }
  }

  return {
    lines,
    width: maxLineWidth,
    height: lines.length * LINE_HEIGHT,
    lineHeight: LINE_HEIGHT,
  };
}

export function measureRelationshipWidth(label?: string): number {
  if (!label) return 0;
  const context = getContext();
  if (context) {
    context.font = REL_FONT;
    return Math.ceil(context.measureText(label).width + 14);
  }
  return Math.ceil(estimateTextWidth(label, 12) + 14);
}

export function calculateNodeDimensions(
  label: string,
  type: "root" | "topic" | "subtopic",
  hasIcon = false
): { width: number; height: number; lines: string[] } {
  if (type === "root") {
    const measured = measureText(label, ROOT_FONT, ROOT_MAX_WIDTH);
    const needed = Math.max(measured.width, measured.height) + 28;
    const diameter = Math.max(
      MIN_ROOT_DIAMETER,
      Math.min(MAX_ROOT_DIAMETER, Math.ceil(needed))
    );
    return {
      width: diameter,
      height: diameter,
      lines: measured.lines,
    };
  }

  const font = type === "topic" ? TOPIC_FONT : SUBTOPIC_FONT;
  const measured = measureText(label, font, MAX_TEXT_WIDTH);
  const leftExtra = type === "topic" && hasIcon ? ICON_SPACE : 0;

  return {
    width: Math.max(72, Math.ceil(measured.width + H_PADDING * 2 + leftExtra)),
    height: Math.max(34, Math.ceil(measured.height + V_PADDING * 2)),
    lines: measured.lines,
  };
}

export async function measureAllNodes(
  nodes: Array<{ label: string; type: "root" | "topic" | "subtopic"; hasIcon?: boolean }>
): Promise<void> {
  await waitForFonts();
  for (const node of nodes) {
    calculateNodeDimensions(node.label, node.type, node.hasIcon);
  }
}
