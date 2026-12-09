"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

function LibraryRedirect() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = searchParams.toString();

  useEffect(() => {
    router.replace(query ? `/reads?${query}` : "/reads");
  }, [query, router]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-[#FAFAF8] px-4 text-xs text-[#64748B]">
      Opening Reads…
    </div>
  );
}

export default function LibraryPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center bg-[#FAFAF8] px-4 text-xs text-[#64748B]">
          Opening Reads…
        </div>
      }
    >
      <LibraryRedirect />
    </Suspense>
  );
}
