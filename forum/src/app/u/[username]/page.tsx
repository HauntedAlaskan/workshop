import { and, eq, isNull } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { users } from "@/db/schema";
import { getCtx } from "@/server/next";

/** @mention links resolve here: /u/<username> redirects to /user/<id> */
export default async function UsernameRedirect({ params }: { params: Promise<{ username: string }> }) {
  const name = decodeURIComponent((await params).username).toLowerCase().slice(0, 30);
  const ctx = await getCtx();
  const u = await ctx.db.select({ id: users.id }).from(users).where(and(eq(users.usernameLower, name), isNull(users.deletedAt))).get();
  if (!u) notFound();
  redirect(`/user/${u.id}`);
}
