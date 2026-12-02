import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = process.env.SEED_USER_PASSWORD ?? "ChangeMe!2026";
const GW200 = path.join(process.cwd(), "samples", "board", "GW-200");
const gerbers = () => readdirSync(GW200).map((f) => path.join(GW200, f));
const BOM = path.join(process.cwd(), "samples", "boms", "NIM-GW200-PCBA_revB.csv");

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("purchasing@ems.local");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
}

test("The BoM's files: replace the BoM file and the Gerbers from step 1, each opens the footprint check; delete them", async ({ page }) => {
  test.setTimeout(600_000);
  await login(page);

  // A throwaway BoM made from Gerbers alone.
  await page.goto("/boms/new");
  await page.getByLabel("Board files").setInputFiles(gerbers());
  await page.getByLabel("Project / product").fill(`E2E files ${Date.now().toString(36).slice(-5)}`);
  await page.getByLabel("Assembly / BoM name").fill("Throwaway files board");
  await page.getByLabel("Revision").fill("X");
  await page.getByRole("button", { name: "Read the board and check the process" }).click();
  await expect(page).toHaveURL(/\/match$/, { timeout: 180_000 });
  const base = page.url().replace(/\/match$/, "");

  // 1 · Step 1 shows both files with Replace and Delete. Replacing the BoM file opens the footprint check.
  await page.goto(base);
  const files = page.getByRole("region", { name: "Files" });
  await expect(files.getByText("BoM file")).toBeVisible();
  await expect(files.getByText("Gerber files")).toBeVisible();
  await files.getByRole("button", { name: "Replace" }).first().click();
  await page.getByLabel("New BoM file").setInputFiles(BOM);
  await page.getByRole("button", { name: "Replace and check footprints" }).click();
  await expect(page).toHaveURL(/\/(match|map)$/, { timeout: 180_000 });
  await page.goto(base);
  await expect(page.getByRole("region", { name: "Files" }).getByText("NIM-GW200-PCBA_revB.csv")).toBeVisible();

  // 2 · Replacing the Gerbers opens the footprint check too.
  await page.getByRole("region", { name: "Files" }).getByRole("button", { name: "Replace" }).nth(1).click();
  await page.getByRole("dialog").getByLabel("Board files").setInputFiles(gerbers());
  await page.getByRole("dialog").getByRole("button", { name: /^Upload/ }).click();
  await expect(page).toHaveURL(/\/match$/, { timeout: 180_000 });

  // 3 · Delete the Gerbers, then the BoM, from step 1.
  await page.goto(base);
  await page.getByRole("region", { name: "Files" }).getByRole("button", { name: "Delete Gerbers" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete Gerbers" }).click();
  await expect(page.getByRole("region", { name: "Files" }).getByText("Not uploaded")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("region", { name: "Files" }).getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByLabel(/^Type .* to confirm$/).fill("X");
  await page.getByRole("dialog").getByRole("button", { name: /Delete the BoM|Delete this revision/ }).click();
  await expect(page).toHaveURL(/\/boms$/, { timeout: 60_000 });
});
