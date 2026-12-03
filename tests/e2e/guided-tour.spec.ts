import { expect, test } from "@playwright/test";

const PASSWORD = process.env.SEED_USER_PASSWORD ?? "ChangeMe!2026";

test("Guided tour: from the tour page through the overview and one BoM to the end, then Esc", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/login");
  await page.getByLabel("Email").fill("purchasing@ems.local");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();

  await page.goto("/tour");
  await page.getByRole("button", { name: /Start the guided tour/ }).click();
  const titles: string[] = [];
  for (let i = 0; i < 30; i++) {
    await expect(page.locator('[role="dialog"].tour-card-in')).toBeVisible({ timeout: 30_000 });
    titles.push((await page.locator("#tour-title").textContent()) ?? "");
    const next = page.getByRole("button", { name: /^(Next|Finish)/ });
    const finish = /Finish/.test((await next.textContent()) ?? "");
    await next.click();
    if (finish) break;
  }
  expect(titles[0]).toBe("Four parts, one tool");
  expect(titles.at(-1)).toBe("That is the tour");
  await expect(page.locator("#tour-title")).toHaveCount(0);
  await expect(page).toHaveURL(/\/tour$/);

  // Started again, the keys move it and Esc ends it.
  await page.getByRole("button", { name: /Start the guided tour/ }).click();
  await expect(page.locator('[role="dialog"].tour-card-in')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#tour-title")).toHaveText("The day in four numbers", { timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(page.locator("#tour-title")).toHaveCount(0);
});
