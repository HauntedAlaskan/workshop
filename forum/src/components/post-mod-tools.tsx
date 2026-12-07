import Link from "next/link";
import { ActionForm, SubmitButton } from "./form";
import { postBulkAction } from "@/app/mod/actions";

/** Per-post moderator controls: a checkbox for the thread's bulk form plus quick approve/restore/warn. */
export function PostModTools({ csrf, postId, status, authorId }: { csrf: string; postId: number; status: string; authorId: number }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <label className="btn btn-sm cursor-pointer">
        <input type="checkbox" name="postIds" value={postId} form="post-bulk" aria-label={`Select post #${postId} for moderation`} /> Select
      </label>
      {status === "pending" && (
        <ActionForm action={postBulkAction} csrf={csrf}>
          <input type="hidden" name="postIds" value={postId} />
          <input type="hidden" name="op" value="approve" />
          <SubmitButton className="btn btn-sm btn-primary">Approve</SubmitButton>
        </ActionForm>
      )}
      {status === "deleted" && (
        <ActionForm action={postBulkAction} csrf={csrf}>
          <input type="hidden" name="postIds" value={postId} />
          <input type="hidden" name="op" value="restore" />
          <SubmitButton className="btn btn-sm">Restore</SubmitButton>
        </ActionForm>
      )}
      <Link className="btn btn-sm" href={`/mod/users/${authorId}?post=${postId}`}>
        ⚠ Warn
      </Link>
      <Link className="btn btn-sm text-red-500" href={`/mod/ncmec/${postId}`} title="Escalate apparent child sexual abuse material to NCMEC">
        Report CSAM
      </Link>
    </span>
  );
}
