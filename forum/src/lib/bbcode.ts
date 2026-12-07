/**
 * BBCode → HTML. The source is parsed into a tree and HTML is generated from the tree, so every
 * byte of user text is escaped and only whitelisted tags/attributes are ever emitted. Unknown or
 * unbalanced tags are rendered as literal text. URLs, colors and sizes are validated against
 * strict allow-lists before being placed in attributes.
 */

export const BBCODE_TAGS = ["b", "i", "u", "s", "url", "img", "quote", "code", "spoiler", "hide", "size", "color", "list", "*"] as const;
type TagName = (typeof BBCODE_TAGS)[number];
const KNOWN = new Set<string>(BBCODE_TAGS);

export type BBNode = { type: "text"; text: string } | { type: "tag"; name: TagName; arg: string | null; children: BBNode[]; openRaw: string; closed: boolean };

const TOKEN_RE = /\[(\/?)([a-z]+|\*)(?:=([^\]\n]{0,256}))?\]/gi;
const MAX_DEPTH = 40;

/* ─────────────── Parsing ─────────────── */

export function parseBBCode(src: string): BBNode[] {
  const root: BBNode & { type: "tag" } = { type: "tag", name: "b", arg: null, children: [], openRaw: "", closed: true };
  const stack: (BBNode & { type: "tag" })[] = [root];
  const top = () => stack[stack.length - 1];
  const pushText = (text: string) => {
    if (!text) return;
    const kids = top().children;
    const last = kids[kids.length - 1];
    if (last && last.type === "text") last.text += text;
    else kids.push({ type: "text", text });
  };

  let pos = 0;
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(src))) {
    const [raw, slash, rawName, arg] = m;
    const name = rawName.toLowerCase();
    pushText(src.slice(pos, m.index));
    pos = m.index + raw.length;

    if (!KNOWN.has(name)) {
      pushText(raw);
      continue;
    }

    if (!slash && name === "code") {
      // Code blocks are opaque: take everything up to the next [/code] verbatim.
      const close = src.toLowerCase().indexOf("[/code]", pos);
      if (close === -1) {
        pushText(raw);
        continue;
      }
      top().children.push({ type: "tag", name: "code", arg: arg ?? null, children: [{ type: "text", text: src.slice(pos, close) }], openRaw: raw, closed: true });
      pos = close + "[/code]".length;
      TOKEN_RE.lastIndex = pos;
      continue;
    }

    if (name === "*") {
      if (slash) {
        pushText(raw);
        continue;
      }
      // [*] starts a list item: close the previous item, must be directly inside a [list].
      if (top().name === "*" && top() !== root) {
        top().closed = true;
        stack.pop();
      }
      if (top().name !== "list" || top() === root) {
        pushText(raw);
        continue;
      }
      const item: BBNode & { type: "tag" } = { type: "tag", name: "*", arg: null, children: [], openRaw: raw, closed: false };
      top().children.push(item);
      stack.push(item);
      continue;
    }

    if (!slash) {
      if (stack.length > MAX_DEPTH) {
        pushText(raw);
        continue;
      }
      const node: BBNode & { type: "tag" } = { type: "tag", name: name as TagName, arg: arg ?? null, children: [], openRaw: raw, closed: false };
      top().children.push(node);
      stack.push(node);
      continue;
    }

    // Closing tag: close the nearest matching open tag (implicitly closing list items in between).
    let idx = -1;
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i].name === name) {
        idx = i;
        break;
      }
    }
    const crossesNonItem = idx > 0 && stack.slice(idx + 1).some((n) => n.name !== "*");
    if (idx <= 0 || crossesNonItem) {
      pushText(raw);
      continue;
    }
    while (stack.length > idx) {
      const n = stack.pop()!;
      n.closed = true;
    }
  }
  pushText(src.slice(pos));

  // Unclosed tags degrade to literal text (except list items, which close with their list).
  const unwrap = (nodes: BBNode[]): BBNode[] => {
    const out: BBNode[] = [];
    const push = (n: BBNode) => {
      const last = out[out.length - 1];
      if (n.type === "text" && last?.type === "text") last.text += n.text;
      else out.push(n);
    };
    for (const n of nodes) {
      if (n.type === "text") push({ ...n });
      else if (!n.closed && n.name !== "*") {
        push({ type: "text", text: n.openRaw });
        for (const c of unwrap(n.children)) push(c);
      } else push({ ...n, children: n.name === "code" ? n.children : unwrap(n.children) });
    }
    return out;
  };
  return unwrap(root.children);
}

