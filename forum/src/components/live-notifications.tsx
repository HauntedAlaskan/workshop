"use client";

import { useEffect, useState } from "react";

type Push = { type: "notification"; text: string; link?: string } | { type: "count"; count: number };

/** Unread-notification badge kept live over a WebSocket to the user's NotificationHub Durable Object. */
export function LiveNotifications({ initial }: { initial: number }) {
  const [count, setCount] = useState(initial);
  const [toast, setToast] = useState<{ text: string; link?: string } | null>(null);
  useEffect(() => setCount(initial), [initial]);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let stopped = false;
    let retry = 1000;
    const connect = () => {
      if (stopped) return;
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${location.host}/ws/notifications`);
      ws.onopen = () => (retry = 1000);
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data) as Push;
          if (msg.type === "notification") {
            setCount((c) => c + 1);
            setToast({ text: msg.text, link: msg.link });
            setTimeout(() => setToast(null), 6000);
          } else if (msg.type === "count") setCount(msg.count);
        } catch {
          /* ignore */
        }
      };
      ws.onclose = () => {
        if (!stopped) setTimeout(connect, (retry = Math.min(retry * 2, 30000)));
      };
    };
    connect();
    return () => {
      stopped = true;
      ws?.close();
    };
  }, []);
  return (
    <>
      <a className="btn btn-sm" href="/notifications" aria-label={`Notifications (${count} unread)`}>
        🔔 {count > 0 && <span className="badge bg-[var(--accent)] text-white">{count}</span>}
      </a>
      {toast && (
        <span role="status" className="card fixed bottom-4 right-4 z-50 max-w-xs p-3 text-left text-sm shadow-lg">
          {toast.link ? (
            <a href={toast.link} className="link">
              {toast.text}
            </a>
          ) : (
            toast.text
          )}
        </span>
      )}
    </>
  );
}
