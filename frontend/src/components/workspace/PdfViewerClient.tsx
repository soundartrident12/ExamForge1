"use client";

import {
  ChevronLeft,
  ChevronRight,
  FileWarning,
  Loader2,
  Maximize2,
  Minimize2,
  MoveHorizontal,
  RotateCw,
  Scan,
  StretchHorizontal,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import { documentFileUrl } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { PdfViewerProps } from "./PdfViewer";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

type FitMode = "custom" | "width" | "page";

interface Size {
  width: number;
  height: number;
}

export default function PdfViewerClient({
  documentId,
  title,
  controllerRef,
  onPageCountChange,
}: PdfViewerProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [baseSize, setBaseSize] = useState<Size | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState<FitMode>("width");
  const [pageReady, setPageReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setViewport({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    function onFullscreenChange() {
      setFullscreen(document.fullscreenElement === shellRef.current);
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = {
      goToPage: (page: number) => {
        const target = numPages
          ? Math.min(Math.max(1, Math.round(page)), numPages)
          : Math.max(1, Math.round(page));
        setPageNumber(target);
        setPageInput(String(target));
        setPageReady(false);
        scrollRef.current?.scrollTo({ top: 0, left: 0 });
      },
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, numPages]);

  const fitWidthScale = useMemo(() => {
    if (!baseSize || viewport.width <= 0) return 1;
    return Math.max(0.2, (viewport.width - 32) / baseSize.width);
  }, [baseSize, viewport.width]);

  const fitPageScale = useMemo(() => {
    if (!baseSize || viewport.width <= 0 || viewport.height <= 0) return 1;
    return Math.max(
      0.2,
      Math.min(
        (viewport.width - 32) / baseSize.width,
        (viewport.height - 32) / baseSize.height,
      ),
    );
  }, [baseSize, viewport.width, viewport.height]);

  const scale =
    fitMode === "width"
      ? fitWidthScale
      : fitMode === "page"
        ? fitPageScale
        : zoom;

  const renderWidth = baseSize
    ? Math.max(120, Math.round(baseSize.width * scale))
    : viewport.width > 0
      ? Math.max(120, Math.round(viewport.width - 32))
      : undefined;

  const file = useMemo(
    () => ({ url: documentFileUrl(documentId), withCredentials: true }),
    [documentId],
  );

  const documentOptions = useMemo(
    () => ({
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      wasmUrl: "/pdfjs/wasm/",
      iccUrl: "/pdfjs/iccs/",
      withCredentials: true,
    }),
    [],
  );

  function goToPage(value: number) {
    if (!numPages) return;
    const next = Math.min(Math.max(1, Math.round(value)), numPages);
    setPageNumber(next);
    setPageInput(String(next));
    setPageReady(false);
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
  }

  function applyPageInput() {
    const value = Number.parseInt(pageInput, 10);
    if (Number.isFinite(value)) goToPage(value);
    else setPageInput(String(pageNumber));
  }

  function zoomBy(factor: number) {
    const currentScale =
      fitMode === "width" ? fitWidthScale : fitMode === "page" ? fitPageScale : zoom;
    const next = Math.min(3, Math.max(0.3, currentScale * factor));
    setFitMode("custom");
    setZoom(next);
  }

  function selectFit(mode: FitMode) {
    setFitMode(mode);
    if (mode === "custom") setZoom(scale);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === shellRef.current) {
        await document.exitFullscreen();
      } else if (shellRef.current?.requestFullscreen) {
        await shellRef.current.requestFullscreen();
      }
    } catch {
      // The browser declined fullscreen (permissions or unsupported element).
    }
  }

  const percentage = Math.round(scale * 100);

  return (
    <div
      ref={shellRef}
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-col bg-muted/40",
        fullscreen && "bg-white",
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-white px-2 py-1.5">
        <button
          type="button"
          onClick={() => goToPage(pageNumber - 1)}
          disabled={pageNumber <= 1}
          className="grid size-8 place-items-center rounded-md border border-transparent text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
          aria-label="Previous page"
        >
          <ChevronLeft className="size-4" />
        </button>
        <form
          className="flex items-center gap-1 text-xs text-muted-foreground"
          onSubmit={(event) => {
            event.preventDefault();
            applyPageInput();
          }}
        >
          <input
            aria-label="Page number"
            inputMode="numeric"
            value={pageInput}
            onChange={(event) => setPageInput(event.target.value)}
            onBlur={applyPageInput}
            className="h-8 w-11 rounded-md border border-input bg-background px-1 text-center text-xs font-semibold tabular-nums text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
          />
          <span className="tabular-nums">/ {numPages || "—"}</span>
        </form>
        <button
          type="button"
          onClick={() => goToPage(pageNumber + 1)}
          disabled={!numPages || pageNumber >= numPages}
          className="grid size-8 place-items-center rounded-md border border-transparent text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
          aria-label="Next page"
        >
          <ChevronRight className="size-4" />
        </button>

        <span className="mx-1 hidden h-5 w-px bg-border sm:block" />

        <button
          type="button"
          onClick={() => zoomBy(1 / 1.15)}
          className="grid size-8 place-items-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
          aria-label="Zoom out"
        >
          <ZoomOut className="size-4" />
        </button>
        <span className="w-10 text-center text-[11px] font-semibold tabular-nums text-muted-foreground">
          {percentage}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(1.15)}
          className="grid size-8 place-items-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
          aria-label="Zoom in"
        >
          <ZoomIn className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => selectFit("width")}
          aria-pressed={fitMode === "width"}
          title="Fit width"
          className={cn(
            "grid size-8 place-items-center rounded-md transition",
            fitMode === "width"
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <StretchHorizontal className="size-4" />
          <span className="sr-only">Fit width</span>
        </button>
        <button
          type="button"
          onClick={() => selectFit("page")}
          aria-pressed={fitMode === "page"}
          title="Fit page"
          className={cn(
            "grid size-8 place-items-center rounded-md transition",
            fitMode === "page"
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <Scan className="size-4" />
          <span className="sr-only">Fit page</span>
        </button>

        <div className="ml-auto flex items-center gap-1">
          <span className="hidden max-w-48 truncate text-[11px] text-muted-foreground md:block">
            {title}
          </span>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="grid size-8 place-items-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
            aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
          >
            {fullscreen ? (
              <Minimize2 className="size-4" />
            ) : (
              <Maximize2 className="size-4" />
            )}
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-auto overscroll-contain bg-muted/50"
      >
        {loadError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <span className="grid size-11 place-items-center rounded-full bg-destructive/10 text-destructive">
              <FileWarning className="size-5" />
            </span>
            <div>
              <p className="text-sm font-semibold text-foreground">
                This PDF could not be opened
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                {loadError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoadError(null);
                setNumPages(0);
                setPageReady(false);
                setRetryKey((value) => value + 1);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-accent"
            >
              <RotateCw className="size-3.5" />
              Try again
            </button>
          </div>
        ) : (
          <Document
            key={retryKey}
            file={file}
            options={documentOptions}
            suspense={false}
            onLoadSuccess={(pdf) => {
              setNumPages(pdf.numPages);
              setLoadError(null);
              onPageCountChange?.(pdf.numPages);
            }}
            onLoadError={(error) => {
              setLoadError(
                error?.message ||
                  "The original file could not be loaded. It may have been removed from storage.",
              );
            }}
            loading={
              <div className="flex h-full items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Loading the original PDF…
              </div>
            }
            error={null}
            noData={null}
          >
            {numPages > 0 ? (
              <div className="relative mx-auto w-max min-w-full p-4">
                {!pageReady ? (
                  <div className="absolute inset-0 z-10 flex items-center justify-center">
                    <div className="flex items-center gap-2 rounded-md border border-border bg-white/95 px-3 py-2 text-xs text-muted-foreground shadow-sm">
                      <Loader2 className="size-3.5 animate-spin" />
                      Rendering page {pageNumber}…
                    </div>
                  </div>
                ) : null}
                <div className="mx-auto w-max shadow-[0_18px_50px_-24px_rgba(0,0,0,0.45)]">
                  <Page
                    pageNumber={pageNumber}
                    width={renderWidth}
                    renderAnnotationLayer={false}
                    renderTextLayer
                    loading={null}
                    onLoadSuccess={(page) => {
                      const base = page.getViewport({ scale: 1 });
                      setBaseSize({ width: base.width, height: base.height });
                    }}
                    onRenderSuccess={() => {
                      setPageReady(true);
                    }}
                    onLoadError={() => {
                      setPageReady(true);
                    }}
                    onRenderError={() => {
                      setPageReady(true);
                    }}
                  />
                </div>
              </div>
            ) : null}
          </Document>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-border bg-white px-3 py-1 text-[10px] text-muted-foreground">
        <MoveHorizontal className="size-3" />
        <span>Scroll to pan when zoomed. Text stays selectable.</span>
        <span className="ml-auto hidden tabular-nums sm:block">
          Page {pageNumber} of {numPages || "—"}
        </span>
      </div>
    </div>
  );
}
