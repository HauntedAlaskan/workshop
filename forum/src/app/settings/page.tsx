import Link from "next/link";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { BBEditor } from "@/components/editor";
import { Avatar } from "@/components/user";
import { getCsrfToken, getSiteSettings, requireUser } from "@/server/next";
import { profileImageAction, updateProfileAction } from "@/app/member-actions";

export const metadata = { title: "Profile settings" };

function ImageForm({ csrf, kind, label, maxBytes, hasImage }: { csrf: string; kind: "avatar" | "banner"; label: string; maxBytes: number; hasImage: boolean }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <ActionForm action={profileImageAction} csrf={csrf} encType="multipart/form-data" resetOnSuccess className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="kind" value={kind} />
        <div>
          <label htmlFor={`file-${kind}`} className="label">
            {label} (PNG, JPEG, GIF or WebP, max {Math.round(maxBytes / 1024)} KB)
          </label>
          <input id={`file-${kind}`} name="file" type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="text-sm" required />
        </div>
        <SubmitButton className="btn">Upload</SubmitButton>
      </ActionForm>
      {hasImage && (
        <ActionForm action={profileImageAction} csrf={csrf}>
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="remove" value="1" />
          <SubmitButton className="btn btn-danger" confirm={`Remove your ${kind}?`}>
            Remove
          </SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}

export default async function ProfileSettingsPage() {
  const viewer = await requireUser("/settings");
  const [settings, csrf] = await Promise.all([getSiteSettings(), getCsrfToken()]);
  const u = viewer.user;
  return (
    <>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Profile</h1>
        <Link className="link text-sm" href={`/user/${u.id}`}>
          View your profile →
        </Link>
      </div>

      <section className="card" aria-labelledby="img-h">
        <h2 id="img-h" className="card-head">Avatar & banner</h2>
        <div className="space-y-4 p-4">
          <div className="flex items-center gap-4">
            <Avatar user={u} size={80} />
            <ImageForm csrf={csrf} kind="avatar" label="Avatar" maxBytes={settings.avatarMaxBytes} hasImage={!!u.avatarKey} />
          </div>
          <div>
            {u.bannerKey && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/files/${u.bannerKey}`} alt="Your current banner" className="mb-2 h-24 w-full rounded object-cover" />
            )}
            <ImageForm csrf={csrf} kind="banner" label="Banner" maxBytes={settings.bannerMaxBytes} hasImage={!!u.bannerKey} />
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="about-h">
        <h2 id="about-h" className="card-head">About you</h2>
        <div className="p-4">
          <ActionForm action={updateProfileAction} csrf={csrf}>
            <BBEditor name="bio" label="Bio (BBCode)" defaultValue={u.bio} csrf={csrf} maxLength={settings.maxBioLength} rows={6} required={false} />
            {viewer.perms.canUseSignature ? (
              <BBEditor name="signature" label={`Signature (max ${settings.maxSignatureLength} characters)`} defaultValue={u.signature} csrf={csrf} maxLength={settings.maxSignatureLength} rows={3} required={false} />
            ) : (
              <p className="muted mb-3 text-sm">Your group cannot use a signature.</p>
            )}
            <Field name="location" label="Location" defaultValue={u.location} maxLength={60} />
            <Field name="website" label="Website" type="url" defaultValue={u.website} placeholder="https://" maxLength={200} />
            <fieldset className="mb-4 space-y-2 text-sm">
              <legend className="label">Privacy</legend>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="hideOnline" defaultChecked={u.hideOnline} /> Hide my online status
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="allowPms" defaultChecked={u.allowPms} /> Allow members to send me private messages
              </label>
            </fieldset>
            <SubmitButton>Save profile</SubmitButton>
          </ActionForm>
        </div>
      </section>
    </>
  );
}
