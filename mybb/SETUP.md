# Haunted Forum on MyBB

How to move forum.hauntedalaskan.com from the Cloudflare Worker to a fresh MyBB install on shared PHP hosting.

Files in this folder:

- `images/groups/`: the five group badges (owner crown, administrator, moderator gavel, developer, VIP).
- `haunted-effects.css`: the animated name effects (fire, rainbow, gold, ice, toxic, blood, ghost, glow, sparkle, neon, glitch, shadow).

## 1. Get hosting

Pick a shared host that offers PHP 8 and MySQL/MariaDB. Hosts with the **Softaculous** installer list MyBB as a one-click install, which is the easiest route. Any host with a file manager and phpMyAdmin also works.

## 2. Install MyBB

**One-click (Softaculous):**

1. In your hosting control panel, open Softaculous and choose **MyBB**.
2. Domain: `forum.hauntedalaskan.com` (add it as a subdomain in the control panel first if asked). Directory: leave it empty so the forum sits at the root.
3. Board name: `Haunted Forum`. Set your admin username, password and email.
4. Install. Softaculous creates the database for you.

**Manual:**

1. Download the latest MyBB 1.8 from https://mybb.com/download/ and unzip it.
2. Upload the contents of the `Upload` folder to the subdomain's web folder.
3. Rename `inc/config.default.php` to `inc/config.php`.
4. In the control panel, create a MySQL database and a user with all privileges on it.
5. Visit `https://forum.hauntedalaskan.com/install/` and follow the installer, using that database.
6. Delete the `install` folder when it tells you to.

## 3. Point the domain at the host

The domain currently goes to the Cloudflare Worker. Do this in the Cloudflare dashboard:

1. **Workers & Pages > emberboard > Settings > Domains & Routes**: remove `forum.hauntedalaskan.com`.
2. **DNS > Records > Add record**: type `A`, name `forum`, IPv4 address = your host's server IP (shown in the hosting control panel). Leave the orange cloud (Proxied) on.
3. **SSL/TLS > Overview**: set the mode to **Full**. Most hosts give the subdomain a free certificate automatically (AutoSSL or Let's Encrypt in the control panel). If yours doesn't, turn it on there.
4. In MyBB **Admin CP > Configuration > Settings > General Configuration**, check that the Board URL is `https://forum.hauntedalaskan.com`.

## 4. Groups and badges

MyBB comes with these groups (ID in brackets): Guests (1), Registered (2), Super Moderators (3), Administrators (4), Awaiting Activation (5), Moderators (6), Banned (7). Create **Owner**, **Developer** and **VIP** in **Admin CP > Users & Groups > Groups > Add New User Group**.

Upload the badges first: in the host's file manager, upload the `images/groups` folder into the forum's `images` folder, so the files end up at `images/groups/crown-shield.png` and so on.

Then edit each group (**Admin CP > Users & Groups > Groups**, then the group) and set:

| Group | Group Image | Username Style |
| --- | --- | --- |
| Owner | `images/groups/crown-shield.png` | `<span class="fx fx-gold"><strong>{username}</strong></span>` |
| Administrators | `images/groups/administrator-shield.png` | `<span class="fx fx-glow" style="color:#E5484D;--fx-color:#E5484D"><strong>{username}</strong></span>` |
| Super Moderators, Moderators | `images/groups/gavel-shield.png` | `<span class="fx fx-fire"><strong>{username}</strong></span>` |
| Developer | `images/groups/developer-shield.png` | `<span class="fx fx-glitch" style="color:#2FB36F;--fx-color:#2FB36F" data-text="{username}"><strong>{username}</strong></span>` |
| VIP | `images/groups/vip-shield.png` | `<span class="fx fx-rainbow"><strong>{username}</strong></span>` |

Swap any effect for another from the list at the top of `haunted-effects.css`: `fx-fire`, `fx-rainbow`, `fx-gold`, `fx-ice`, `fx-toxic`, `fx-blood`, `fx-ghost`, `fx-glow`, `fx-sparkle`, `fx-neon`, `fx-glitch`, `fx-shadow`. Glow, sparkle, neon and glitch take their colour from `--fx-color`.

To make yourself Owner: **Admin CP > Users & Groups > Users**, edit your account and set the Primary User Group to Owner. Give the Owner group the same admin permissions as Administrators (copy them on the group's **Users & Permissions** and **Admin Permissions** tabs).

## 5. Add the effects stylesheet

1. **Admin CP > Templates & Style > Themes**, and open your theme (usually "Default").
2. **Add Stylesheet**. Name it `haunted-effects.css`, attach it to `global`, and paste in the contents of `haunted-effects.css`.
3. Save. Effects now show wherever MyBB prints a styled username: posts, thread lists, Who's Online, the stats on the index.

**Effects on member titles (optional).** MyBB escapes titles, so add the effect in the template instead. In **Templates & Style > Templates**, open your theme's templates, then **Post Bit Templates**. In `postbit` and `postbit_classic`, find `{$post['usertitle']}` and replace it with:

```html
<span class="fx-title-g{$post['usergroup']}">{$post['usertitle']}</span>
```

Then add rules like these to `haunted-effects.css`, using each group's ID from the Groups list:

```css
.fx-title-g4 { display: inline-block; text-shadow: 0 0 4px #E5484D, 0 0 10px #E5484D; }
.fx-title-g6 { display: inline-block; color: #ff7a00; }
```

## 6. Recreate the forum structure

In **Admin CP > Forums & Posts > Add New Forum**, create your categories (type Category) and the forums inside them. Set who can see and post in each forum on the forum's **Permissions** tab.

## 7. Settings worth changing

- **Configuration > Settings > General Configuration**: board name `Haunted Forum`, contact email.
- **Configuration > Settings > User Registration and Profile Options**: registration type **Send Email Verification**.
- **Configuration > Settings > Captcha**: MyBB supports reCAPTCHA and hCaptcha. Create keys at https://www.hcaptcha.com or https://www.google.com/recaptcha and paste them here.
- **Configuration > Settings > Mail Settings**: use your host's email account (SMTP details are in the hosting control panel) so verification emails arrive.
- **Configuration > Settings > Reputation**: on by default.

Features from the old forum that MyBB needs plugins for (search https://community.mybb.com/mods.php):

- Live shoutbox: "DVZ Shoutbox".
- Credits and upgrades: "NewPoints".

## 8. Child safety reporting

MyBB has no built-in NCMEC tool. If a moderator finds apparent child sexual abuse material:

1. Don't delete it and don't share it. Use **Moderator Tools > Soft Delete** (or unapprove) so members can't see it, and ban the account.
2. An admin reports it at https://report.cybertip.org/ with the post URL, the poster's username, email and IP addresses (shown in the Admin CP user profile and post IPs).
3. Keep the post, its attachments and the account for at least one year after the report. Don't purge them during that time.

## 9. Shut down the old forum (once MyBB is live)

The old Worker keeps running until you remove it. In the old forum folder:

```bash
npx wrangler delete
```

Then, in the Cloudflare dashboard, delete the `emberboard` D1 database, the `emberboard-uploads` R2 bucket and the KV namespace if you no longer need them. Deleting them is permanent, so export anything you want to keep first.
