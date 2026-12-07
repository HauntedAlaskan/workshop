import type { ReactNode } from "react";

/** Wraps a thread list with moderator bulk actions (implemented in the moderation phase). */
export function ForumModTools({ children }: { enabled: boolean; csrf: string; forumId: number; children: ReactNode }) {
  return <>{children}</>;
}
