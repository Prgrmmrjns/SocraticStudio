"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { fetchGraph, type GraphResponse } from "@/lib/studioApi";
import { ThesisKnowledgeGraph } from "@/components/ThesisKnowledgeGraph";

function GraphContent() {
  const params = useSearchParams();
  const focus = params.get("focus");
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadGraph = useCallback(() => {
    setErr(null);
    fetchGraph()
      .then(setGraph)
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed to load graph"));
  }, []);

  useEffect(() => {
    loadGraph();
    window.addEventListener("socratic:workspace-changed", loadGraph);
    return () => window.removeEventListener("socratic:workspace-changed", loadGraph);
  }, [loadGraph]);

  return (
    <div className="relative h-[calc(100vh-3.1rem)] w-full overflow-hidden bg-[#FAFAF8]">
      {err && (
        <div className="absolute left-1/2 top-4 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-red-200 bg-white/95 px-4 py-2 text-xs text-red-700 shadow-md backdrop-blur-md">
          <span>{err}</span>
          <button
            type="button"
            onClick={loadGraph}
            className="rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-medium text-white transition hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      {graph ? (
        <ThesisKnowledgeGraph
          graph={graph}
          initialFocus={focus}
          onGraphRefresh={setGraph}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <div className="flex items-center gap-2.5 rounded-full border border-[#E2E8F0] bg-white/90 px-4 py-2 text-xs text-[#64748B] shadow-sm backdrop-blur-md">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#1E3A5F]" />
            Loading knowledge graph…
          </div>
        </div>
      )}
    </div>
  );
}

export default function GraphPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[calc(100vh-3.1rem)] w-full items-center justify-center bg-[#FAFAF8] text-xs text-[#64748B]">
          Loading…
        </div>
      }
    >
      <GraphContent />
    </Suspense>
  );
}
