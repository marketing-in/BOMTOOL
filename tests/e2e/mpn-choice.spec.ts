import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";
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

/** The sample BoM with two part numbers for U2 (one cell, "A / B") and an alternates column. */
function bomWithOptions(): Buffer {
  const lines = readFileSync(BOM, "utf8").trimEnd().split("\n");
  const out = lines.map((l, i) => {
    if (i === 0) return `${l},Alternate MPN`;
    const cells = l.split(",");
    if (cells[1] === "U2") cells[3] = "STM32G431CBU6 / STM32G431CBT6";
    return `${cells.join(",")},`;
  });
  return Buffer.from(out.join("\n") + "\n");
}

/** The sample Gerbers the way customers send them now and then: a zip with a folder holding another zip. */
function nestedGerbers(): Buffer {
  const inner = zipSync(Object.fromEntries(readdirSync(GW200).map((f) => [`out/${f}`, new Uint8Array(readFileSync(path.join(GW200, f)))])));
  return Buffer.from(zipSync({ "GW-200 fab/gerbers.zip": inner, "GW-200 fab/readme.txt": new TextEncoder().encode("fab notes") }));
}

test("a zip in a zip is read, and a line that offers two part numbers takes the one chosen", async ({ page }) => {
  test.setTimeout(600_000);
  await login(page);
  await page.goto("/boms/new");
  await page.getByLabel("BoM file").setInputFiles({ name: "gw200-alts.csv", mimeType: "text/csv", buffer: bomWithOptions() });
  await page.getByLabel("Board files").setInputFiles({ name: "gw200-gerbers.zip", mimeType: "application/zip", buffer: nestedGerbers() });
  await page.getByLabel("Project / product").fill(`E2E mpn ${Date.now().toString(36).slice(-5)}`);
  await page.getByLabel("Assembly / BoM name").fill("Throwaway mpn board");
  await page.getByLabel("Revision").fill("X");
  await page.locator('button[type="submit"]').last().click();
  await expect(page).toHaveURL(/\/(match|map)$/, { timeout: 240_000 });
  const base = page.url().replace(/\/(match|map)$/, "");
  try {
    expect(page.url()).toMatch(/\/match$/);
    // The board was read from the zip inside the zip: parts are placed.
    await expect(page.getByRole("figure", { name: /^The board in 3D/ }).or(page.getByRole("img", { name: /match/ })).first()).toBeVisible({ timeout: 60_000 });

    const choose = page.getByRole("region", { name: /^Choose the part/ });
    await expect(choose).toBeVisible();
    const group = choose.getByRole("radiogroup", { name: /^Part for line/ }).filter({ hasText: "STM32G431CBT6" });
    await expect(group.getByRole("radio")).toHaveCount(2);
    await expect(group.getByRole("radio", { name: /STM32G431CBU6/ })).toHaveAttribute("aria-checked", "true");

    // The other part number: the page is read again with it.
    await group.getByRole("radio", { name: /STM32G431CBT6/ }).click();
    await expect(page.getByRole("region", { name: /^Choose the part/ }).getByRole("radio", { name: /STM32G431CBT6/ })).toHaveAttribute("aria-checked", "true", { timeout: 120_000 });
  } finally {
    await page.goto(base);
    await page.getByRole("region", { name: "Files" }).getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByLabel(/^Type .* to confirm$/).fill("X");
    await page.getByRole("dialog").getByRole("button", { name: /Delete the BoM|Delete this revision/ }).click();
    await expect(page).toHaveURL(/\/boms$/, { timeout: 60_000 });
  }
});
