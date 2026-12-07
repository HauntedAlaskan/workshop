import Link from "next/link";
import { getSiteSettings, requireUser } from "@/server/next";

export const metadata = { title: "Welcome" };

export default async function WelcomePage() {
  const viewer = await requireUser();
  const s = await getSiteSettings();
  return (
    <div className="mx-auto max-w-lg">
      <div className="card p-6 text-center">
        <h1 className="mb-2 text-xl font-semibold">Welcome to {s.siteName}, {viewer.user.username}!</h1>
        {viewer.user.emailVerifiedAt ? (
          <p className="muted mb-4">Your account is ready.</p>
        ) : (
          <p className="muted mb-4">
            We sent a verification link to <strong>{viewer.user.email}</strong>. Click it to unlock posting, private messages and the shoutbox.
          </p>
        )}
        <Link className="btn btn-primary" href="/">Browse the forums</Link>
      </div>
    </div>
  );
}
