import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ActionForm, Field, SubmitButton } from "@/components/form";
import { groups, type Group } from "@/db/schema";
import { GROUP_PERM_KEYS, type GroupPermKey } from "@/lib/permissions";
import { GROUP } from "@/lib/constants";
import { idSchema } from "@/lib/validation";
import { EFFECTS, effectClass } from "@/lib/effects";
import { groupColorStyle } from "@/components/user";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { deleteGroupAction, saveGroupAction } from "../../actions";

export const metadata = { title: "Edit group" };

const PERM_LABEL: Record<GroupPermKey, string> = {
  canViewBoard: "Can view the board",
  canPostThreads: "Can start threads",
  canReply: "Can reply",
  canUpload: "Can upload attachments",
  canUsePm: "Can use private messages",
  canShout: "Can use the shoutbox",
  canGiveRep: "Can give reputation",
  canTransferCredits: "Can send credits",
  canSearch: "Can search",
  canViewProfiles: "Can view profiles and the member list",
  canReact: "Can react to posts",
  canEditOwnPosts: "Can edit own posts",
  canDeleteOwnPosts: "Can delete own posts",
  canUseSignature: "Can use a signature",
  isModerator: "Is a moderator (Mod CP, all forums)",
  isAdmin: "Is an administrator (full access)",
  isBanned: "Is the banned group",
  bypassFlood: "Bypasses flood and rate limits",
};

const DEFAULTS: Partial<Group> = { name: "", description: "", color: "", userTitle: "", nameEffect: "", titleEffect: "", sortOrder: 0, styleBold: false, styleItalic: false };

