import { DurableObject } from "cloudflare:workers";

/**
 * Shared fan-out logic for WebSocket hubs using the Hibernation API: sockets survive DO eviction,
 * so idle connections cost nothing. Clients never send content through the socket; all writes go
 * through authenticated, CSRF-protected HTTP endpoints, which then call `/broadcast` on the hub.
 */
abstract class Hub extends DurableObject<CloudflareEnv> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const meta = { userId: Number(request.headers.get("x-user-id") ?? 0) };
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(meta);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/broadcast" && request.method === "POST") {
      const body = await request.text();
      let sent = 0;
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.send(body);
          sent++;
        } catch {
          /* socket closing */
        }
      }
      return Response.json({ sent });
    }
    if (url.pathname === "/count") return Response.json({ connections: this.ctx.getWebSockets().length });
    return new Response("Not found", { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (message === "ping") ws.send("pong");
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code, "closing");
    } catch {
      /* already closed */
    }
  }

  async webSocketError(ws: WebSocket) {
    try {
      ws.close(1011, "error");
    } catch {
      /* ignore */
    }
  }
}

/** Single global room for the index-page shoutbox. */
export class ShoutboxRoom extends Hub {}

/** One instance per user (`idFromName("user:<id>")`) for live notification pushes. */
export class NotificationHub extends Hub {}
