import Link from "next/link";

/** Server-rendered pagination. `href(page)` builds the URL for a page. */
export function Pagination({ page, pages, href }: { page: number; pages: number; href: (p: number) => string }) {
  if (pages <= 1) return null;
  const items: (number | "...")[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 2) items.push(p);
    else if (items[items.length - 1] !== "...") items.push("...");
  }
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center gap-1 text-sm">
      {page > 1 && (
        <Link className="btn btn-sm" href={href(page - 1)} rel="prev">
          ‹ Prev
        </Link>
      )}
      {items.map((p, i) =>
        p === "..." ? (
          <span key={`e${i}`} className="px-1 muted">
            ...
          </span>
        ) : (
          <Link key={p} href={href(p)} className={`btn btn-sm ${p === page ? "btn-primary" : ""}`} aria-current={p === page ? "page" : undefined}>
            {p}
          </Link>
        ),
      )}
      {page < pages && (
        <Link className="btn btn-sm" href={href(page + 1)} rel="next">
          Next ›
        </Link>
      )}
    </nav>
  );
}
