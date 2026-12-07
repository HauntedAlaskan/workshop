import { desc } from "drizzle-orm";
import { notFound } from "next/navigation";
import { devMail } from "@/db/schema";
import { isDev } from "@/server/ctx";
import { getCtx } from "@/server/next";
import { Time } from "@/components/time";

export const metadata = { title: "Dev mailbox" };

/** Development-only mailbox: shows emails captured when no email credentials are configured. */
export default async function DevMailPage() {
  const ctx = await getCtx();
  if (!isDev(ctx.env)) notFound();
  const mails = await ctx.db.select().from(devMail).orderBy(desc(devMail.id)).limit(50);
  return (
    <div className="card">
      <h1 className="card-head">Development mailbox ({mails.length})</h1>
      <ul className="divide-y divide-[var(--border)]">
        {mails.map((m) => (
          <li key={m.id} className="p-4" data-testid="dev-mail">
            <div className="text-sm">
              <strong>To:</strong> <span data-testid="dev-mail-to">{m.to}</span> · <Time ts={m.createdAt} />
            </div>
            <div className="font-semibold">{m.subject}</div>
            <pre className="mt-2 whitespace-pre-wrap text-sm" data-testid="dev-mail-body">{m.body}</pre>
          </li>
        ))}
      </ul>
    </div>
  );
}