export default async function AdminGroupPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const raw = (await params).id;
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  let group: Partial<Group> & Pick<Group, GroupPermKey> = {
    ...DEFAULTS,
    ...(Object.fromEntries(GROUP_PERM_KEYS.map((k) => [k, !["isModerator", "isAdmin", "isBanned", "bypassFlood"].includes(k)])) as Pick<Group, GroupPermKey>),
  };
  if (raw !== "new") {
    const parsed = idSchema.safeParse(raw);
    if (!parsed.success) notFound();
    const g = await ctx.db.select().from(groups).where(eq(groups.id, parsed.data)).get();
    if (!g) notFound();
    group = g;
  }
  const locked = (k: GroupPermKey) =>
    k === "isBanned" ? group.id !== GROUP.BANNED : group.id === GROUP.ADMIN && (k === "isAdmin" || k === "canViewBoard");

  return (
    <>
      <nav className="muted text-sm" aria-label="Breadcrumb">
        <Link className="link" href="/admin/groups">
          Groups
        </Link>{" "}
        › {group.id ? group.name : "New group"}
      </nav>
      <section className="card" aria-labelledby="eg-h">
        <h1 id="eg-h" className="card-head">
          {group.id ? `Edit group: ${group.name}` : "New group"}
        </h1>
        <div className="p-4">
          <ActionForm action={saveGroupAction} csrf={csrf} encType="multipart/form-data" className="grid gap-x-4 md:grid-cols-2">
            {group.id && <input type="hidden" name="id" value={group.id} />}
            <Field name="name" label="Name" defaultValue={group.name} required maxLength={40} />
            <Field name="userTitle" label="Default member title" defaultValue={group.userTitle} maxLength={40} hint="Shown under names unless the member has a custom title." />
            <div className="md:col-span-2">
              <Field name="description" label="Description" defaultValue={group.description} maxLength={300} />
            </div>
            <fieldset className="mb-3">
              <legend className="label">Username style</legend>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <label htmlFor="eg-color" className="sr-only">
                  Color
                </label>
                <input id="eg-color" type="color" name="color" defaultValue={group.color || "#f97316"} className="h-10 w-14 rounded border border-[var(--border)] bg-transparent" />
                <label className="flex items-center gap-1">
                  <input type="checkbox" name="noColor" defaultChecked={!group.color} /> No color
                </label>
                <label className="flex items-center gap-1">
                  <input type="checkbox" name="styleBold" defaultChecked={group.styleBold} /> Bold
                </label>
                <label className="flex items-center gap-1">
                  <input type="checkbox" name="styleItalic" defaultChecked={group.styleItalic} /> Italic
                </label>
              </div>
            </fieldset>
            <div className="mb-3">
              <label htmlFor="eg-name-fx" className="label">
                Name effect
              </label>
              <select id="eg-name-fx" name="nameEffect" className="input" defaultValue={group.nameEffect ?? ""}>
                <option value="">None</option>
                {EFFECTS.map((e) => (
                  <option key={e.key} value={e.key}>
                    {e.label}
                    {e.usesColor ? " (uses the colour)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="mb-3">
              <label htmlFor="eg-title-fx" className="label">
                Title effect
              </label>
              <select id="eg-title-fx" name="titleEffect" className="input" defaultValue={group.titleEffect ?? ""}>
                <option value="">None</option>
                {EFFECTS.map((e) => (
                  <option key={e.key} value={e.key}>
                    {e.label}
                    {e.usesColor ? " (uses the colour)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="mb-3 md:col-span-2">
              <p className="label">Effect preview{group.color ? "" : " (with no colour set)"}</p>
              <ul className="flex flex-wrap gap-x-5 gap-y-2 rounded-md bg-[var(--panel-2)] p-3 text-sm">
                {EFFECTS.map((e) => (
                  <li key={e.key} className="flex flex-col">
                    <span className={`font-bold ${effectClass(e.key)}`} style={groupColorStyle(group.color)} data-text={group.name || "Username"}>
                      {group.name || "Username"}
                    </span>
                    <span className="muted text-xs">{e.label}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Field name="sortOrder" label="Display order" type="number" defaultValue={group.sortOrder} />
            <div className="mb-3 md:col-span-2">
              <label htmlFor="eg-badge" className="label">
                Badge image (PNG/JPEG/GIF/WebP, up to 256 KB)
              </label>
              <div className="flex flex-wrap items-center gap-3">
                {group.badgeKey && <img src={`/files/${group.badgeKey}`} alt="Current badge" className="h-6" />}
                <input id="eg-badge" type="file" name="badge" accept="image/png,image/jpeg,image/gif,image/webp" className="text-sm" />
                {group.badgeKey && (
                  <label className="flex items-center gap-1 text-sm">
                    <input type="checkbox" name="removeBadge" /> Remove badge
                  </label>
                )}
              </div>
            </div>
            <fieldset className="mb-3 md:col-span-2">
              <legend className="label">Permissions</legend>
              <div className="grid gap-1 sm:grid-cols-2">
                {GROUP_PERM_KEYS.map((k) =>
                  locked(k) ? (
                    <div key={k} className="muted flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={!!group[k]} disabled aria-label={PERM_LABEL[k]} readOnly />
                      {/* Locked flags are re-enforced on the server; send the current value. */}
                      {group[k] && <input type="hidden" name={k} value="on" />}
                      {PERM_LABEL[k]} <span className="text-xs">(fixed)</span>
                    </div>
                  ) : (
                    <label key={k} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name={k} defaultChecked={!!group[k]} /> {PERM_LABEL[k]}
                    </label>
                  ),
                )}
              </div>
            </fieldset>
            <div className="md:col-span-2">
              <SubmitButton>{group.id ? "Save group" : "Create group"}</SubmitButton>
            </div>
          </ActionForm>
        </div>
      </section>
      {group.id && !group.isSystem && (
        <section className="card" aria-labelledby="dg-h">
          <h2 id="dg-h" className="card-head text-red-500">Delete group</h2>
          <div className="p-4">
            <p className="muted mb-2 text-sm">Members whose primary group this is are moved to Member. Additional memberships and upgrades granting this group are removed.</p>
            <ActionForm action={deleteGroupAction} csrf={csrf}>
              <input type="hidden" name="id" value={group.id} />
              <SubmitButton className="btn btn-danger" confirm={`Delete the group "${group.name}"?`}>
                Delete group
              </SubmitButton>
            </ActionForm>
          </div>
        </section>
      )}
    </>
  );
}
