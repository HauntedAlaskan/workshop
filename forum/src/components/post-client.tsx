"use client";

import { useEffect, useState, useTransition } from "react";
import { REACTIONS } from "@/lib/constants";
import { reactAction } from "@/app/forum-actions";
import { getMultiQuote, setMultiQuote } from "./editor";

export function ReactionBar({
  postId,
  csrf,
  initial,
  mine,
  canReact,
}: {
  postId: number;
  csrf: string;
  initial: { reaction: string; count: number }[];
  mine: string | null;
  canReact: boolean;
}) {
  const [counts, setCounts] = useState(() => Object.fromEntries(initial.map((r) => [r.reaction, r.count])) as Record<string, number>);
  const [my, setMy] = useState<string | null>(mine);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const react = (key: string) =>
    start(async () => {
      setErr(null);
      const res = await reactAction(csrf, postId, key);
      if (!res.ok) return setErr(res.error ?? "Error");
      setCounts((c) => {
        const next = { ...c };
        if (my) next[my] = Math.max(0, (next[my] ?? 1) - 1);
        if (res.mine) next[res.mine] = (next[res.mine] ?? 0) + 1;
        return next;
      });
      setMy(res.mine ?? null);
    });
  const shown = Object.entries(REACTIONS).filter(([k]) => (counts[k] ?? 0) > 0 || canReact);
  if (!shown.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1" aria-label="Reactions">
      {shown.map(([k, emoji]) => (
        <button
          key={k}
          type="button"
          disabled={!canReact || pending}
          onClick={() => react(k)}
          aria-pressed={my === k}
          title={k}
          className={`btn btn-sm ${my === k ? "border-[var(--accent)] bg-[var(--accent)]/15" : ""} ${(counts[k] ?? 0) === 0 ? "opacity-60" : ""}`}
        >
          {emoji} {counts[k] ? <span>{counts[k]}</span> : null}
        </button>
      ))}
      {err && <span role="alert" className="text-xs text-red-500">{err}</span>}
    </div>
  );
}

export function MultiQuoteButton({ postId }: { postId: number }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const update = () => setOn(getMultiQuote().includes(postId));
    update();
    window.addEventListener("multiquote", update);
    return () => window.removeEventListener("multiquote", update);
  }, [postId]);
  return (
    <button
      type="button"
      className={`btn btn-sm ${on ? "border-[var(--accent)]" : ""}`}
      aria-pressed={on}
      onClick={() => {
        const ids = getMultiQuote();
        setMultiQuote(on ? ids.filter((i) => i !== postId) : [...ids, postId]);
      }}
    >
      {on ? "✓ Multi-quote" : "+ Multi-quote"}
    </button>
  );
}
