import Link from "next/link";
import type { Group } from "@/db/schema";

export type GroupMap = Map<number, Group>;

export function groupStyleClass(g?: Pick<Group, "styleBold" | "styleItalic"> | null) {
  return `${g?.styleBold ? "font-bold" : ""} ${g?.styleItalic ? "italic" : ""}`;
}

/** Username styled with the user's display group (color/bold/italic). */
export function UserLink({ id, username, group, className = "" }: { id: number | null | undefined; username: string | null | undefined; group?: Group | null; className?: string }) {
  if (!id || !username) return <span className="muted">Guest</span>;
  return (
    <Link href={`/user/${id}`} className={`hover:underline ${groupStyleClass(group)} ${className}`} style={group?.color ? { color: group.color } : undefined}>
      {username}
    </Link>
  );
}

export function avatarUrl(key: string | null | undefined) {
  return key ? `/files/${key}` : null;
}

export function Avatar({ user, size = 48 }: { user: { username: string; avatarKey?: string | null }; size?: number }) {
  const url = avatarUrl(user.avatarKey);
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" width={size} height={size} className="rounded-md object-cover" style={{ width: size, height: size }} />;
  }
  const letter = (user.username[0] ?? "?").toUpperCase();
  const hue = [...user.username].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return (
    <span
      aria-hidden
      className="inline-flex select-none items-center justify-center rounded-md font-bold text-white"
      style={{ width: size, height: size, background: `hsl(${hue} 55% 45%)`, fontSize: size * 0.45 }}
    >
      {letter}
    </span>
  );
}

export function GroupBadge({ group }: { group: Group }) {
  if (group.badgeKey) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={`/files/${group.badgeKey}`} alt={group.name} className="h-5" />;
  }
  if (!group.userTitle) return null;
  return (
    <span className="badge" style={{ background: group.color ? `${group.color}22` : "var(--panel-2)", color: group.color || "var(--muted)" }}>
      {group.userTitle}
    </span>
  );
}
