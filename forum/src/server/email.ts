import { eq } from "drizzle-orm";
import { devMail, emailTemplates } from "@/db/schema";
import { isDev, type Ctx } from "./ctx";
import { getSettings } from "./settings";

export const TEMPLATE_KEYS = ["verification", "reset", "email_change", "notification", "digest"] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export const DEFAULT_TEMPLATES: Record<TemplateKey, { subject: string; body: string; vars: string[] }> = {
  verification: {
    subject: "Verify your email for {{site_name}}",
    body: "Hi {{username}},\n\nWelcome to {{site_name}}! Confirm your email address to start posting:\n\n{{link}}\n\nThis link expires in 48 hours. If you did not create an account, ignore this email.",
    vars: ["site_name", "username", "link"],
  },
  reset: {
    subject: "Reset your {{site_name}} password",
    body: "Hi {{username}},\n\nSomeone requested a password reset for your account. Use this link within 30 minutes:\n\n{{link}}\n\nThe link can only be used once. If you did not request this, you can ignore this email.",
    vars: ["site_name", "username", "link"],
  },
  email_change: {
    subject: "Confirm your new email for {{site_name}}",
    body: "Hi {{username}},\n\nConfirm that this is your new email address for {{site_name}}:\n\n{{link}}\n\nIf you did not request this change, ignore this email.",
    vars: ["site_name", "username", "link"],
  },
  notification: {
    subject: "[{{site_name}}] {{title}}",
    body: "Hi {{username}},\n\n{{message}}\n\n{{link}}\n\nManage notifications: {{settings_link}}",
    vars: ["site_name", "username", "title", "message", "link", "settings_link"],
  },
  digest: {
    subject: "[{{site_name}}] Activity in threads you follow",
    body: "Hi {{username}},\n\nHere is what happened in threads you follow:\n\n{{items}}\n\nManage digests: {{settings_link}}",
    vars: ["site_name", "username", "items", "settings_link"],
  },
};

export function fillTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Converts a plain-text template body into a simple, safe HTML email (URLs become links). */
export function textToHtml(text: string, siteName: string): string {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#f97316">$1</a>')
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px">${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#f4f4f5;padding:24px"><div style="max-width:560px;margin:auto;background:#fff;border-radius:8px;padding:24px;color:#18181b"><h2 style="margin-top:0">${escapeHtml(siteName)}</h2>${body}</div></body></html>`;
}

export async function getTemplate(ctx: Pick<Ctx, "db">, key: TemplateKey) {
  const row = await ctx.db.select().from(emailTemplates).where(eq(emailTemplates.key, key)).get();
  return row ? { subject: row.subject, body: row.body } : DEFAULT_TEMPLATES[key];
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Sends through the Cloudflare Email Service REST API:
 * POST https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/email/sending/send
 * with `Authorization: Bearer {EMAIL_API_TOKEN}`. In development without credentials, mail is
 * stored in the `dev_mail` table and viewable at /dev/mail.
 */
export async function sendEmail(ctx: Ctx, mail: OutgoingEmail): Promise<void> {
  const { env } = ctx;
  if (!env.EMAIL_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID || !env.EMAIL_FROM) {
    if (isDev(env)) {
      await ctx.db.insert(devMail).values({ to: mail.to, subject: mail.subject, body: mail.text, createdAt: ctx.now() });
      return;
    }
    throw new Error("Email is not configured: set EMAIL_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and EMAIL_FROM.");
  }
  const res = await ctx.fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/email/sending/send`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${env.EMAIL_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.EMAIL_FROM_NAME ? { address: env.EMAIL_FROM, name: env.EMAIL_FROM_NAME } : env.EMAIL_FROM,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      }),
    },
  );
  const json = (await res.json().catch(() => null)) as { success?: boolean; errors?: { code: number; message: string }[] } | null;
  if (!res.ok || !json?.success) {
    const err = json?.errors?.map((e) => `${e.code}: ${e.message}`).join("; ") ?? `HTTP ${res.status}`;
    throw new Error(`Email send failed: ${err}`);
  }
}

export async function sendTemplate(ctx: Ctx, key: TemplateKey, to: string, vars: Record<string, string>) {
  const s = await getSettings(ctx);
  const tpl = await getTemplate(ctx, key);
  const all = { site_name: s.siteName, settings_link: `${siteUrl(ctx)}/settings/notifications`, ...vars };
  const text = fillTemplate(tpl.body, all);
  await sendEmail(ctx, { to, subject: fillTemplate(tpl.subject, all), text, html: textToHtml(text, s.siteName) });
}

export function siteUrl(ctx: Pick<Ctx, "env">) {
  return (ctx.env.SITE_URL || "http://localhost:8787").replace(/\/$/, "");
}
