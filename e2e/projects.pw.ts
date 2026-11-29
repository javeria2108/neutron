import { expect, test } from "@playwright/test";

for (const [code, message] of [
  ["OPERATION_NOT_ALLOWED", "Email/password authentication is disabled"],
  ["CONFIGURATION_NOT_FOUND", "Firebase Authentication is not set up for this project"],
]) test(`sign-up explains Firebase ${code}`, async ({ page }) => {
  await page.route(url => url.pathname.endsWith("/accounts:signUp"), route => route.fulfill({
    status: 400, json: { error: { message: code } },
  }));
  await page.goto("/sign-up");
  await page.getByLabel("Email").fill("tester@example.invalid");
  await page.getByLabel("Password").fill("Valid-test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText(message);
});

test("guest can open the studio, save and reopen a project with conversation history", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "See what breaks before you build." })).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Sign in to Neutron" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await page.getByRole("link", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/sign-up$/);
  await expect(page.getByRole("heading", { name: "Create your Neutron account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await page.getByRole("link", { name: "Neutron", exact: true }).click();
  await page.getByRole("link", { name: "Try the studio" }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("dialog", { name: "Sign in to Neutron" })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByLabel("Architecture prompt").fill("Enable the circuit breaker between Orders and Database");
  await page.getByRole("button", { name: "Preview edit" }).click();
  await page.getByRole("button", { name: "Apply to draft" }).click();
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByLabel("Project name").fill("Saved checkout");
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByText("Saved on this browser.")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export project" }).click();
  const exported = await download;
  expect(exported.suggestedFilename()).toMatch(/^neutron-.+\.json$/);
  const path = await exported.path();
  expect(path).toBeTruthy();
  await page.reload();
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "Saved checkout" }).click();
  await expect(page.getByRole("heading", { name: "Saved checkout" })).toBeVisible();
  await page.getByText("Conversation history", { exact: true }).click();
  await expect(page.getByText(/You Enable the circuit breaker between Orders and Database/)).toBeVisible();
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByLabel("Import project").setInputFiles(path!);
  await expect(page.getByText("Imported into the studio. Save to keep a copy.")).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("link", { name: "Neutron home" }).click();
  await expect(page.getByRole("heading", { name: "21 component types" })).toBeVisible();
});
