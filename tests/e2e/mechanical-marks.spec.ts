import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const PASSWORD = process.env.SEED_USER_PASSWORD ?? "ChangeMe!2026";
const GW200 = path.join(process.cwd(), "samples", "board", "GW-200");
const gerbers = () => readdirSync(GW200).map((f) => path.join(GW200, f));

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("purchasing@ems.local");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
}

test("Mechanical parts: mark a standoff on the board in 2D, turn it, remove it", async ({ page }) => {
  test.setTimeout(600_000);
  await login(page);

  // A throwaway BoM made from the repository's sample Gerbers.
  await page.goto("/boms/new");
  await page.getByLabel("Board files").setInputFiles(gerbers());
  await page.getByLabel("Project / product").fill(`E2E marks ${Date.now().toString(36).slice(-5)}`);
  await page.getByLabel("Assembly / BoM name").fill("Throwaway marks board");
  await page.getByLabel("Revision").fill("X");
  await page.getByRole("button", { name: "Read the board and check the process" }).click();
  await expect(page).toHaveURL(/\/match$/, { timeout: 180_000 });
  const base = page.url().replace(/\/match$/, "");

  try {
    // The old address of the step opens the section under the components (Phase 83).
    await page.goto(`${base}/mechanical`);
    await expect(page).toHaveURL(/\/build\/parts#mechanical$/);
    const panel = page.getByRole("complementary", { name: "Mark mechanical parts" });
    await expect(panel).toBeVisible({ timeout: 60_000 });

    // A standoff by size, on the bottom, marked in the flat drawing.
    await panel.getByRole("radio", { name: "Screw, standoff, nut or washer" }).click();
    await panel.getByLabel("Part").selectOption("standoff");
    await panel.getByLabel("Length, mm").selectOption("15");
    await panel.getByRole("radio", { name: "Bottom" }).click();
    const section = page.locator("#mechanical");
    await section.getByRole("button", { name: "2D", exact: true }).click();
    await panel.getByRole("button", { name: "Mark on the board" }).click();
    const drawing = section.getByRole("img", { name: /^2D layout of/ });
    await expect(drawing).toBeVisible();
    const box = (await drawing.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await expect(panel.getByRole("status")).toContainText("MP1 marked on the bottom", { timeout: 60_000 });
    await panel.getByRole("button", { name: "Stop marking" }).click();
    await expect(panel.getByRole("listitem").filter({ hasText: "MP1" })).toContainText("bottom · 0°", { timeout: 60_000 });

    // Turned a quarter, then removed.
    await panel.getByRole("button", { name: "Turn MP1 a quarter" }).click();
    await expect(panel.getByRole("listitem").filter({ hasText: "MP1" })).toContainText("90°", { timeout: 60_000 });
    await panel.getByRole("button", { name: "Remove MP1" }).click();
    await expect(panel.getByText("Nothing marked yet.")).toBeVisible({ timeout: 60_000 });
  } finally {
    // The throwaway BoM goes, whatever happened.
    await page.goto(base);
    await page.getByRole("region", { name: "Files" }).getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByLabel(/^Type .* to confirm$/).fill("X");
    await page.getByRole("dialog").getByRole("button", { name: /Delete the BoM|Delete this revision/ }).click();
    await expect(page).toHaveURL(/\/boms$/, { timeout: 60_000 });
  }
});
