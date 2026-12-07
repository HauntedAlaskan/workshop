import { expect, test, type Page } from "@playwright/test";

/**
 * Full member journey on a fresh board:
 * register → verify email (dev mailbox) → start a thread → second member replies → private message.
 */

const run = Date.now().toString(36).slice(-6);
const alice = { username: `alice_${run}`, email: `alice_${run}@example.test`, password: "alice-password-123" };
const bob = { username: `bob_${run}`, email: `bob_${run}@example.test`, password: "bob-password-1234" };
const GENERAL_FORUM = 3;

async function ready(page: Page) {
  await page.waitForSelector("html[data-hydrated]");
}

async function register(page: Page, u: typeof alice) {
  await page.goto("/register");
  await ready(page);
  await page.getByLabel("Username").fill(u.username);
  await page.getByLabel("Email").fill(u.email);
  await page.getByLabel("Password", { exact: true }).fill(u.password);
  await page.getByLabel("Confirm password").fill(u.password);
  await page.getByRole("button", { name: "Register" }).click();
  await page.waitForURL("**/welcome");
}

async function verify(page: Page, u: typeof alice) {
  await page.goto("/dev/mail");
  const mail = page.getByTestId("dev-mail").filter({ has: page.getByTestId("dev-mail-to").getByText(u.email, { exact: true }) }).first();
  await expect(mail).toBeVisible();
  const body = await mail.getByTestId("dev-mail-body").innerText();
  const link = body.match(/https?:\/\/\S+\/verify-email\?token=\S+/)?.[0];
  expect(link, "verification link in email").toBeTruthy();
  await page.goto(new URL(link!).pathname + new URL(link!).search);
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
}

async function login(page: Page, u: typeof alice) {
  await page.context().clearCookies();
  await page.goto("/login");
  await ready(page);
  await page.getByLabel("Username or email").fill(u.username);
  await page.getByLabel("Password").fill(u.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

test("register → verify → post → reply → private message", async ({ page }) => {
  const title = `Hello from ${alice.username}`;

  // 1. Alice registers and verifies her email.
  await register(page, alice);
  await verify(page, alice);

  // 2. Alice starts a thread with BBCode.
  await page.goto(`/forum/${GENERAL_FORUM}/new`);
  await ready(page);
  await page.getByLabel("Title").fill(title);
  await page.locator("#ed-content").fill("First post with [b]bold[/b] text.");
  await page.getByRole("button", { name: "Post thread" }).click();
  await page.waitForURL(/\/thread\/\d+/);
  const threadUrl = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.locator("article strong", { hasText: "bold" })).toBeVisible();

  // 3. Bob registers, verifies and replies.
  await page.context().clearCookies();
  await register(page, bob);
  await verify(page, bob);
  await page.goto(threadUrl);
  await ready(page);
  await page.locator("#ed-content").fill(`Welcome, @${alice.username}!`);
  await page.getByRole("button", { name: "Post reply" }).click();
  await expect(page.locator("article", { hasText: `Welcome, @${alice.username}!` })).toBeVisible();

  // 4. Bob sends Alice a private message.
  await page.goto(`/messages/new?to=${alice.username}`);
  await ready(page);
  await page.getByLabel("Subject").fill("Nice thread");
  await page.locator("#ed-content").fill("Thanks for starting the discussion.");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.waitForURL(/\/messages\/\d+/);
  await expect(page.getByText("Thanks for starting the discussion.")).toBeVisible();

  // 5. Alice sees the reply and the message.
  await login(page, alice);
  await page.goto("/notifications");
  await expect(page.getByText(bob.username).first()).toBeVisible();
  await page.goto("/messages");
  await page.getByRole("link", { name: "Nice thread" }).click();
  await expect(page.getByText("Thanks for starting the discussion.")).toBeVisible();
  await page.locator("#ed-content").fill("You're welcome!");
  await page.getByRole("button", { name: /Send|Reply/ }).last().click();
  await expect(page.getByText("You're welcome!")).toBeVisible();

  await page.goto(threadUrl);
  await expect(page.locator("article")).toHaveCount(2);
});
