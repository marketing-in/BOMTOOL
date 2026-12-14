import type { KicadLook } from "@/lib/board/kicad-look";
import type { Lifecycle, ReachStatus, RohsStatus } from "@prisma/client";
import type { BodySpec } from "@/lib/board/bodies";
import type { FiledAt } from "@/lib/board/placed-note";
import type { Scores } from "@/lib/bom/scores";
import type { EnclosureSpec } from "@/lib/board/enclosures";
import type { BoxAnalysis } from "@/lib/board/box";
import type { RouteStep } from "@/lib/ops/route";
import type { FabMeasure } from "@/lib/feasibility/paste";
import type { BomPlaced } from "@/lib/board/placement-counts";
import type { StackSaid } from "@/lib/board/stackup";

/** A route step with its dictionary machine and knowledge article named for display. */
export type ViewerRouteStep = RouteStep & { machineName: string | null; articleTitle: string | null };

export type ViewerLayer = { key: string; type: string; side: string; index?: number; svg: string };

export type ViewerPart = {
  refDes: string;
  x: number; // mm, board-centred
  y: number;
  rotation: number;
  side: "TOP" | "BOTTOM";
  body: BodySpec;
  /** The KiCad 3D model it is drawn with, when one fits (src/lib/board/kicad-look.ts); else the body is drawn. */
  model3d?: KicadLook | null;
  lineId: string | null;
  lineNo: number | null;
  partId: string | null;
  mpn: string | null;
  /** Package name (e.g. "SOIC-8", "0603"), when known. */
  pkg: string | null;
  /** BoM value column (e.g. "10k", "100nF"). */
  value: string | null;
  /** What is printed on the body: the EIA value code on chip resistors, else the MPN. */
  marking: string | null;
  manufacturer: string | null;
  description: string | null;
  lifecycle: Lifecycle | null;
  rohs: RohsStatus | null;
  reach: ReachStatus | null;
  scores: Scores | null;
  worst: number | null;
  required: number;
  available: number;
  shortfall: number;
  bestUnit: number | null;
  landedUnit: number | null;
  dnp: boolean;
  /**
   * What the placement is by its own data when it is no part (src/lib/board/placement-class.ts): a fiducial, a test
   * point or a bare pad. Nothing is fitted there, so it is drawn as not fitted — but it is not a do-not-populate part.
   */
  mark?: "fiducial" | "test-point" | "pad";
  /** A component the board places that no BoM line lists: still placed, and a shortage until the BoM lists it. */
  noLine?: boolean;
  /** How it goes on the board, as the route plans it (SMD, THT, PRESS_FIT, CHASSIS …): known for parts left off too. */
  mount?: string | null;
  alternates: { partId: string; mpn: string; type: string }[];
  imageUrl: string | null;
  datasheetUrl: string | null;
  /** The dictionary entry for this kind of part. */
  kind: { slug: string; name: string } | null;
  /** Free quantities by sourcing tier. */
  supply: { ours: number; partners: number; suppliers: number; market: number; sources: number; leadWeeks: number | null } | null;
  /** Risk at this BoM's need (src/lib/part-risk.ts). */
  risk: { score: number; level: "green" | "amber" | "red" | "grey"; summary: string; actions: string[] } | null;
  /** Process-route steps that handle this part (src/lib/ops/route.ts). */
  steps?: string[];
  /**
   * Where the placement file has it, beside where it is drawn (both in the file's own frame, mm), and why they differ
   * (src/lib/board/placed-note.ts). Absent for a part the file did not place.
   */
  file?: FiledAt;
};

export type ViewerData = {
  /** Null for a quick-look board (Gerbers without a BoM). */
  revisionId: string | null;
  title: string;
  currency: string;
  board: {
    source: "gerber" | "spec";
    width: number;
    height: number;
    thickness: number;
    layerCount: number;
    maskColor: string;
    silkColor: string;
    finish: string;
    /** Lower-left corner of the board in the Gerber drawings' own frame (mm, y up), so each layer lands where it was drawn. */
    origin?: { x: number; y: number } | null;
    top: string | null;
    bottom: string | null;
    layers: ViewerLayer[];
    /** Paste apertures and drills measured off the Gerbers at upload (null: no Gerbers, or uploaded before Phase 15). */
    fab?: FabMeasure | null;
    /** Copper weight, oz (src/lib/board/stackup.ts). */
    copperOz?: number;
    /** Where each figure of the build came from — the BoM, a fab note, the Gerbers, or assumed (src/lib/board/stackup.ts). */
    said?: StackSaid;
  };
  parts: ViewerPart[];
  approximateLayout: boolean;
  /**
   * BoM designators placed (src/lib/board/placement-counts.ts): of the designators the fitted BoM lines list that a
   * board carries, how many a placement gives. Absent with no placements (the layout is then the BoM's own) and on a
   * quick-look board. The joints, pins and paste read off the board are of the placed ones only.
   */
  placedOfBom?: BomPlaced;
  /** What the board's placement file says of its angles as a whole, when anything (src/lib/board/placed-note.ts `anglesNote`). */
  placementNote?: string;
  /** The finished product this board goes into (null for a quick-look board). */
  product: { name: string; partNumber: string | null; revision: string; customer: string } | null;
  enclosure: (EnclosureSpec & { fits: boolean; partId: string | null; ipRating: string | null }) | null;
  /** How the board goes into the box: mount height, fit, wall openings, box-build kit. */
  box: BoxAnalysis | null;
  /**
   * Set by the viewer when the spec names no box and it shows one it chose (src/lib/board/suggest-box.ts): "stocked" =
   * the smallest catalogue enclosure the board fits, "made" = a box made to fit. Never set on data from the server.
   */
  boxSuggested?: "stocked" | "made";
  /** Manufacturing route from bare board to packed product (src/lib/ops/route.ts). */
  route: ViewerRouteStep[];
};
