"use client";

import { giveRepAction } from "@/app/member-actions";
import { ActionForm, FieldError, SubmitButton } from "./form";

export function GiveRepForm({ csrf, toUserId, minComment, postId }: { csrf: string; toUserId: number; minComment: number; postId?: number }) {
  return (
    <ActionForm action={giveRepAction} csrf={csrf} resetOnSuccess>
      <input type="hidden" name="toUserId" value={toUserId} />
      {postId && <input type="hidden" name="postId" value={postId} />}
      <fieldset className="mb-3">
        <legend className="label">Rating</legend>
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-1">
            <input type="radio" name="value" value="1" defaultChecked /> <span className="text-green-500">+1 Positive</span>
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" name="value" value="-1" /> <span className="text-red-500">−1 Negative</span>
          </label>
        </div>
        <FieldError name="value" />
      </fieldset>
      <div className="mb-3">
        <label htmlFor="rep-comment" className="label">
          Comment (required)
        </label>
        <textarea id="rep-comment" name="comment" className="input" rows={2} required minLength={minComment} maxLength={500} />
        <FieldError name="comment" />
      </div>
      <SubmitButton>Give reputation</SubmitButton>
    </ActionForm>
  );
}
