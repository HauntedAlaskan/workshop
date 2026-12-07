"use client";

import { useEffect } from "react";

/** Marks the document as hydrated (used by E2E tests to avoid racing React). */
export function HydrationMarker() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "1";
  }, []);
  return null;
}
