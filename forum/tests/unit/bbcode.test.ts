import { describe, expect, it } from "vitest";
import {
  buildQuote,
  countLinks,
  extractMentions,
  extractQuotedPostIds,
  hasHidden,
  removeHidden,
  renderBBCode,
  safeUrl,
  toPlainText,
} from "@/lib/bbcode";

const r = (s: string, canSeeHidden = true) => renderBBCode(s, { canSeeHidden, mentions: true });

/**
 * Rendered HTML must only contain whitelisted tags and attributes. All user text is escaped, so
 * every literal "<" in the output starts a tag that the renderer itself emitted.
 */
const TAGS = new Set(["strong", "em", "u", "s", "a", "img", "blockquote", "cite", "pre", "code", "details", "summary", "div", "span", "ul", "ol", "li", "br"]);
const ATTRS = new Set(["href", "src", "alt", "loading", "referrerpolicy", "rel", "target", "class", "style", "type", "role"]);
function assertSafe(html: string) {
  const tagRe = /<\/?([a-zA-Z0-9]+)([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    expect(TAGS.has(m[1].toLowerCase()), `tag <${m[1]}>`).toBe(true);
    const attrRe = /\s([a-zA-Z-]+)="([^"]*)"/g;
    const rest = m[2].replace(attrRe, "");
    expect(rest.trim(), `unquoted attribute junk in ${m[0]}`).toBe("");
    let a: RegExpExecArray | null;
    attrRe.lastIndex = 0;
    while ((a = attrRe.exec(m[2]))) {
      expect(ATTRS.has(a[1]), `attribute ${a[1]}`).toBe(true);
      if (a[1] === "href" || a[1] === "src") expect(a[2]).toMatch(/^(https?:\/\/[^/]|mailto:|\/(?!\/))/);
      if (a[1] === "style") expect(a[2]).toMatch(/^color:(#[0-9a-f]{3,6}|[a-z]+)$/);
    }
  }
  expect(html).not.toMatch(/<script/i);
}

describe("basic formatting", () => {
  it("renders inline tags", () => {
    expect(r("[b]bold[/b] [i]it[/i] [u]u[/u] [s]s[/s]")).toBe("<strong>bold</strong> <em>it</em> <u>u</u> <s>s</s>");
  });
  it("is case-insensitive and escapes plain text", () => {
    expect(r("[B]x[/B] <b>&amp;")).toBe("<strong>x</strong> &lt;b&gt;&amp;amp;");
  });
  it("converts newlines to <br>", () => {
    expect(r("a\nb")).toBe("a<br>b");
  });
  it("leaves unknown and unbalanced tags as literal text", () => {
    expect(r("[foo]x[/foo]")).toBe("[foo]x[/foo]");
    expect(r("[b]open")).toBe("[b]open");
    expect(r("close[/b]")).toBe("close[/b]");
    expect(r("[b][i]x[/b][/i]")).toBe("[b]<em>x[/b]</em>");
  });
  it("renders size and color only with valid values", () => {
    expect(r("[size=5]big[/size]")).toBe('<span class="size-5">big</span>');
    expect(r("[size=99]x[/size]")).toBe("x");
    expect(r("[color=red]r[/color][color=#00ff00]g[/color]")).toBe('<span style="color:red">r</span><span style="color:#00ff00">g</span>');
    expect(r("[color=red;background:url(x)]x[/color]")).toBe("x");
  });
  it("renders lists", () => {
    expect(r("[list][*]a[*]b[/list]")).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(r("[list=1]\n[*]one\n[*]two\n[/list]")).toBe("<ol><li>one</li><li>two</li></ol>");
    expect(r("[*]not in list")).toBe("[*]not in list");
  });
  it("renders code verbatim without parsing tags inside", () => {
    expect(r("[code][b]x[/b] <script>[/code]")).toBe("<pre><code>[b]x[/b] &lt;script&gt;</code></pre>");
  });
  it("renders spoilers and quotes", () => {
    expect(r("[spoiler=Ending]dies[/spoiler]")).toBe('<details class="spoiler"><summary>Ending</summary>dies</details>');
    expect(r('[quote="bob" pid=12]hi[/quote]')).toBe('<blockquote><cite><a href="/post/12">bob wrote:</a></cite>hi</blockquote>');
    expect(r("[quote=bob]hi[/quote]")).toBe("<blockquote><cite>bob wrote:</cite>hi</blockquote>");
    expect(r("[quote]hi[/quote]")).toBe("<blockquote><cite>Quote:</cite>hi</blockquote>");
  });
  it("limits quote nesting depth", () => {
    const deep = "[quote]".repeat(10) + "x" + "[/quote]".repeat(10);
    expect((r(deep).match(/<blockquote>/g) ?? []).length).toBe(5);
  });
  it("links URLs and mentions", () => {
    expect(r("see https://example.com/a?b=1.")).toBe('see <a href="https://example.com/a?b=1" rel="nofollow ugc noopener noreferrer" target="_blank">https://example.com/a?b=1</a>.');
    expect(r("[url=https://x.org]X[/url]")).toBe('<a href="https://x.org" rel="nofollow ugc noopener noreferrer" target="_blank">X</a>');
    expect(r("[url]https://x.org[/url]")).toContain('href="https://x.org"');
    expect(r("hi @alice.")).toBe('hi <a class="mention" href="/u/alice">@alice</a>.');
    expect(r("mail@alice.com")).toBe("mail@alice.com");
  });
  it("renders images only from https or local files", () => {
    expect(r("[img]https://i.example/a.png[/img]")).toBe('<img src="https://i.example/a.png" alt="" loading="lazy" referrerpolicy="no-referrer">');
    expect(r("[img]/files/attachments/1/a.png[/img]")).toContain('src="/files/attachments/1/a.png"');
    expect(r("[img]http://insecure/a.png[/img]")).not.toContain("<img");
  });
});

describe("XSS resistance", () => {
  const vectors = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "[url=javascript:alert(1)]x[/url]",
    "[url]javascript:alert(1)[/url]",
    "[url=JaVaScRiPt:alert(1)]x[/url]",
    "[url= javascript:alert(1)]x[/url]",
    "[url=java\tscript:alert(1)]x[/url]",
    "[url=data:text/html;base64,PHNjcmlwdD4=]x[/url]",
    "[url=vbscript:msgbox(1)]x[/url]",
    '[url=https://x.org" onmouseover="alert(1)]x[/url]',
    "[url=https://x.org'onmouseover='alert(1)]x[/url]",
    "[url=https://x.org><script>alert(1)</script>]x[/url]",
    "[img]javascript:alert(1)[/img]",
    '[img]https://x.org/a.png" onerror="alert(1)[/img]',
    "[img]https://x.org/a.png onerror=alert(1)[/img]",
    "[img]data:image/svg+xml,<svg onload=alert(1)>[/img]",
    "[img]//evil.example/a.png[/img]",
    "[color=red\" onmouseover=\"alert(1)]x[/color]",
    "[color=expression(alert(1))]x[/color]",
    "[color=#fff;background-image:url(javascript:alert(1))]x[/color]",
    "[size=1\" onclick=\"alert(1)]x[/size]",
    '[quote="x"><script>alert(1)</script>" pid=1]q[/quote]',
    "[quote=<img src=x onerror=alert(1)>]q[/quote]",
    "[spoiler=<script>alert(1)</script>]x[/spoiler]",
    "[spoiler=\" onclick=\"alert(1)]x[/spoiler]",
    "[list=1\" onclick=\"alert(1)][*]x[/list]",
    "[code]</code></pre><script>alert(1)</script>[/code]",
    "https://x.org/\"><script>alert(1)</script>",
    "https://x.org/<img/src=x/onerror=alert(1)>",
    "@<script>alert(1)</script>",
    "[url=/\\evil.example]x[/url]",
    "[url=//evil.example]x[/url]",
    "[b]<svg/onload=alert(1)>[/b]",
    "[url=https://x.org][url=javascript:alert(1)]y[/url][/url]",
    "&lt;script&gt;alert(1)&lt;/script&gt;",
    "[hide]<script>alert(1)</script>[/hide]",
  ];
  it.each(vectors)("neutralises %s", (v) => {
    assertSafe(r(v, true));
    assertSafe(r(v, false));
  });
  it("never emits protocol-relative or backslash URLs", () => {
    expect(safeUrl("//evil.example")).toBeNull();
    expect(safeUrl("/\\evil.example")).toBeNull();
    expect(safeUrl("/ok/path")).toBe("/ok/path");
  });
  it("does not double-decode entities", () => {
    expect(r("&lt;script&gt;")).toBe("&amp;lt;script&amp;gt;");
  });
});

