import { ActivityList } from "@/components/activity-list";
import { pageSchema } from "@/lib/validation";
import { requireUser } from "@/server/next";

export const metadata = { title: "New posts" };

export default async function NewPostsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const viewer = await requireUser("/new-posts");
  const since = viewer.user.lastVisitAt ?? viewer.user.createdAt;
  return <ActivityList user={viewer.user} since={since} unreadOnly={false} page={pageSchema.parse((await searchParams).page)} title="New posts since your last visit" basePath="/new-posts" />;
}
