/**
 * The application tour: the tool in the order a job moves through the factory, from the customer's files to the
 * shipped lot. Shown at /tour. `href` may contain {bom} — replaced with a BoM on file so the stop opens a real page.
 */

export type TourStop = {
  key: string;
  title: string;
  /** Who mostly uses it. */
  who: string;
  /** What the page is for, in one or two sentences. */
  what: string;
  /** What to try while you are there. */
  tryIt: string[];
  href: string;
  /** Sidebar entry that leads to it. */
  menu: string;
};

export type TourChapter = { key: string; title: string; summary: string; stops: TourStop[] };

export const TOUR: TourChapter[] = [
  {
    key: "start",
    title: "1 · Bring the customer's product in",
    summary: "Everything starts from what the customer sent: a BoM, Gerbers, or both.",
    stops: [
      {
        key: "home",
        title: "Home",
        who: "Everyone",
        what: "The day at a glance: a ring per line for clear-to-build, each BoM with its own board and a bar of its steps, and the alerts that need attention.",
        tryIt: ["Press “Next” on a BoM to go straight to the step it is waiting on", "Switch the currency in the top bar: INR, USD, EUR"],
        href: "/",
        menu: "Logo → Home",
      },
      {
        key: "upload-bom",
        title: "Upload the BoM and the Gerbers",
        who: "Purchasing, engineering",
        what: "Drop the BoM (Excel or CSV) and the Gerber files side by side. Columns are recognised, lines are matched to parts, and the board is read from the Gerbers. Either file alone also works. A workbook with several sheets is read whole — placement report, load lists, not-fitted lists — and Gerbers of a whole panel are cut down to one board.",
        tryIt: ["Upload one of the files in samples/", "Fix a column on the Remap page if it was read wrongly"],
        href: "/boms/new",
        menu: "1 BoM tool → Upload BoM & Gerbers",
      },
      {
        key: "footprint-match",
        title: "Footprint match",
        who: "Engineering, purchasing",
        what: "Step 2 of every BoM, with the list of every mismatch under it: each designator's package in the BoM against the footprint on the board. A ring shows the share that match, and the board is drawn with every part coloured by its result.",
        tryIt: ["Hover a dot on the board to see the designator and why", "Open the folded list of matching designators"],
        href: "/boms/{bom}/match",
        menu: "1 BoM tool → a BoM → 3 · Footprint & mismatch",
      },
      {
        key: "upload-gerber",
        title: "Quick look at Gerbers",
        who: "Engineering",
        what: "Drop the Gerber and drill files with no BoM at all: the board appears in 3D with the components read off it, joints, paste and bare-board prices.",
        tryIt: ["Upload samples/board/GW-200", "Press “Estimate this board” to turn it into a BoM"],
        href: "/viewer/new",
        menu: "2 Engineering → PCB / PCBA viewer",
      },
    ],
  },
  {
    key: "understand",
    title: "2 · Understand the product",
    summary: "Before quoting: what it is, what is risky, and what is in short supply.",
    stops: [
      {
        key: "bom",
        title: "The BoM",
        who: "Purchasing, engineering",
        what: "Every line with stock, price, lead time, lifecycle and five scores. The strip on top takes you to every other view of the same product and back.",
        tryIt: ["Sort by the worst score", "Open a red line to see why"],
        href: "/boms/{bom}",
        menu: "1 BoM tool → BoMs",
      },
      {
        key: "reverse",
        title: "Reverse engineering",
        who: "Engineering, sales",
        what: "What the product is and how it works, read from its parts: functional blocks, interfaces, supply rails and what a rebuild still needs from the customer.",
        tryIt: ["Open a block to see its parts", "Read “What it takes to rebuild it”"],
        href: "/boms/{bom}/reverse",
        menu: "2 Engineering → Reverse engineering",
      },
      {
        key: "analysis",
        title: "Deep analysis",
        who: "Purchasing",
        what: "Is the BoM ready, where the supply comes from, which lines carry the risk, where the money goes and what to do first.",
        tryIt: ["Read the actions at the top", "Open Supply chain for the same BoM"],
        href: "/boms/{bom}/analysis",
        menu: "1 BoM tool → a BoM → Analysis",
      },
      {
        key: "viewer",
        title: "The product in 3D",
        who: "Engineering, production",
        what: "Bare board, assembled board and enclosure. Click a part to see its stock and risk; switch on the risk overlay. Layers pulls the board apart with the components floating above it.",
        tryIt: ["Open Layers and drag the explode slider", "Open the SMT line to watch the board run"],
        href: "/boms/{bom}/viewer",
        menu: "1 BoM tool → a BoM → 3D view",
      },
    ],
  },
  {
    key: "quote",
    title: "3 · Price it",
    summary: "The bare board is step 5, components step 6 and the price step 7.",
    stops: [
      {
        key: "build-board",
        title: "Bare board",
        who: "Purchasing",
        what: "Fabricators on file and online services, with a landed price per quantity, or type in the fab's own quote.",
        tryIt: ["Choose a fab", "Compare the price at each quantity"],
        href: "/boms/{bom}/build/board",
        menu: "1 BoM tool → a BoM → 5 · Bare board",
      },
      {
        key: "build-parts",
        title: "Components and how to source them",
        who: "Purchasing",
        what: "Source the whole BoM by our own order, lowest price, shortest lead time or lowest risk — then change single lines if needed.",
        tryIt: ["Compare the four sourcing options", "Pick another source for one line"],
        href: "/boms/{bom}/build/parts",
        menu: "1 BoM tool → a BoM → 6 · Components",
      },
    ],
  },
  {
    key: "build",
    title: "4 · Can we build it?",
    summary: "The shop-floor view of the same product.",
    stops: [
      {
        key: "feasibility",
        title: "The estimate",
        who: "Sales, purchasing, production",
        what: "What one board costs at each build quantity, the lot, the one-off costs and the delivery. The cost split, what we spend against what we charge, shifts and consumables are folded underneath, with the quantities and plant rates they are worked out from.",
        tryIt: ["Pick another build quantity", "Open “Quantities and rates” and change the margin"],
        href: "/boms/{bom}/feasibility",
        menu: "1 BoM tool → a BoM → 7 · Estimate",
      },
      {
        key: "route",
        title: "Process route",
        who: "Production",
        what: "Every step from bare board to packed box as a chain of icons, placed on our lines and machines. Each step opens to why this product needs it, the parts it handles and what is checked.",
        tryIt: ["Open a step to see the parts it handles", "Press “Show in 3D” on a step"],
        href: "/boms/{bom}/lines",
        menu: "1 BoM tool → a BoM → 4 · Line possible",
      },
      {
        key: "paste-joints",
        title: "Paste and joints",
        who: "Production, engineering",
        what: "What the line prints and solders on this board: the joints on one board and how each is inspected, the solder paste for a board and for the lot, and the SMT line station by station.",
        tryIt: ["Open “Solder paste and solder” to find the paste per board and per panel"],
        href: "/boms/{bom}/paste",
        menu: "1 BoM tool → a BoM → 4 · Line possible → Paste & joints",
      },
    ],
  },
  {
    key: "buy",
    title: "5 · Buy the parts",
    summary: "From shortage to purchase order.",
    stops: [
      {
        key: "parts",
        title: "Parts catalogue",
        who: "Everyone",
        what: "Every part with offers, stock in our stores, alternates, price history and risk. The search box in the top bar lands here.",
        tryIt: ["Search an MPN", "Open a part and look at its alternates"],
        href: "/parts",
        menu: "3 Supply → Parts catalogue",
      },
      {
        key: "sourcing",
        title: "Sourcing & RFQ",
        who: "Purchasing",
        what: "Distributor health, the cart, requests for quotation, purchase-order drafts, supplier price lists and landed-cost checks.",
        tryIt: ["Add a BoM's shortages to the cart", "Raise an RFQ from the cart"],
        href: "/sourcing",
        menu: "3 Supply → Sourcing & RFQ",
      },
      {
        key: "inventory",
        title: "Inventory",
        who: "Stores",
        what: "Lots in our stores with date codes, reservations, movements and excess stock that can be offered.",
        tryIt: ["Find a part's lots and their bins"],
        href: "/inventory",
        menu: "3 Supply → Inventory",
      },
    ],
  },
  {
    key: "run",
    title: "6 · Run it in the factory",
    summary: "Lines, work orders and the schedule.",
    stops: [
      {
        key: "operations",
        title: "Operations",
        who: "Planning, production",
        what: "The four lines at a glance, what is clear to build and what is waiting for parts.",
        tryIt: ["Open a work order", "Check clear-to-build for a BoM"],
        href: "/operations",
        menu: "4 Factory → Operations",
      },
      {
        key: "schedule",
        title: "Schedule and lines",
        who: "Planning",
        what: "Work orders on each line by shift, and each line's machines and capability.",
        tryIt: ["See what a line can build: smallest chip, finest pitch"],
        href: "/operations/schedule",
        menu: "4 Factory → Schedule · Lines & machines",
      },
    ],
  },
  {
    key: "know",
    title: "7 · Reference and compliance",
    summary: "What the team looks things up in.",
    stops: [
      {
        key: "compliance",
        title: "Compliance",
        who: "Quality",
        what: "RoHS, REACH, country of origin, HSN codes and estimated duty for each BoM.",
        tryIt: ["Export the compliance sheet"],
        href: "/compliance",
        menu: "2 Engineering → Compliance",
      },
      {
        key: "knowledge",
        title: "Knowledge, dictionary and directory",
        who: "Everyone",
        what: "How boards and assemblies are made, what each kind of component is, and the fabs, box makers and vendors we work with.",
        tryIt: ["Look up a component in the dictionary", "Open the directory of PCB fabs"],
        href: "/knowledge",
        menu: "2 Engineering → Knowledge · Component dictionary · Directory",
      },
    ],
  },
];

