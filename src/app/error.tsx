"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AlertTriangle, RotateCcw, Home } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Twiggy Genie UI error:", error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12">
      <div className="w-full rounded-3xl border border-[#E8E2D9] bg-white p-8 text-center shadow-[0_8px_30px_rgba(28,25,23,0.06)]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF1EB] text-[#E8531E]">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-xl font-extrabold tracking-tight text-[#1C1917]">
          Something went wrong in the kitchen
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#6B635B]">
          We hit an unexpected error while rendering this view. Your cart and
          safety guardrails are still intact.
        </p>
        {error?.digest && (
          <p className="mt-3 inline-block rounded-lg border border-[#E8E2D9] bg-[#FAF8F5] px-2.5 py-1 font-mono text-[11px] text-[#6B635B] tabular-nums">
            Ref: {error.digest}
          </p>
        )}
        <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#E8531E] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#CF4617] transition-colors cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
            Try Again
          </button>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-5 py-2.5 text-sm font-semibold text-[#1C1917] hover:bg-[#F2EDE5] transition-colors"
          >
            <Home className="h-4 w-4" />
            Back to Genie
          </Link>
        </div>
      </div>
    </div>
  );
}
