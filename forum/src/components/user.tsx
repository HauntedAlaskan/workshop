import Link from "next/link";
import type { CSSProperties } from "react";
import type { Group } from "@/db/schema";
import { effectClass } from "@/lib/effects";

export type GroupMap = Map<number, Group>;

export function groupStyleClass(g?: Pick<Group, "styleBold" | "styleItalic"> | null) {
  return `${g?.styleBold ? "font-bold" : ""} ${g?.styleItalic ? "italic" : ""}`;
}

/** Inline style for a group colour, also exposed as --fx-color for effects that use it. */
export function groupColorStyle(color: string | null | undefined): CSSProperties | undefined {
  return color ? ({ color, "--fx-color": color } as CSSProperties) : undefined;
}

/** Username styled with the user's display group (colour, bold, italic and name effect). */
export function UserLink({ id, username, group, className = "" }: { id: number | null | undefined; username: string | null | undefined; group?: Group | null; className?: string }) {
  if (!id || !username) return <span className="muted">Guest</span>;
  return (
    <Link
      href={`/user/${id}`}
      className={`hover:underline ${groupStyleClass(group)} ${effectClass(group?.nameEffect)} ${className}`}
      style={groupColorStyle(group?.color)}
      data-text={username}
    >
      {username}
    </Link>
  );
}

/** A member title (custom or from the group) with the group's title effect. */
export function TitleText({ text, group, className = "" }: { text: string; group?: Pick<Group, "color" | "titleEffect"> | null; className?: string }) {
  const fx = effectClass(group?.titleEffect);
  return (
    <span className={`${fx} ${className}`} style={fx ? groupColorStyle(group?.color) : undefined} data-text={text}>
      {text}
    </span>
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
      <TitleText text={group.userTitle} group={group} />
    </span>
  );
}
