import { ActionForm, FieldError, SubmitButton } from "@/components/form";
import { getCsrfToken, getSiteSettings, requireAdmin } from "@/server/next";
import type { SiteSettings } from "@/server/settings";
import { saveSettingsAction } from "../actions";

export const metadata = { title: "Settings" };

type Key = keyof SiteSettings;
type Def = { key: Key; label: string; hint?: string; kind?: "textarea" | "color" | "select"; options?: [string, string][] };

const SECTIONS: { title: string; fields: Def[] }[] = [
  {
    title: "General",
    fields: [
      { key: "siteName", label: "Board name" },
      { key: "siteDescription", label: "Description", hint: "Shown on the index page and in search results." },
      { key: "logoUrl", label: "Logo URL", hint: "Leave blank to show the board name. Use an https:// URL or a /files/... path." },
      { key: "accentColor", label: "Accent color", kind: "color" },
      { key: "registrationOpen", label: "Allow new registrations" },
      { key: "requireEmailVerification", label: "Require email verification before posting" },
      { key: "onlineMinutes", label: "Minutes a member counts as online" },
    ],
  },
  {
    title: "Announcement banner",
    fields: [
      { key: "announcementEnabled", label: "Show the announcement banner" },
      { key: "announcementText", label: "Banner text (BBCode)", kind: "textarea" },
      { key: "announcementStyle", label: "Style", kind: "select", options: [["info", "Info"], ["warning", "Warning"], ["success", "Success"]] },
    ],
  },
  {
    title: "Posting",
    fields: [
      { key: "threadsPerPage", label: "Threads per page" },
      { key: "postsPerPage", label: "Posts per page" },
      { key: "maxPostLength", label: "Maximum post length (characters)" },
      { key: "editWindowMinutes", label: "Minutes members may edit their posts", hint: "0 = no limit." },
      { key: "postFloodSeconds", label: "Seconds between posts" },
      { key: "postsPerHour", label: "Posts per hour per member" },
      { key: "maxSignatureLength", label: "Maximum signature length" },
      { key: "maxBioLength", label: "Maximum bio length" },
    ],
  },
  {
    title: "New members",
    fields: [
      { key: "newUserApprovalPosts", label: "First posts that need moderator approval", hint: "0 disables the approval queue." },
      { key: "newUserPostThreshold", label: "Posts before link limits are lifted" },
      { key: "newUserMaxLinks", label: "Links allowed per post before that" },
    ],
  },
  {
    title: "Private messages",
    fields: [
      { key: "pmsPerHour", label: "Messages per hour per member" },
      { key: "maxPmRecipients", label: "Maximum recipients per conversation" },
    ],
  },
  {
    title: "Credits",
    fields: [
      { key: "creditsStarting", label: "Credits on registration" },
      { key: "creditsPerThread", label: "Credits per new thread" },
      { key: "creditsPerPost", label: "Credits per reply" },
      { key: "creditsDailyLogin", label: "Daily visit bonus" },
      { key: "creditTransferMin", label: "Minimum transfer" },
    ],
  },
  {
    title: "Reputation",
    fields: [
      { key: "repPerDay", label: "Reputation a member can give per day" },
      { key: "repMinPostsToGive", label: "Posts needed to give reputation" },
      { key: "repCommentMin", label: "Minimum comment length" },
    ],
  },
  {
    title: "Shoutbox",
    fields: [
      { key: "shoutboxEnabled", label: "Enable the shoutbox" },
      { key: "shoutMaxLength", label: "Maximum shout length" },
      { key: "shoutSlowModeSeconds", label: "Slow mode (seconds between shouts)" },
      { key: "shoutsPerMinute", label: "Shouts per minute per member" },
    ],
  },
  {
    title: "Uploads",
    fields: [
      { key: "attachmentsPerPost", label: "Attachments per post" },
      { key: "attachmentMaxBytes", label: "Maximum attachment size (bytes)" },
      { key: "attachmentAllowedTypes", label: "Allowed attachment extensions", hint: "Comma-separated, e.g. png, jpg, pdf, zip." },
      { key: "avatarMaxBytes", label: "Maximum avatar size (bytes)" },
      { key: "bannerMaxBytes", label: "Maximum banner size (bytes)" },
    ],
  },
];

function Input({ def, value }: { def: Def; value: SiteSettings[Key] }) {
  const id = `s-${def.key}`;
  const hint = def.hint ? (
    <p id={`${id}-hint`} className="muted mt-1 text-xs">
      {def.hint}
    </p>
  ) : null;
  const describedBy = def.hint ? `${id}-hint` : undefined;
  if (typeof value === "boolean")
    return (
      <div className="mb-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name={def.key} defaultChecked={value} aria-describedby={describedBy} /> {def.label}
        </label>
        {hint}
        <FieldError name={def.key} />
      </div>
    );
  return (
    <div className="mb-3">
      <label htmlFor={id} className="label">
        {def.label}
      </label>
      {def.kind === "textarea" ? (
        <textarea id={id} name={def.key} rows={3} className="input" defaultValue={String(value)} aria-describedby={describedBy} />
      ) : def.kind === "select" ? (
        <select id={id} name={def.key} className="input" defaultValue={String(value)} aria-describedby={describedBy}>
          {def.options!.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      ) : def.kind === "color" ? (
        <input id={id} type="color" name={def.key} defaultValue={String(value)} className="h-10 w-16 rounded border border-[var(--border)] bg-transparent" aria-describedby={describedBy} />
      ) : (
        <input
          id={id}
          name={def.key}
          type={typeof value === "number" ? "number" : "text"}
          className="input"
          defaultValue={Array.isArray(value) ? value.join(", ") : String(value)}
          required={typeof value === "number" || def.key === "siteName"}
          aria-describedby={describedBy}
        />
      )}
      {hint}
      <FieldError name={def.key} />
    </div>
  );
}

export default async function AdminSettingsPage() {
  await requireAdmin();
  const [settings, csrf] = await Promise.all([getSiteSettings(), getCsrfToken()]);
  return (
    <>
      <h1 className="text-2xl font-bold">Settings</h1>
      <ActionForm action={saveSettingsAction} csrf={csrf} className="space-y-4">
        {SECTIONS.map((s) => (
          <fieldset key={s.title} className="card">
            <legend className="sr-only">{s.title}</legend>
            <h2 className="card-head" aria-hidden>
              {s.title}
            </h2>
            <div className="grid gap-x-4 p-4 md:grid-cols-2">
              {s.fields.map((f) => (
                <div key={f.key} className={f.kind === "textarea" ? "md:col-span-2" : undefined}>
                  <Input def={f} value={settings[f.key]} />
                </div>
              ))}
            </div>
          </fieldset>
        ))}
        <div className="sticky bottom-2">
          <SubmitButton>Save settings</SubmitButton>
        </div>
      </ActionForm>
    </>
  );
}
