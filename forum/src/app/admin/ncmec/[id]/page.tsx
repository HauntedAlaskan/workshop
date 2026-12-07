import Link from "next/link";
import { notFound } from "next/navigation";
import { idSchema } from "@/lib/validation";
import { ActionForm, Field, FormMessage, SubmitButton } from "@/components/form";
import { getCsrfToken, getCtx, requireAdmin } from "@/server/next";
import { CYBERTIP_URL, getCase, PRESERVE_DAYS, type NcmecEvidence } from "@/server/services/ncmec";
import { ncmecDeclineAction, ncmecDestroyAction, ncmecFiledAction } from "../../actions";

export const metadata = { title: "Child-safety case" };

const utc = (ts: number | null | undefined) => (ts ? new Date(ts).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC") : "-");
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** Plain-text summary to paste into the report's additional-information field. */
function summary(id: number, ev: NcmecEvidence, notes: string) {
  const lines = [
    `Case #${id}. Content escalated by a forum moderator as apparent child sexual abuse material.`,
    `Content URL (now removed from public view): ${ev.post.url}`,
    `Thread: "${ev.post.threadTitle}" in forum "${ev.post.forumTitle}"${ev.post.isOpeningPost ? " (opening post; whole thread removed)" : ""}`,
    `Posted: ${utc(ev.post.createdAt)}${ev.post.ip ? ` from IP ${ev.post.ip}` : ""}${ev.post.editedAt ? `; last edited ${utc(ev.post.editedAt)}` : ""}`,
    `Account: username "${ev.user.username}", user ID ${ev.user.id}, email ${ev.user.email} (${ev.user.emailVerified ? "verified" : "unverified"}), registered ${utc(ev.user.createdAt)}${ev.user.registerIp ? ` from IP ${ev.user.registerIp}` : ""}`,
    `Profile: ${ev.user.profileUrl}`,
  ];
  if (ev.files.length) {
    lines.push(`Uploaded files (${ev.files.length}):`);
    for (const f of ev.files) lines.push(`- ${f.filename} (${f.mime}, ${size(f.size)}, uploaded ${utc(f.uploadedAt)})${f.sha256 ? ` SHA-256 ${f.sha256}` : " [file missing from storage]"}`);
  }
  if (ev.externalUrls.length) lines.push(`Links in the post:`, ...ev.externalUrls.map((u) => `- ${u}`));
  if (ev.ipEvents.length) {
    lines.push(`Recent IP activity for the account (most recent first):`);
    for (const e of ev.ipEvents.slice(0, 25)) lines.push(`- ${utc(e.at)} ${e.ip} (${e.action})`);
  }
  if (notes) lines.push(`Moderator notes: ${notes}`);
  lines.push(`The content and files are preserved by the service.`);
  return lines.join("\n");
}

export default async function NcmecCasePage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireAdmin();
  const id = idSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const [ctx, csrf] = await Promise.all([getCtx(), getCsrfToken()]);
  const { c, evidence: ev, names } = await getCase(ctx, viewer, id.data).catch(() => notFound());
  const pending = c.status === "pending";
  const canDestroy = c.status === "filed" && !!c.preserveUntil && ctx.now() >= c.preserveUntil;

  return (
    <>
      <p className="text-sm">
        <Link className="link" href="/admin/ncmec">
          Back to all cases
        </Link>
      </p>
      <h1 className="text-2xl font-bold">Case #{c.id}</h1>

      <section className="card space-y-1 p-4 text-sm" aria-labelledby="status-h">
        <h2 id="status-h" className="font-semibold">
          Status: {pending ? "needs filing" : c.status}
        </h2>
        <p>
          Escalated by {names.get(c.flaggedBy) ?? `user #${c.flaggedBy}`} on {utc(c.flaggedAt)}. {c.banApplied ? "The member was banned and logged out." : "The member was not banned automatically."}
        </p>
        {c.status === "filed" && (
          <p>
            Filed by {names.get(c.filedBy ?? 0) ?? "an admin"} on {utc(c.filedAt)} as CyberTip report <strong>{c.cybertipReportId}</strong>. Evidence preserved until {utc(c.preserveUntil)}.
          </p>
        )}
        {c.status === "declined" && <p>Declined: {c.declineReason}</p>}
        {c.status === "destroyed" && <p>CyberTip report {c.cybertipReportId}. The preserved material was destroyed on {utc(c.handledAt)}.</p>}
        {c.modNotes && <p className="whitespace-pre-wrap break-words">Moderator notes: {c.modNotes}</p>}
      </section>

      {pending && (
        <section className="card space-y-2 p-4 text-sm" aria-labelledby="how-h">
          <h2 id="how-h" className="font-semibold">
            How to file
          </h2>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              Open the CyberTipline at{" "}
              <a className="link" href={CYBERTIP_URL} target="_blank" rel="noopener noreferrer">
                report.cybertip.org
              </a>{" "}
              and report as an organisation or service provider.
            </li>
            <li>Choose the incident type for child sexual abuse material, and use the details below for the incident, the location (URL) and the reported person.</li>
            <li>Attach the files listed below if the form asks for them. Open them only to upload them. Don&apos;t save copies anywhere else.</li>
            <li>Paste the summary into the additional-information field.</li>
            <li>When NCMEC confirms the report, enter the CyberTip report number here. That starts the {PRESERVE_DAYS}-day preservation period the law requires.</li>
          </ol>
          <p>Don&apos;t contact the member about the report, and don&apos;t delete their account while the case is open.</p>
        </section>
      )}

      <section className="card space-y-1 p-4 text-sm" aria-labelledby="inc-h">
        <h2 id="inc-h" className="font-semibold">
          Incident
        </h2>
        <p>Date and time: {utc(ev.post.createdAt)}</p>
        <p className="break-all">URL: {ev.post.url}</p>
        <p>
          Thread "{ev.post.threadTitle}" in {ev.post.forumTitle}
          {ev.post.isOpeningPost && " (opening post, so the whole thread is hidden)"}
        </p>
        <p>Poster IP: {ev.post.ip ?? "not recorded"}</p>
        {ev.externalUrls.length > 0 && (
          <>
            <p className="mt-2 font-semibold">Links in the post</p>
            <ul className="list-disc pl-5">
              {ev.externalUrls.map((u) => (
                <li key={u} className="break-all">
                  {u}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card space-y-1 p-4 text-sm" aria-labelledby="person-h">
        <h2 id="person-h" className="font-semibold">
          Reported person
        </h2>
        <p>
          Username: {ev.user.username} (user ID {ev.user.id})
        </p>
        <p>
          Email: {ev.user.email} ({ev.user.emailVerified ? "verified" : "unverified"})
        </p>
        <p>Registered: {utc(ev.user.createdAt)} from IP {ev.user.registerIp ?? "not recorded"}</p>
        <p>Last active: {utc(ev.user.lastActiveAt)}</p>
        <p className="break-all">Profile: {ev.user.profileUrl}</p>
        {ev.ipEvents.length > 0 && (
          <details className="mt-2">
            <summary className="cursor-pointer">IP activity ({ev.ipEvents.length} events, times in UTC)</summary>
            <table className="mt-2 w-full text-xs">
              <caption className="sr-only">IP activity</caption>
              <thead className="muted text-left uppercase">
                <tr>
                  <th className="p-1">Time</th>
                  <th className="p-1">IP address</th>
                  <th className="p-1">Event</th>
                </tr>
              </thead>
              <tbody>
                {ev.ipEvents.map((e, i) => (
                  <tr key={i}>
                    <td className="p-1">{utc(e.at)}</td>
                    <td className="p-1">{e.ip}</td>
                    <td className="p-1">{e.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>

      <section className="card space-y-2 p-4 text-sm" aria-labelledby="files-h">
        <h2 id="files-h" className="font-semibold">
          Files ({ev.files.length})
        </h2>
        {!ev.files.length && <p className="muted">The post had no uploaded files. Check the links in the post.</p>}
        <ul className="space-y-2">
          {ev.files.map((f) => (
            <li key={f.attachmentId} className="break-all">
              <strong>{f.filename}</strong> · {f.mime} · {size(f.size)} · uploaded {utc(f.uploadedAt)}
              <br />
              {f.sha256 ? <span className="muted">SHA-256 {f.sha256}</span> : <span className="text-red-500">The file was missing from storage when the post was escalated.</span>}
              {pending && f.preservedKey && (
                <>
                  <br />
                  <a className="link" href={`/admin/ncmec/${c.id}/file/${f.attachmentId}`} download={f.filename} rel="noopener noreferrer">
                    Download to attach to the report
                  </a>{" "}
                  <span className="muted">(every download is logged)</span>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      {c.status !== "destroyed" && (
        <section className="card space-y-2 p-4 text-sm" aria-labelledby="text-h">
          <h2 id="text-h" className="font-semibold">
            Summary for the report
          </h2>
          <label htmlFor="ncmec-summary" className="label">
            Copy this into the additional-information field
          </label>
          <textarea id="ncmec-summary" readOnly rows={12} className="input font-mono text-xs" defaultValue={summary(c.id, ev, c.modNotes)} />
          <details>
            <summary className="cursor-pointer">Post text (may be disturbing)</summary>
            <pre className="mt-2 whitespace-pre-wrap break-words rounded bg-[var(--panel-2)] p-2 text-xs">{ev.post.content}</pre>
          </details>
        </section>
      )}

      {pending && (
        <>
          <section className="card p-4 text-sm" aria-labelledby="filed-h">
            <h2 id="filed-h" className="mb-2 font-semibold">
              Record the CyberTip report number
            </h2>
            <ActionForm action={ncmecFiledAction} csrf={csrf}>
              <input type="hidden" name="caseId" value={c.id} />
              <Field name="reportId" label="CyberTip report number" required maxLength={20} hint="Digits only, from NCMEC's confirmation." />
              <FormMessage />
              <SubmitButton>Mark as filed</SubmitButton>
            </ActionForm>
          </section>
          <section className="card p-4 text-sm" aria-labelledby="decline-h">
            <h2 id="decline-h" className="mb-2 font-semibold">
              Not reportable
            </h2>
            <p className="mb-2">
              Use this only if the content is clearly not child sexual abuse material, for example adult content flagged by mistake. The post becomes an ordinary deleted post that moderators
              can review. Any ban stays in place until someone lifts it.
            </p>
            <ActionForm action={ncmecDeclineAction} csrf={csrf}>
              <input type="hidden" name="caseId" value={c.id} />
              <Field name="reason" label="Why it is not reportable" required maxLength={1000} />
              <FormMessage />
              <SubmitButton className="btn" confirm="Decline this case and release the post to the normal moderation tools?">
                Decline case
              </SubmitButton>
            </ActionForm>
          </section>
        </>
      )}

      {c.status === "filed" && (
        <section className="card p-4 text-sm" aria-labelledby="destroy-h">
          <h2 id="destroy-h" className="mb-2 font-semibold">
            Destroy preserved material
          </h2>
          {canDestroy ? (
            <ActionForm action={ncmecDestroyAction} csrf={csrf}>
              <input type="hidden" name="caseId" value={c.id} />
              <p className="mb-2">
                The preservation period is over. If NCMEC or law enforcement asked you to keep the material longer, don&apos;t do this yet.
              </p>
              <FormMessage />
              <SubmitButton className="btn btn-danger" confirm="Permanently delete the preserved files and post? This cannot be undone.">
                Destroy material
              </SubmitButton>
            </ActionForm>
          ) : (
            <p>Available after {utc(c.preserveUntil)}. Until then the files and post are kept, as the law requires.</p>
          )}
        </section>
      )}
    </>
  );
}
