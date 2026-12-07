import { renderBBCode } from "@/lib/bbcode";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getCsrfToken, getCtx, getSiteSettings, getViewer } from "@/server/next";
import { headerCounts } from "@/server/services/header";
import { ThemeToggle } from "@/components/theme-toggle";
import { Time } from "@/components/time";
import { LiveNotifications } from "@/components/live-notifications";
import { logoutAction, resendVerificationAction } from "./(auth)/actions";
import { ActionForm, SubmitButton } from "@/components/form";
import { HydrationMarker } from "@/components/hydration-marker";

export async function generateMetadata(): Promise<Metadata> {
  const s = await getSiteSettings();
  return { title: { default: s.siteName, template: `%s · ${s.siteName}` }, description: s.siteDescription };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [settings, viewer, csrf, ctx] = await Promise.all([getSiteSettings(), getViewer(), getCsrfToken(), getCtx()]);
  const theme = (await cookies()).get("theme")?.value ?? viewer.user?.theme ?? "dark";
  const counts = viewer.user ? await headerCounts(ctx, viewer.user.id) : null;
  const staff = viewer.perms.isAdmin || viewer.perms.isModerator;
  const bannerColors = {
    info: "border-sky-500/40 bg-sky-500/10",
    warning: "border-amber-500/40 bg-amber-500/10",
    success: "border-green-500/40 bg-green-500/10",
  } as const;

  return (
    <html lang="en" className={theme === "light" ? "" : "dark"} style={{ ["--accent" as string]: settings.accentColor }}>
      <body className="min-h-screen antialiased">
        <HydrationMarker />
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 btn">
          Skip to content
        </a>
        <header className="border-b border-[var(--border)] bg-[var(--panel)]">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-3 py-3">
            <Link href="/" className="flex items-center gap-2 text-lg font-bold">
              {settings.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={settings.logoUrl} alt={settings.siteName} className="h-8" />
              ) : (
                <>
                  <span aria-hidden className="text-[var(--accent)]">◆</span>
                  {settings.siteName}
                </>
              )}
            </Link>
            <nav aria-label="Main" className="flex flex-wrap items-center gap-1 text-sm">
              <Link className="btn btn-sm" href="/">Forums</Link>
              <Link className="btn btn-sm" href="/search">Search</Link>
              <Link className="btn btn-sm" href="/members">Members</Link>
              <Link className="btn btn-sm" href="/online">Online</Link>
              {viewer.user && <Link className="btn btn-sm" href="/new-posts">New posts</Link>}
              {staff && <Link className="btn btn-sm" href="/mod">Mod CP</Link>}
              {viewer.perms.isAdmin && <Link className="btn btn-sm" href="/admin">Admin CP</Link>}
            </nav>
            <div className="ml-auto flex items-center gap-2">
              <ThemeToggle />
              {viewer.user ? (
                <>
                  <LiveNotifications initial={counts?.notifications ?? 0} />
                  <Link className="btn btn-sm" href="/messages" aria-label={`Messages (${counts?.messages ?? 0} unread)`}>
                    ✉️ {counts?.messages ? <span className="badge bg-[var(--accent)] text-white">{counts.messages}</span> : null}
                  </Link>
                  <details className="relative">
                    <summary className="btn btn-sm cursor-pointer list-none">{viewer.user.username} ▾</summary>
                    <div className="card absolute right-0 z-40 mt-1 flex w-48 flex-col p-1 text-sm">
                      <Link className="rounded px-3 py-1.5 hover:bg-[var(--panel-2)]" href={`/user/${viewer.user.id}`}>My profile</Link>
                      <Link className="rounded px-3 py-1.5 hover:bg-[var(--panel-2)]" href="/settings">Settings</Link>
                      <Link className="rounded px-3 py-1.5 hover:bg-[var(--panel-2)]" href="/credits">Credits ({viewer.user.credits})</Link>
                      <Link className="rounded px-3 py-1.5 hover:bg-[var(--panel-2)]" href="/upgrades">Upgrades</Link>
                      <Link className="rounded px-3 py-1.5 hover:bg-[var(--panel-2)]" href="/settings/subscriptions">Followed threads</Link>
                      <ActionForm action={logoutAction} csrf={csrf} refreshOnSuccess={false}>
                        <SubmitButton className="w-full rounded px-3 py-1.5 text-left hover:bg-[var(--panel-2)]">Log out</SubmitButton>
                      </ActionForm>
                    </div>
                  </details>
                </>
              ) : (
                <>
                  <Link className="btn btn-sm" href="/login">Log in</Link>
                  <Link className="btn btn-sm btn-primary" href="/register">Register</Link>
                </>
              )}
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-6xl px-3">
          {settings.announcementEnabled && settings.announcementText && (
            <div
              role="note"
              className={`bbcode mt-3 rounded-md border px-4 py-2 text-sm ${bannerColors[settings.announcementStyle]}`}
              dangerouslySetInnerHTML={{ __html: renderBBCode(settings.announcementText, { canSeeHidden: false, disallow: ["hide", "quote", "code", "spoiler", "list", "img"] }) }}
            />
          )}
          {viewer.ban && (
            <div role="alert" className="mt-3 rounded-md border border-red-500/50 bg-red-500/10 px-4 py-3 text-sm">
              <strong>You are banned.</strong> Reason: {viewer.ban.reason}{" "}
              {viewer.ban.expiresAt ? (
                <>
                  — expires <Time ts={viewer.ban.expiresAt} mode="full" />.
                </>
              ) : (
                <>— this ban is permanent.</>
              )}
            </div>
          )}
          {viewer.user && !viewer.user.emailVerifiedAt && (
            <div role="note" className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
              <span>Please verify your email address ({viewer.user.email}) to start posting.</span>
              <ActionForm action={resendVerificationAction} csrf={csrf} className="contents">
                <SubmitButton className="btn btn-sm">Resend email</SubmitButton>
              </ActionForm>
            </div>
          )}
          {viewer.user && viewer.user.mutedUntil && viewer.user.mutedUntil > Date.now() && (
            <div role="note" className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
              You are muted until <Time ts={viewer.user.mutedUntil} mode="full" /> and cannot post.
            </div>
          )}
          <main id="main" className="py-4">
            {children}
          </main>
        </div>
        <footer className="mt-8 border-t border-[var(--border)] py-6 text-center text-xs muted">
          {settings.siteName} · <Link className="link" href="/online">Who&apos;s online</Link> · <Link className="link" href="/members">Members</Link>
        </footer>
      </body>
    </html>
  );
}
