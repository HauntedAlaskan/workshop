"use client";

import { useEffect, useState } from "react";

function relative(ts: number, now: number) {
  const s = Math.round((now - ts) / 1000);
  if (s < -45) {
    const f = -s;
    if (f < 3600) return `in ${Math.round(f / 60)} min`;
    if (f < 86400) return `in ${Math.round(f / 3600)} h`;
    if (f < 7 * 86400) return `in ${Math.round(f / 86400)} d`;
    return null;
  }
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)} d ago`;
  return null;
}

/** Renders a timestamp in the viewer's timezone (falls back to UTC on the server). */
export function Time({ ts, mode = "auto" }: { ts: number | null | undefined; mode?: "auto" | "date" | "full" }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => setNow(Date.now()), []);
  if (!ts) return <span className="muted">-</span>;
  const d = new Date(ts);
  const iso = d.toISOString();
  let text: string;
  if (now === null) text = iso.slice(0, 16).replace("T", " ") + " UTC";
  else if (mode === "date") text = d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  else if (mode === "full") text = d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  else text = relative(ts, now) ?? d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <time dateTime={iso} title={iso} suppressHydrationWarning>
      {text}
    </time>
  );
}
