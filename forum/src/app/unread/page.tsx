import { ActivityList } from "@/components/activity-list";
import { pageSchema } from "@/lib/validation";
import { requireUser } from "@/server/next";
import { readCutoff } from "@/server/services/forum";

export const metadata = { title: "Unread threads" };

export default async function UnreadPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const viewer = await requireUser("/unread");
  return <ActivityList user={viewer.user} since={readCutoff(viewer.user)} unreadOnly page={pageSchema.parse((await searchParams).page)} title="Unread threads" basePath="/unread" />;
}
