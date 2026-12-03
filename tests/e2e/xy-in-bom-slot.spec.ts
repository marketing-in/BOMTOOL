import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = process.env.SEED_USER_PASSWORD ?? "ChangeMe!2026";
const GW200 = path.join(process.cwd(), "samples", "board", "GW-200");
const XY = path.join(GW200, "GW200_PickPlace.csv");

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("purchasing@ems.local");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
}

async function fill(page: Page, name: string) {
  await page.getByLabel("Project / product").fill(`E2E xy ${Date.now().toString(36).slice(-5)}`);
  await page.getByLabel("Assembly / BoM name").fill(name);
  await page.getByLabel("Revision").fill("X");
}

test("a placement (XY) file given as the BoM is read as the board's placements", async ({ page }) => {
  test.setTimeout(600_000);
  await login(page);

  // Alone, it is named for what it is.
  await page.goto("/boms/new");
  await page.getByLabel("BoM file").setInputFiles(XY);
  await fill(page, "Throwaway xy alone");
  await page.locator('button[type="submit"]').last().click();
  await expect(page.getByText(/is a placement \(XY\) file/)).toBeVisible({ timeout: 60_000 });

  // With the Gerbers, it places the board's parts and the footprint check opens.
  await page.goto("/boms/new");
  await page.getByLabel("BoM file").setInputFiles(XY);
  await page.getByLabel("Board files").setInputFiles(readdirSync(GW200).filter((f) => f !== path.basename(XY)).map((f) => path.join(GW200, f)));
  await fill(page, "Throwaway xy board");
  await page.locator('button[type="submit"]').last().click();
  await expect(page).toHaveURL(/\/match$/, { timeout: 240_000 });
  const base = page.url().replace(/\/match$/, "");
  try {
    await expect(page.getByRole("img", { name: /% of designators match/ })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/no board to compare/i)).toHaveCount(0);
  } finally {
    await page.goto(base);
    await page.getByRole("region", { name: "Files" }).getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByLabel(/^Type .* to confirm$/).fill("X");
    await page.getByRole("dialog").getByRole("button", { name: /Delete the BoM|Delete this revision/ }).click();
    await expect(page).toHaveURL(/\/boms$/, { timeout: 60_000 });
  }
});
