import { Loader2 } from "lucide-react";
import { Suspense } from "react";
import { PaperWorkspace } from "@/components/PaperWorkspace";

function PaperFallback() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="paper-sheet flex min-h-[420px] flex-col items-center justify-center rounded-2xl p-8 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-orange-100 text-ember">
          <Loader2 className="h-7 w-7 animate-spin" />
        </span>
        <h1 className="mt-4 font-serif text-2xl font-bold text-stone-900">
          Opening your examination paper
        </h1>
        <p className="mt-2 text-sm text-stone-500">
          Fetching saved questions and generation status…
        </p>
      </div>
    </div>
  );
}

export default function PaperPage() {
  return (
    <Suspense fallback={<PaperFallback />}>
      <PaperWorkspace />
    </Suspense>
  );
}
