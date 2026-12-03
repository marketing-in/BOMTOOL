import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = process.env.SEED_USER_PASSWORD ?? "ChangeMe!2026";
const GW200 = path.join(process.cwd(), "samples", "board", "GW-200");
const BOM = path.join(process.cwd(), "samples", "boms", "NIM-GW200-PCBA_revB.csv");

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("purchasing@ems.local");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
}

test("Footprint check: a problem clicked flies the 3D board to it; not a problem, all of them, and undo", async ({ page }) => {
  test.setTimeout(600_000);
  await login(page);

  // A throwaway BoM: the sample BoM with its Gerbers.
  await page.goto("/boms/new");
  await page.getByLabel("BoM file").setInputFiles(BOM);
  await page.getByLabel("Board files").setInputFiles(readdirSync(GW200).map((f) => path.join(GW200, f)));
  await page.getByLabel("Project / product").fill(`E2E calls ${Date.now().toString(36).slice(-5)}`);
  await page.getByLabel("Assembly / BoM name").fill("Throwaway calls board");
  await page.getByLabel("Revision").fill("X");
  await page.locator('button[type="submit"]').last().click();
  await expect(page).toHaveURL(/\/match$/, { timeout: 240_000 });
  const base = page.url().replace(/\/match$/, "");

  try {
    const toFix = page.getByRole("region", { name: /^To fix or check/ });
    await expect(toFix).toBeVisible({ timeout: 60_000 });

    // 1 · A designator in the table brings the board into view in 3D and pins that part's card.
    const first = toFix.locator('button[title^="Show "]').first();
    const ref = (await first.textContent())!.trim();
    await first.click();
    const board = page.getByRole("figure", { name: /^The board in 3D/ });
    await expect(board).toBeInViewport({ timeout: 10_000 });
    await expect(board.locator('[aria-live="polite"]').filter({ hasText: ref })).toBeVisible({ timeout: 10_000 });

    // 2 · One row not a problem: it moves to "Marked not a problem" at once, and in the mismatches too.
    await toFix.getByRole("button", { name: "Not a problem", exact: true }).first().click();
    const waived = page.locator("details", { hasText: "Marked not a problem" }).first();
    await expect(waived).toBeVisible({ timeout: 5_000 });
    await expect(page.getByRole("heading", { name: "Marked not a problem", level: 3 })).toBeVisible();

    // 3 · The rest at once, from the header — at a person's pace. Nothing is left to fix.
    await page.waitForTimeout(3_000);
    await toFix.getByRole("button", { name: /^All not a problem/ }).click();
    await expect(toFix).toBeHidden({ timeout: 5_000 });
    await expect(page.getByRole("img", { name: /match or are marked not a problem$/ })).toBeVisible();

    // 4 · The calls were saved: they are there after a reload.
    await page.waitForTimeout(1_500);
    await page.reload();
    await expect(page.getByRole("img", { name: /match or are marked not a problem$/ })).toBeVisible({ timeout: 60_000 });
    await expect(toFix).toBeHidden();

    // 5 · Undo all: the problems are back, and stay back after a reload.
    await page.waitForTimeout(3_000);
    await page.locator("details", { hasText: "Marked not a problem" }).first().getByRole("button", { name: /^Undo all/ }).click();
    await expect(toFix).toBeVisible({ timeout: 5_000 });
    await page.waitForTimeout(1_500);
    await page.reload();
    await expect(toFix).toBeVisible({ timeout: 60_000 });
  } finally {
    await page.goto(base);
    await page.getByRole("region", { name: "Files" }).getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByLabel(/^Type .* to confirm$/).fill("X");
    await page.getByRole("dialog").getByRole("button", { name: /Delete the BoM|Delete this revision/ }).click();
    await expect(page).toHaveURL(/\/boms$/, { timeout: 60_000 });
  }
});