describe("[hide] blocks", () => {
  const src = "public [hide]secret text[/hide] end";
  it("shows hidden content only when allowed", () => {
    expect(r(src, true)).toContain("secret text");
    const locked = r(src, false);
    expect(locked).not.toContain("secret");
    expect(locked).toContain("reply to this thread");
  });
  it("never leaks through nested tags or quotes", () => {
    const nested = "[quote=a][b][hide]top secret[/hide][/b][/quote]";
    expect(r(nested, false)).not.toContain("top secret");
  });
  it("is removed from quotes, plain text and search text", () => {
    expect(removeHidden(src)).toBe("public  end");
    expect(toPlainText(src)).toBe("public end");
    expect(buildQuote("bob", 3, src)).toBe('[quote="bob" pid=3]\npublic  end\n[/quote]\n');
    expect(hasHidden(src)).toBe(true);
    expect(hasHidden("[code][hide]x[/hide][/code]")).toBe(false);
  });
  it("is dropped entirely where disallowed (signatures)", () => {
    expect(renderBBCode(src, { canSeeHidden: true, disallow: ["hide"] })).toBe("public  end");
  });
});

describe("analysis helpers", () => {
  it("extracts mentions outside quotes/code/links", () => {
    expect(extractMentions("hi @Alice and @bob_2 [quote]@carol[/quote] [code]@dave[/code]").sort()).toEqual(["alice", "bob_2"]);
  });
  it("extracts quoted post ids", () => {
    expect(extractQuotedPostIds('[quote="a" pid=5]x[/quote][quote=b;7]y[/quote]')).toEqual([5, 7]);
  });
  it("counts links and images", () => {
    expect(countLinks("https://a.com [url=https://b.com]b[/url] [img]https://c.com/x.png[/img] [code]https://d.com[/code]")).toBe(3);
  });
  it("builds quotes that strip nested quotes", () => {
    expect(buildQuote("bo]b", 9, "[quote=x]old[/quote]new")).toBe('[quote="bob" pid=9]\nnew\n[/quote]\n');
  });
});
