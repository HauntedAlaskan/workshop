"use client";

import { useFormStateCtx } from "./form";

/** Shows backup codes returned by a form action (rendered once, never stored in plain text). */
export function BackupCodes() {
  const { state } = useFormStateCtx();
  const codes = state?.data?.codes as string[] | undefined;
  if (!codes?.length) return null;
  return (
    <div className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
      <p className="mb-2 text-sm font-semibold">Save these backup codes now. Each works once and they will not be shown again.</p>
      <ul className="grid grid-cols-2 gap-1 font-mono text-sm" data-testid="backup-codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </div>
  );
}
