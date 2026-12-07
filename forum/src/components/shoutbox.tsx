"use client";

import { useEffect, useRef, useState } from "react";
import type { ShoutView } from "@/server/services/shoutbox";
import { effectClass } from "@/lib/effects";
import { groupColorStyle } from "./user";
import { Time } from "./time";

type Msg = { type: "shout"; shout: ShoutView } | { type: "delete"; id: number };

/** Real-time shoutbox over a WebSocket to the ShoutboxRoom Durable Object; falls back to polling. */
export function Shoutbox({
  csrf,
  initial,
  canShout,
  canModerate,
  maxLength,
  slowMode,
}: {
  csrf: string;
  initial: ShoutView[];
  canShout: boolean;
  canModerate: boolean;
  maxLength: number;
  slowMode: number;
}) {
  const [items, setItems] = useState<ShoutView[]>(initial);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLOListElement>(null);

  const add = (s: ShoutView) => setItems((cur) => (cur.some((x) => x.id === s.id) ? cur : [...cur, s].slice(-100)));

  useEffect(() => {
    let ws: WebSocket | null = null;
    let stopped = false;
    let retry = 1000;
    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (poll) return;
      poll = setInterval(async () => {
        const res = await fetch("/api/shoutbox").catch(() => null);
        if (res?.ok) setItems(((await res.json()) as { shouts: ShoutView[] }).shouts);
      }, 15000);
    };
    const connect = () => {
      if (stopped) return;
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${location.host}/ws/shoutbox`);
      ws.onopen = () => {
        retry = 1000;
        setLive(true);
        if (poll) clearInterval(poll), (poll = null);
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data) as Msg;
          if (msg.type === "shout") add(msg.shout);
          else if (msg.type === "delete") setItems((cur) => cur.filter((s) => s.id !== msg.id));
        } catch {
          /* ignore */
        }
      };
      ws.onclose = () => {
        setLive(false);
        startPolling();
        if (!stopped) setTimeout(connect, (retry = Math.min(retry * 2, 60000)));
      };
    };
    connect();
    const ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 30000);
    return () => {
      stopped = true;
      clearInterval(ping);
      if (poll) clearInterval(poll);
      ws?.close();
    };
  }, []);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [items.length]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/shoutbox", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify({ content: text }),
      });
      const json = (await res.json()) as { shout?: ShoutView; error?: string };
      if (!res.ok || !json.shout) throw new Error(json.error ?? "Could not send");
      add(json.shout);
      setText("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const remove = async (id: number) => {
    if (!confirm("Delete this shout?")) return;
    const res = await fetch(`/api/shoutbox?id=${id}`, { method: "DELETE", headers: { "x-csrf-token": csrf } });
    if (res.ok) setItems((cur) => cur.filter((s) => s.id !== id));
  };

  return (
    <section className="card" aria-labelledby="shoutbox-h">
      <div className="card-head flex items-center justify-between">
        <h2 id="shoutbox-h">Shoutbox</h2>
        <span className="text-xs font-normal muted" aria-live="polite">
          {live ? "● live" : "○ connecting..."}
          {slowMode > 0 ? ` · slow mode ${slowMode}s` : ""}
        </span>
      </div>
      <ol ref={list} className="max-h-64 space-y-1 overflow-y-auto p-3 text-sm" aria-live="polite" aria-label="Shouts" data-testid="shouts">
        {items.length === 0 && <li className="muted">No shouts yet. Say hi!</li>}
        {items.map((s) => (
          <li key={s.id} className="group flex gap-2">
            <span className="muted shrink-0 text-xs leading-6">
              <Time ts={s.createdAt} />
            </span>
            <span className="min-w-0">
              <a href={`/user/${s.userId}`} className={`${s.bold ? "font-bold" : "font-semibold"} ${s.italic ? "italic" : ""} ${effectClass(s.effect)} hover:underline`} style={groupColorStyle(s.color)} data-text={s.username}>
                {s.username}
              </a>
              : <span className="bbcode" dangerouslySetInnerHTML={{ __html: s.html }} />
            </span>
            {canModerate && (
              <button type="button" className="ml-auto text-xs text-red-500 opacity-60 hover:opacity-100" onClick={() => remove(s.id)} aria-label={`Delete shout by ${s.username}`}>
                ✕
              </button>
            )}
          </li>
        ))}
      </ol>
      {canShout ? (
        <form onSubmit={send} className="flex gap-2 border-t border-[var(--border)] p-2">
          <label htmlFor="shout-input" className="sr-only">
            Shout
          </label>
          <input id="shout-input" className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={maxLength} placeholder="Say something..." autoComplete="off" />
          <button className="btn btn-primary" disabled={sending}>
            Shout
          </button>
        </form>
      ) : (
        <p className="muted border-t border-[var(--border)] p-2 text-xs">Log in with a verified account to shout.</p>
      )}
      {error && (
        <p role="alert" className="px-3 pb-2 text-xs text-red-500">
          {error}
        </p>
      )}
    </section>
  );
}
