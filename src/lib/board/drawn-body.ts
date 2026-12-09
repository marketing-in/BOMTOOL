/**
 * The body the 3D view draws for a placed part (Phase 80). One routine for the viewer (src/server/board-view.ts) and
 * the aligner (src/server/placement-align.ts): the aligner turns a part until this body's own pins stand on the
 * land's pads, so it must lay down the very body the viewer will draw. Pure.
 */
import { bodyFor, bodyForLine, bodyFromCopper, fitToCopper, pinsToCopper, type BodySpec, type CopperFacts } from "./bodies";
import { bodyOnLand } from "./place-from-silk";
import { bodyFromFootprint, kindForLine } from "./find-parts";
import { lineMount, pinsFit } from "./footprint-match";

type Pkg = Parameters<typeof bodyFor>[0];

/** What a BoM line says of its part, as far as the body goes. */
export type DrawnLine = {
  rawMpn?: string | null;
  rawDescription?: string | null;
  rawPackage?: string | null;
  part?: { mpn: string; description?: string | null; category: { slug: string } } | null;
};

/** What a designator says a footprint holds (K relay, J connector …), for a line that has no part yet. */
export function footprintKind(ref: string, footprint: string) {
  const k = kindForLine(ref, footprint, null, null);
  return k && k !== "passive" ? k : undefined;
}

/** What the placement file itself says of the part: its pin count and whether it is surface-mount ("SMD") or through-hole ("THT"). */
export type FiledPart = { pins?: number | null; mount?: string | null };

/**
 * The file's own word against the part a line describes: fewer or more pads than the part has pins (a connector may
 * have a few mounting pads besides, a strip is cut to length), or a surface-mount land for a leaded part and the
 * other way round. A body with no set pin count (a module, a guess) contradicts nothing.
 */
function contradicts(body: BodySpec, file: FiledPart | null | undefined): boolean {
  // A guess has two pins by default; three or more on a body with no kind are a count the line gave ("9PIN SIP").
  if (!file || body.kind === "module" || body.noPins || (body.kind === "generic" && body.pins < 3)) return false;
  const pins = file.pins ?? 0;
  if (pins >= 1 && body.pins >= 1 && !pinsFit(body, pins) && !(body.kind === "connector" && pins > body.pins && pins <= body.pins + 4)) return true;
  const mount = lineMount(body, null);
  return (file.mount === "SMD" || file.mount === "THT") && !!mount && mount !== file.mount;
}

/**
 * The part's package; else what the BoM line's own words describe (an aluminium can, a finned heatsink, a Mini-Fit
 * header — src/knowledge/part-bodies.ts); else what the copper under it reads as (a known package, or sized from its
 * pads); else the footprint's name. A footprint name we cannot size is a guess the copper beats: a 3 × 3 mm block, or
 * the usual size of its kind (`assumed`).
 *
 * The land is what is built. A line the board contradicts is drawn from its land, not from its words: `offBom` — the
 * reading of the board reported the line (a description that slipped a row, a package from an older issue); or
 * `file` — the placement file gives the part another pin count or mounting than the described part has (a resistor's
 * line that says "MOSFET TO220" on two surface pads). And a part nothing describes is drawn the size of its land,
 * with no pins invented for it: its pins are the board's own pads.
 */
export function drawnBody(a: { ref: string; pkg: Pkg; line: DrawnLine | null; footprint: string | null; copper: CopperFacts | null; packages: NonNullable<Pkg>[]; offBom?: boolean; file?: FiledPart | null }): BodySpec {
  const { ref, pkg, line, footprint, copper, packages } = a;
  const p = line?.part ?? null;
  const fromCopper = () => (copper ? bodyFromCopper(copper, packages, { category: p?.category.slug ?? null }) : null);
  // The size of its land — tall as leaded parts are when the land is drilled.
  const landSized = (): BodySpec | null => {
    if (!copper?.length || !copper.width) return null;
    const guess = bodyFor(null);
    const drilled = /through-hole|^DIP-/.test(copper.label);
    const height = drilled ? Math.min(15, Math.max(2, 0.6 * Math.min(copper.length, copper.width))) : guess.height;
    return { ...guess, length: copper.length, width: copper.width, height: Math.round(height * 100) / 100, pins: copper.pads ?? guess.pins, noPins: true };
  };
  const built = () => fromCopper() ?? landSized();
  if (a.offBom) {
    const land = built();
    if (land) return land;
  }
  // The customer's own words first: what their line names is what goes on the board. A catalogue part we matched
  // to the line may be our guess (matched by value, say), so its package and part number come after.
  const own = line?.rawMpn || line?.rawDescription || line?.rawPackage ? bodyForLine({ mpn: line?.rawMpn, description: line?.rawDescription, pkg: line?.rawPackage ?? footprint, refDes: ref }) : null;
  // A catalogue axial package knows its body, not how far apart this board's holes are.
  // A header's line seldom says one row or two; its drilled pads do.
  const said = own || pkg ? null : bodyForLine({ mpn: p?.mpn ?? line?.rawMpn, description: p?.description ?? line?.rawDescription, pkg: line?.rawPackage ?? footprint, refDes: ref });
  const described = own ? fitToCopper(own, copper) : pkg ? pinsToCopper(bodyFor(pkg, { category: p?.category.slug ?? null, mpn: p?.mpn }), copper) : said ? fitToCopper(said, copper) : null;
  if (described) return (contradicts(described, a.file) ? built() : null) ?? described;
  // No words that describe the part (a BoM made from a quick look): its designator and its land say between them
  // what it is, as the quick look drew it.
  const onLand = copper ? bodyOnLand(ref, copper) : null;
  if (onLand) return onLand;
  const fromName = footprint ? bodyFromFootprint(footprint, footprintKind(ref, footprint)) : null;
  const block = !!fromName && fromName.kind === "generic" && fromName.length === 3 && fromName.width === 3;
  if (fromName && !block && !fromName.assumed) return fromName;
  // A name that gives no size ("C", "R_SMD") is drawn at its kind's usual size: the land under the part, when it reads
  // as a package, is what is built, and the aligner sets the part's pins on that land's pads.
  const read = fromCopper();
  if (read) return read;
  // Read from nothing else, the usual size stays — marked, so it is never taken for the part's size.
  if (fromName && !block) return fromName;
  // A catalogue part with no package: its category says what it looks like (a connector, a relay, a can).
  if (p) return bodyFor(null, { category: p.category.slug, mpn: p.mpn });
  // Nothing describes it (a custom inductor on four holes, a designator the BoM does not list): a guessed 3 × 3 mm
  // block with two invented pins says less than the land does. On no land either, the block stays — without the pins.
  return landSized() ?? { ...(fromName ?? bodyFor(null)), noPins: true };
}
