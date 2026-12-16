"use client";

import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import type { RefObject } from "react";

const PdfViewerClient = dynamic(() => import("./PdfViewerClient"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" />
      Loading the PDF viewer…
    </div>
  ),
});

export interface PdfViewerControls {
  goToPage: (page: number) => void;
}

export interface PdfViewerProps {
  documentId: string;
  title: string;
  controllerRef?: RefObject<PdfViewerControls | null>;
  onPageCountChange?: (pageCount: number) => void;
}

export function PdfViewer(props: PdfViewerProps) {
  return <PdfViewerClient {...props} />;
}
