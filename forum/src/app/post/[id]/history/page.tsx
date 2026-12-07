import Link from "next/link";
import { notFound } from "next/navigation";
import { renderBBCode } from "@/lib/bbcode";
import { idSchema } from "@/lib/validation";
import { Time } from "@/components/time";
import { getCtx, requireStaff } from "@/server/next";
import { postEditHistory } from "@/server/services/posts";

export const metadata = { title: "Edit history" };

/** Moderator-only edit history for a post. */
export default async function PostHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const idParse = idSchema.safeParse((await params).id);
  if (!idParse.success) notFound();
  const viewer = await requireStaff();
  const ctx = await getCtx();
  let data;
  try {
    data = await postEditHistory(ctx, viewer, idParse.data);
  } catch {
    notFound();
  }
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">
        Edit history for post #{data.post.id} in{" "}
        <Link className="link" href={`/post/${data.post.id}`}>
          {data.thread.title}
        </Link>
      </h1>
      <section className="card">
        <h2 className="card-head">Current version</h2>
        <div className="bbcode p-4" dangerouslySetInnerHTML={{ __html: renderBBCode(data.post.content, { canSeeHidden: true }) }} />
      </section>
      {data.edits.length === 0 && <p className="muted">This post has not been edited.</p>}
      {data.edits.map(({ edit, username }) => (
        <section key={edit.id} className="card">
          <h2 className="card-head text-sm">
            Before edit by {username ?? "unknown"} on <Time ts={edit.createdAt} mode="full" />
            {edit.reason && <span className="muted font-normal">: &quot;{edit.reason}&quot;</span>}
          </h2>
          <pre className="whitespace-pre-wrap break-words p-4 font-mono text-xs">{edit.oldContent}</pre>
        </section>
      ))}
    </div>
  );
}
