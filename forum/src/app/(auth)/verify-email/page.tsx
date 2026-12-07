import Link from "next/link";
import { AppError } from "@/server/ctx";
import { getCtx, getViewer } from "@/server/next";
import { confirmEmailChange, verifyEmail } from "@/server/services/auth";

export const metadata = { title: "Verify email" };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string; change?: string }> }) {
  const { token, change } = await searchParams;
  const ctx = await getCtx();
  const viewer = await getViewer();
  let error: string | null = null;
  try {
    if (!token) throw new AppError("This link is missing its token.");
    if (change) await confirmEmailChange(ctx, token);
    else await verifyEmail(ctx, token);
  } catch (e) {
    error = e instanceof AppError ? e.message : "Verification failed.";
  }
  return (
    <div className="mx-auto max-w-md">
      <div className="card p-6 text-center">
        {error ? (
          <>
            <h1 className="mb-2 text-lg font-semibold">Verification failed</h1>
            <p role="alert" className="muted">{error}</p>
          </>
        ) : (
          <>
            <h1 className="mb-2 text-lg font-semibold">{change ? "Email address updated" : "Email verified"}</h1>
            <p className="muted mb-4">{change ? "Your new email address is confirmed." : "Thanks! You can now post on the forum."}</p>
            {viewer.user ? (
              <Link className="btn btn-primary" href="/">Go to the forums</Link>
            ) : (
              <Link className="btn btn-primary" href="/login?verified=1">Log in</Link>
            )}
          </>
        )}
      </div>
    </div>
  );
}