export const tourStops = () => TOUR.flatMap((c) => c.stops);

// ── The guided tour: a spotlight walk over the real pages (Phase 69) ──────────────────────────────────────────────

/**
 * One stop of the guided tour: the page it stands on (`{bom}`: the BoM the tour was started with; such stops are left
 * out without one), what it lights up (CSS selectors, the first on the page wins; none lights up nothing and the card
 * stands in the middle), and what it says.
 */
export type GuidedStop = {
  key: string;
  /** The chapter it belongs to, shown above the title. */
  chapter: "Overview" | "The BoM" | "Board check" | "Can we build it?" | "Done";
  path: string;
  target: string[];
  title: string;
  text: string;
};

/** How the page behind the spotlight is held back: blur (px) and how far it is darkened (0–1). Asked for: 80 %. */
export const TOUR_LOOK = { strength: 0.8, blurPx: 10 } as const;

/** The overview, then one BoM from its files to its estimate — the way a job moves through the tool. */
export const GUIDED_TOUR: GuidedStop[] = [
  {
    key: "parts",
    chapter: "Overview",
    path: "/",
    target: ['nav[aria-label="Main menu"]'],
    title: "Four parts, one tool",
    text: "BoM tool for the customer's product, Engineering for how it is made, Supply for parts and stock, Factory for the lines. Each part keeps its own colour.",
  },
  {
    key: "figures",
    chapter: "Overview",
    path: "/",
    target: ['[aria-label="Key figures"]'],
    title: "The day in four numbers",
    text: "Parts in the catalogue, the value of our own stock, moisture-sensitive bags open on the floor and the work orders running.",
  },
  {
    key: "readiness",
    chapter: "Overview",
    path: "/",
    target: ['[data-tour="readiness"]'],
    title: "Each line, clear to build",
    text: "Every SMT line with its work order and the share of the kit already on the shelf.",
  },
  {
    key: "boms",
    chapter: "Overview",
    path: "/",
    target: ['section[aria-labelledby="home-boms"]'],
    title: "Every BoM, and its next step",
    text: "Each BoM shows its own board and how far its steps have got. “Next” goes straight to the step it waits on.",
  },
  {
    key: "upload",
    chapter: "The BoM",
    path: "/boms/new",
    target: ['form:has(input[aria-label="BoM file"])'],
    title: "Bring the customer's files in",
    text: "Drop the BoM and the Gerbers side by side. Columns are read, parts matched and the board read off its own copper and legend — no AI, fixed rules.",
  },
  {
    key: "steps",
    chapter: "The BoM",
    path: "/boms/{bom}",
    target: ['nav[aria-label^="Process for"]'],
    title: "Eight steps, ticked as they are done",
    text: "BoM, Gerber, footprints, mechanical parts, our lines, bare board, components, estimate. Green is done, amber needs a look.",
  },
  {
    key: "files",
    chapter: "The BoM",
    path: "/boms/{bom}",
    target: ['section[aria-label="Files"]'],
    title: "The customer's files",
    text: "Replace or delete the BoM file and the Gerbers here; a new upload goes straight to the footprint check.",
  },
  {
    key: "lines",
    chapter: "The BoM",
    path: "/boms/{bom}",
    target: ['table[aria-label="BoM lines"]'],
    title: "Every line, checked",
    text: "Part number against description and package, the maker, stock and price — open a line for its alternates and risk.",
  },
  {
    key: "match",
    chapter: "Board check",
    path: "/boms/{bom}/match",
    target: ['#compare section[aria-label="Result"]'],
    title: "Does the board match the BoM?",
    text: "Each designator's package against the land on the board. A problem that is not one gets “Not a problem”.",
  },
  {
    key: "board3d",
    chapter: "Board check",
    path: "/boms/{bom}/match",
    target: ['figure[aria-label^="The board in 3D"]', "#compare figure"],
    title: "The board, part by part",
    text: "Every part flies onto its pads: green matches, ochre to check, red does not. Click a designator anywhere on the page and the camera flies to it.",
  },
  {
    key: "mismatches",
    chapter: "Board check",
    path: "/boms/{bom}/match",
    target: ["#mismatches"],
    title: "Every mismatch, grouped",
    text: "What to ask the customer, most serious first. Mark a row — or a whole group — not a problem.",
  },
  {
    key: "line-fit",
    chapter: "Can we build it?",
    path: "/boms/{bom}/lines",
    target: ["#line-fit"],
    title: "Which of our lines can build it",
    text: "Every part against every machine on our four lines: placement, paste, reflow and inspection.",
  },
  {
    key: "mechanical",
    chapter: "Can we build it?",
    path: "/boms/{bom}/build/parts",
    target: ["#mechanical"],
    title: "Screws, standoffs, a module",
    text: "Under the components: parts the files do not place are marked by hand, in 3D or 2D, one click a part — a click near a mounting hole lands on it.",
  },
  {
    key: "estimate",
    chapter: "Can we build it?",
    path: "/boms/{bom}/feasibility",
    target: ["#estimate"],
    title: "The estimate",
    text: "Price a board, the lot and the one-off costs, in rupees with GST — then start the work in the SMT factory.",
  },
  {
    key: "end",
    chapter: "Done",
    path: "/tour",
    target: [],
    title: "That is the tour",
    text: "Every stop is on this page too, with what to try. Start the tour again from here whenever you like.",
  },
];
