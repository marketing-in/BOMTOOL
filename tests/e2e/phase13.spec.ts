import { expect, test, type Page } from "@playwright/test";

const PASSWORD = process.env.SEED_USER_PASSWORD ?? "ChangeMe!2026";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("purchasing@ems.local");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
}

test("build: choose the board, a line's source and the box, then price it in the estimate", async ({ page }) => {
  test.setTimeout(480_000);
  await login(page);
  await page.goto("/boms");
  await page.getByText("GW-200 Main Board").first().click();
  const steps = page.getByRole("navigation", { name: /^Process for/ });

  // 1 · Bare board — step 5: fabs with prices per quantity; choose one and type in its quote.
  await steps.getByRole("link", { name: /Bare board/ }).click();
  await expect(page).toHaveURL(/\/build\/board$/);
  await expect(page.getByRole("heading", { level: 1, name: "5. Bare board" })).toBeVisible();
  const bare = page.getByRole("region", { name: "Bare board", exact: true });
  await expect(bare.getByRole("heading", { name: "Where the bare board comes from" })).toBeVisible();
  // The view offers the bare board only (no assembled board, no box), in 3D or flat.
  const modes = bare.getByRole("radiogroup", { name: "View mode" });
  await expect(modes.getByRole("radio")).toHaveText(["Bare board", "Layers"]);
  await bare.getByRole("group", { name: "Drawing" }).getByRole("button", { name: "2D" }).click();
  await expect(bare.getByRole("img", { name: "The bare board flat, top side" })).toBeVisible();
  await bare.getByRole("radiogroup", { name: "Side" }).getByRole("radio", { name: "Bottom" }).click();
  await expect(bare.getByRole("img", { name: "The bare board flat, bottom side" })).toBeVisible();
  await bare.getByRole("group", { name: "Drawing" }).getByRole("button", { name: "3D" }).click();
  const chennai = bare.getByRole("row", { name: /Chennai Circuits/ });
  // Re-runs on the same database find it chosen already.
  const chooseFab = chennai.getByRole("button", { name: /^(Choose|Confirm)$/ });
  if (await chooseFab.count()) await chooseFab.click();
  await expect(chennai.getByText("Chosen")).toBeVisible();
  await chennai.getByRole("button", { name: /^(Enter|Change) their quote$/ }).click();
  await chennai.getByLabel("₹ per board, landed").fill("150");
  await chennai.getByLabel("Tooling ₹").fill("4000");
  await chennai.getByLabel("Lead, days").fill("10");
  await chennai.getByRole("button", { name: "Save quote" }).click();
  await expect(chennai.getByText("Their quote")).toBeVisible();

  // 2 · Components — step 6: pick a line, use a distributor offer for it.
  await steps.getByRole("link", { name: /Components/ }).click();
  await expect(page).toHaveURL(/\/build\/parts$/);
  await expect(page.getByRole("heading", { name: "Where it comes from — choose a source" })).toBeVisible();
  const lines = page.getByRole("list", { name: "BoM lines" });
  await lines.getByRole("link").nth(1).click();
  // Wait for line 2's own details before choosing, not the first line's still on screen.
  await expect(page).toHaveURL(/line=/);
  await expect(page.getByRole("heading", { level: 2, name: /^Line 2 / })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Risk analysis" })).toBeVisible();
  await page.getByRole("button", { name: "Use", exact: true }).first().click();
  await expect(page.getByText("Chosen", { exact: true }).first()).toBeVisible();
  await expect(lines.getByRole("link").nth(1).getByText(/· chosen/)).toBeVisible();

  // 3 · Box — no longer a step: reached from the Box link on step 7; the extruded type, a catalogue box that fits.
  await steps.getByRole("link", { name: /Estimate/ }).click();
  await expect(page).toHaveURL(/\/feasibility$/);
  await page.getByRole("link", { name: /^Box / }).click();
  await expect(page).toHaveURL(/\/build\/box$/);
  await expect(page.getByRole("navigation", { name: "Box types" })).toBeVisible();
  await page.getByRole("link", { name: /^Extruded aluminium/ }).click();
  const box = page.getByRole("row", { name: /Hammond 1455N1201/ });
  const chooseBox = box.getByRole("button", { name: /^(Choose|Confirm)$/ });
  if (await chooseBox.count()) await chooseBox.click();
  await expect(box.getByText("Chosen")).toBeVisible();

  // 4 · Estimate — step 7 is one section now: no quote to issue. The price of a board is there, and the build
  // quantities and plant rates it is worked out from sit under the last fold.
  await steps.getByRole("link", { name: /Estimate/ }).click();
  await expect(page).toHaveURL(/\/feasibility$/);
  await expect(page.getByRole("heading", { level: 1, name: "7. Estimate" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "On this page" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Issue quote" })).toHaveCount(0);
  await expect(page.getByText("Price a board").first()).toBeVisible();
  // A price only: no sign-off gates, and the chosen box named on its link.
  await expect(page.getByRole("heading", { name: "Gates" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Box .*1455N1201/ })).toBeVisible();
  const rates = page.locator("details#rates");
  await rates.locator("summary").click();
  await expect(rates.getByLabel("Build quantities")).toBeVisible();
  await expect(rates.getByRole("button", { name: "Re-price" })).toBeVisible();
  await expect(rates.getByRole("button", { name: "Save rates" })).toBeVisible();

  // The quotation's old addresses open the estimate.
  const id = page.url().match(/\/boms\/([^/]+)\//)![1];
  await page.goto(`/boms/${id}/build/quote`);
  await expect(page).toHaveURL(/\/feasibility#estimate$/);
  await page.goto(`/boms/${id}/build/print`);
  await expect(page).toHaveURL(/\/feasibility#estimate$/);
});
