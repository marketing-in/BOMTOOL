/**
 * Measures the letter shapes of TrueType silkscreen lettering for src/lib/board/silk-font.ts (the TRUETYPE table).
 *
 * CAM tools export TrueType text (Altium's default is Arial) as filled outlines; the silkscreen reader thins each
 * filled letter to its centre line (`lettersInGrid`) and compares that with its letter shapes. This draws every
 * capital and digit of a font large in Chrome, thins it with the reader's own function, and prints the centre lines
 * in silk-font's units (capital height 100, baseline 0, x from the letter's left edge) — so a template is exactly what
 * the reader makes of that letter. Run it again only to add a font:
 *
 *   npx tsx scripts/truetype-glyphs.ts "Arial" "bold Arial"
 */
import { chromium } from "@playwright/test";
import { lettersInGrid } from "@/lib/board/silk-read";

const CHARS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];
/** The reader draws a filled letter at eight cells to its stroke width (CELLS_PER_STROKE): so is each font here. */
const CELLS_PER_STROKE = 8;

async function main() {
  const fonts = process.argv.slice(2);
  if (!fonts.length) throw new Error('Name the fonts, e.g. "Arial" "bold Arial"');
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  for (const font of fonts) {
    console.log(`// ${font}`);
    const draw = (ch: string, size: number) =>
      page.evaluate(
        ({ ch, font, size }) => {
          const c = document.createElement("canvas");
          c.width = size * 1.5;
          c.height = size * 1.5;
          const g = c.getContext("2d")!;
          g.fillStyle = "#fff";
          g.fillRect(0, 0, c.width, c.height);
          g.fillStyle = "#000";
          // "bold Arial" → "bold 40px Arial": the weight goes before the size in a CSS font.
          const [, weight = "", family] = font.match(/^(bold\s+)?(.*)$/)!;
          g.font = `${weight}${size}px ${family}`;
          g.textBaseline = "alphabetic";
          g.fillText(ch, size * 0.25, size * 1.2);
          const px = g.getImageData(0, 0, c.width, c.height).data;
          const ink: number[] = [];
          for (let k = 0; k < px.length; k += 4) ink.push(px[k] < 128 ? 1 : 0);
          return { w: c.width, h: c.height, data: ink };
        },
        { ch, font, size },
      );
    // The size at which an I's stem is eight cells wide.
    const probe = await draw("I", 200);
    let stem = 0;
    for (let j = 0; j < probe.h; j++) {
      let n = 0;
      for (let i = 0; i < probe.w; i++) n += probe.data[j * probe.w + i];
      stem = Math.max(stem, n);
    }
    const size = Math.round((200 * CELLS_PER_STROKE) / stem);
    for (const ch of CHARS) {
      const { w, h, data } = await draw(ch, size);
      // Row 0 at the bottom, as the reader's grid has it.
      const img = new Uint8Array(w * h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) img[j * w + i] = data[(h - 1 - j) * w + i];
      const letters = lettersInGrid(img, w, h);
      const l = letters.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0];
      const tall = l.y1 - l.y0;
      const d = l.lines.map((line) => line.map(([x, y]) => `${Math.round(((x - l.x0) * 100) / tall)},${Math.round(((y - l.y0) * 100) / tall)}`).join(" ")).join("|");
      console.log(`  ${/\d/.test(ch) ? `"${ch}"` : ch}: ["${d}"],`);
    }
  }
  await browser.close();
}

main();
