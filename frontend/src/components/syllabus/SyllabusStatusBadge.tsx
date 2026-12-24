import { CheckCircle2, Loader2, AlertTriangle } from "lucide-react";
import type { ExtractionStatus } from "@/lib/types";
import { statusBadgeClass, statusLabel } from "@/components/syllabus/shared";
import { cn } from "@/lib/utils";

export function SyllabusStatusBadge({
  status,
  className,
}: {
  status: ExtractionStatus;
  className?: string;
}) {
  const Icon =
    status === "processing" ? Loader2 : status === "failed" ? AlertTriangle : CheckCircle2;
  return (
    <span
      data-testid="syllabus-status"
      data-status={status}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
        statusBadgeClass(status),
        className,
      )}
    >
      <Icon
        className={cn("size-3.5", status === "processing" && "animate-spin motion-reduce:animate-none")}
        aria-hidden
      />
      {statusLabel(status)}
    </span>
  );
}