/* ─────────────── Helpers ─────────────── */

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const NAMED_COLORS = new Set([
  "red", "green", "blue", "yellow", "orange", "purple", "pink", "black", "white", "gray", "grey", "brown", "cyan", "magenta",
  "lime", "navy", "teal", "maroon", "olive", "silver", "gold", "violet", "indigo", "crimson", "coral", "salmon", "turquoise",
]);

export function safeColor(c: string | null): string | null {
  if (!c) return null;
  const v = c.trim().toLowerCase();
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/.test(v)) return v;
  return NAMED_COLORS.has(v) ? v : null;
}

/** Only absolute http(s)/mailto URLs or site-relative paths; no whitespace, quotes or angle brackets. */
export function safeUrl(u: string | null): string | null {
  if (!u) return null;
  let v = u.trim();
  if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
  if (v.length > 2000 || /[\s"'<>`\\\u0000-\u001f]/.test(v)) return null;
  if (/^https?:\/\/[^/]/i.test(v)) return v;
  if (/^mailto:[^@]+@[^@]+$/i.test(v)) return v;
  if (/^\/(?!\/)/.test(v)) return v;
  if (/^www\.[a-z0-9-]+\./i.test(v)) return `https://${v}`;
  return null;
}

export function safeImageUrl(u: string): string | null {
  const v = u.trim();
  if (v.length > 2000 || /[\s"'<>`\\\u0000-\u001f]/.test(v)) return null;
  if (/^https:\/\/[^/]/i.test(v)) return v;
  if (/^\/files\/[A-Za-z0-9/_.-]+$/.test(v) && !v.includes("..")) return v;
  return null;
}

export function parseQuoteArg(arg: string | null): { name: string | null; pid: number | null } {
  if (!arg) return { name: null, pid: null };
  let a = arg.trim();
  let pid: number | null = null;
  const pidMatch = a.match(/\s+pid=['"]?(\d{1,12})['"]?\s*$/i) ?? a.match(/;(\d{1,12})\s*$/);
  if (pidMatch) {
    pid = Number(pidMatch[1]);
    a = a.slice(0, pidMatch.index).trim();
  }
  if ((a.startsWith('"') && a.endsWith('"')) || (a.startsWith("'") && a.endsWith("'"))) a = a.slice(1, -1);
  a = a.slice(0, 50).trim();
  return { name: a || null, pid };
}

function textOf(nodes: BBNode[]): string {
  return nodes.map((n) => (n.type === "text" ? n.text : n.openRaw + textOf(n.children) + (n.closed ? `[/${n.name}]` : ""))).join("");
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`\[\]]+[^\s<>"'`\[\].,;:!?)]/gi;
const MENTION_RE = /(^|[\s(])@([A-Za-z0-9][A-Za-z0-9_.-]{0,21}[A-Za-z0-9_])(?=$|[\s.,;:!?)])/g;

/* ─────────────── Rendering ─────────────── */

export interface RenderOptions {
  /** Whether [hide] content is shown to this viewer. If false, hidden content is never emitted. */
  canSeeHidden: boolean;
  /** Tags rendered as literal text (e.g. signatures disallow quote/hide/spoiler). */
  disallow?: TagName[];
  /** Turn @username into profile links. */
  mentions?: boolean;
  maxQuoteDepth?: number;
}

interface RenderState {
  inLink: boolean;
  quoteDepth: number;
}

function renderText(text: string, opts: RenderOptions, st: RenderState): string {
  const linkify = (s: string) => {
    if (st.inLink) return escapeHtml(s);
    let out = "";
    let last = 0;
    URL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = URL_RE.exec(s))) {
      out += mention(s.slice(last, m.index));
      const href = safeUrl(m[0]);
      out += href ? `<a href="${escapeHtml(href)}" rel="nofollow ugc noopener noreferrer" target="_blank">${escapeHtml(m[0])}</a>` : escapeHtml(m[0]);
      last = m.index + m[0].length;
    }
    return out + mention(s.slice(last));
  };
  const mention = (s: string) => {
    if (!opts.mentions || st.inLink) return escapeHtml(s);
    let out = "";
    let last = 0;
    MENTION_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = MENTION_RE.exec(s))) {
      const start = m.index + m[1].length;
      out += escapeHtml(s.slice(last, start));
      out += `<a class="mention" href="/u/${encodeURIComponent(m[2])}">@${escapeHtml(m[2])}</a>`;
      last = start + 1 + m[2].length;
    }
    return out + escapeHtml(s.slice(last));
  };
  return linkify(text).replace(/\r?\n/g, "<br>");
}

function trimBlock(nodes: BBNode[]): BBNode[] {
  if (!nodes.length) return nodes;
  const out = [...nodes];
  const first = out[0];
  if (first.type === "text") out[0] = { type: "text", text: first.text.replace(/^\r?\n/, "") };
  const last = out[out.length - 1];
  if (last.type === "text") out[out.length - 1] = { type: "text", text: last.text.replace(/\r?\n$/, "") };
  return out;
}

function renderNodes(nodes: BBNode[], opts: RenderOptions, st: RenderState): string {
  return nodes.map((n) => renderNode(n, opts, st)).join("");
}

function literal(n: BBNode & { type: "tag" }, opts: RenderOptions, st: RenderState) {
  return escapeHtml(n.openRaw) + renderNodes(n.children, opts, st) + (n.closed && n.name !== "*" ? escapeHtml(`[/${n.name}]`) : "");
}

function renderNode(n: BBNode, opts: RenderOptions, st: RenderState): string {
  if (n.type === "text") return renderText(n.text, opts, st);
  if (opts.disallow?.includes(n.name)) {
    if (n.name === "hide") return ""; // never leak hidden content through a disallowed context
    return literal(n, opts, st);
  }
  const inner = () => renderNodes(n.children, opts, st);
  switch (n.name) {
    case "b":
      return `<strong>${inner()}</strong>`;
    case "i":
      return `<em>${inner()}</em>`;
    case "u":
      return `<u>${inner()}</u>`;
    case "s":
      return `<s>${inner()}</s>`;
    case "url": {
      const href = safeUrl(n.arg ?? textOf(n.children));
      if (!href || st.inLink) return literal(n, opts, st);
      const body = renderNodes(n.children, opts, { ...st, inLink: true });
      return `<a href="${escapeHtml(href)}" rel="nofollow ugc noopener noreferrer" target="_blank">${body || escapeHtml(href)}</a>`;
    }
    case "img": {
      const src = safeImageUrl(textOf(n.children));
      if (!src) return literal(n, opts, st);
      return `<img src="${escapeHtml(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
    }
    case "quote": {
      const maxDepth = opts.maxQuoteDepth ?? 4;
      if (st.quoteDepth >= maxDepth) return `<blockquote><cite>…</cite></blockquote>`;
      const { name, pid } = parseQuoteArg(n.arg);
      let cite = "";
      if (name) {
        const who = `${escapeHtml(name)} wrote:`;
        cite = pid ? `<cite><a href="/post/${pid}">${who}</a></cite>` : `<cite>${who}</cite>`;
      } else cite = "<cite>Quote:</cite>";
      return `<blockquote>${cite}${renderNodes(trimBlock(n.children), opts, { ...st, quoteDepth: st.quoteDepth + 1 })}</blockquote>`;
    }
    case "code": {
      const code = textOf(n.children).replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      return `<pre><code>${escapeHtml(code)}</code></pre>`;
    }
    case "spoiler": {
      const title = n.arg ? escapeHtml(n.arg.replace(/^["']|["']$/g, "").slice(0, 100)) : "Spoiler";
      return `<details class="spoiler"><summary>${title}</summary>${renderNodes(trimBlock(n.children), opts, st)}</details>`;
    }
    case "hide":
      if (!opts.canSeeHidden) return `<div class="hide-locked" role="note">🔒 Hidden content — reply to this thread to see it.</div>`;
      return `<div class="hide-box"><div class="text-xs muted mb-1">🔓 Hidden content (visible because you replied)</div>${renderNodes(trimBlock(n.children), opts, st)}</div>`;
    case "size": {
      const size = Number(n.arg);
      if (!Number.isInteger(size) || size < 1 || size > 7) return inner();
      return `<span class="size-${size}">${inner()}</span>`;
    }
    case "color": {
      const c = safeColor(n.arg);
      if (!c) return inner();
      return `<span style="color:${c}">${inner()}</span>`;
    }
    case "list": {
      const ordered = n.arg === "1" || n.arg === "a" || n.arg === "A" || n.arg === "i";
      const items = n.children
        .map((c) => {
          if (c.type === "tag" && c.name === "*") return `<li>${renderNodes(trimBlock(c.children), opts, st).replace(/(<br>)+$/, "")}</li>`;
          if (c.type === "text" && !c.text.trim()) return "";
          return `<li>${renderNode(c, opts, st)}</li>`;
        })
        .join("");
      const typeAttr = ordered && n.arg !== "1" ? ` type="${escapeHtml(n.arg!)}"` : "";
      return ordered ? `<ol${typeAttr}>${items}</ol>` : `<ul>${items}</ul>`;
    }
    case "*":
      return `<li>${inner()}</li>`;
  }
}

export function renderBBCode(src: string, opts: RenderOptions): string {
  return renderNodes(parseBBCode(src), opts, { inLink: false, quoteDepth: 0 });
}

/* ─────────────── Source transforms & analysis ─────────────── */

function toSource(nodes: BBNode[], drop: (n: BBNode & { type: "tag" }) => boolean): string {
  return nodes
    .map((n) => {
      if (n.type === "text") return n.text;
      if (drop(n)) return "";
      if (n.name === "code") return `${n.openRaw}${textOf(n.children)}[/code]`;
      return n.openRaw + toSource(n.children, drop) + (n.closed && n.name !== "*" ? `[/${n.name}]` : "");
    })
    .join("");
}

/** Removes every [hide] block (and its content). Used when quoting and for search/snippets. */
export function removeHidden(src: string): string {
  return toSource(parseBBCode(src), (n) => n.name === "hide");
}

/** Removes nested quotes so a quote only carries the quoted post's own words. */
export function removeQuotes(src: string): string {
  return toSource(parseBBCode(src), (n) => n.name === "quote");
}

export function hasHidden(src: string): boolean {
  const walk = (nodes: BBNode[]): boolean => nodes.some((n) => n.type === "tag" && (n.name === "hide" || walk(n.children)));
  return walk(parseBBCode(src));
}

/** Plain text for search indexing, snippets and emails. Hidden blocks are always removed. */
export function toPlainText(src: string, opts: { keepQuotes?: boolean } = {}): string {
  const walk = (nodes: BBNode[]): string =>
    nodes
      .map((n) => {
        if (n.type === "text") return n.text;
        if (n.name === "hide") return " ";
        if (n.name === "quote" && !opts.keepQuotes) return " ";
        if (n.name === "img") return " ";
        if (n.name === "code") return " " + textOf(n.children) + " ";
        if (n.name === "*") return " " + walk(n.children);
        return walk(n.children);
      })
      .join("");
  return walk(parseBBCode(src)).replace(/\s+/g, " ").trim();
}

/** @usernames outside quotes and code. */
export function extractMentions(src: string): string[] {
  const names = new Set<string>();
  const walk = (nodes: BBNode[], inLink: boolean) => {
    for (const n of nodes) {
      if (n.type === "text") {
        if (inLink) continue;
        MENTION_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = MENTION_RE.exec(n.text))) names.add(m[2].toLowerCase());
      } else if (n.name !== "quote" && n.name !== "code") walk(n.children, inLink || n.name === "url");
    }
  };
  walk(parseBBCode(src), false);
  return [...names].slice(0, 20);
}

/** Post ids referenced by top-level [quote=... pid=N] tags. */
export function extractQuotedPostIds(src: string): number[] {
  const ids = new Set<number>();
  for (const n of parseBBCode(src)) {
    if (n.type === "tag" && n.name === "quote") {
      const { pid } = parseQuoteArg(n.arg);
      if (pid) ids.add(pid);
    }
  }
  return [...ids].slice(0, 20);
}

/** Counts links and images (for new-account link limits). */
export function countLinks(src: string): number {
  let count = 0;
  const walk = (nodes: BBNode[], inLink: boolean) => {
    for (const n of nodes) {
      if (n.type === "text") {
        if (!inLink) count += (n.text.match(URL_RE) ?? []).length;
      } else if (n.name === "url" || n.name === "img") {
        count++;
        walk(n.children, true);
      } else if (n.name !== "code") walk(n.children, inLink);
    }
  };
  walk(parseBBCode(src), false);
  return count;
}

/** Builds a [quote] block for replying to a post. Hidden blocks and nested quotes are removed. */
export function buildQuote(username: string, postId: number, content: string): string {
  const safeName = username.replace(/["\]\[]/g, "");
  const body = removeQuotes(removeHidden(content)).trim();
  return `[quote="${safeName}" pid=${postId}]\n${body}\n[/quote]\n`;
}
