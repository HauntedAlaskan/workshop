import Link from "next/link";
import { Time } from "@/components/time";
import { getCtx, requireAdmin } from "@/server/next";
import { ipLookup } from "@/server/services/discipline";

export const metadata = { title: "IP lookup" };

export default async function IpLookupPage({ searchParams }: { searchParams: Promise<{ ip?: string }> }) {
  const viewer = await requireAdmin();
  const ip = ((await searchParams).ip ?? "").trim().slice(0, 64);
  const ctx = await getCtx();
  let result: Awaited<ReturnType<typeof ipLookup>> | null = null;
  let error = "";
  if (ip) result = await ipLookup(ctx, viewer, ip).catch(() => ((error = "Enter a valid IPv4 or IPv6 address."), null));
  return (
    <>
      <h1 className="text-2xl font-bold">IP lookup</h1>
      <p className="muted text-sm">Visible to administrators only. IPs are recorded on registration, login and posting.</p>
      <form method="get" className="flex gap-2" role="search">
        <label htmlFor="ip" className="sr-only">
          IP address
        </label>
        <input id="ip" name="ip" className="input max-w-xs font-mono" defaultValue={ip} placeholder="203.0.113.7" />
        <button className="btn btn-primary">Look up</button>
      </form>
      {error && <p role="alert" className="text-red-500">{error}</p>}
      {result && (
        <section className="card" aria-labelledby="ipr-h">
          <h2 id="ipr-h" className="card-head font-mono">{result.ip}</h2>
          <p className="muted px-4 pt-3 text-sm">{result.posts} posts were made from this address.</p>
          <ul className="divide-y divide-[var(--border)] text-sm">
            {result.users.map((u) => (
              <li key={u.id} className="flex justify-between p-3">
                <Link className="link" href={`/mod/users/${u.id}`}>
                  {u.username}
                </Link>
                <span className="muted">
                  {u.n} events, last <Time ts={u.last} />
                </span>
              </li>
            ))}
            {result.users.length === 0 && <li className="muted p-4">No accounts used this address.</li>}
          </ul>
        </section>
      )}
    </>
  );
}
