#!/usr/bin/env python3
"""
What an independent Gerber parser (gerbonara) sees in a set of Gerber / Excellon files: per file, how many pads
are flashed, how many lines, arcs and filled regions are drawn, how many holes are drilled, and the size of the
image in millimetres. Compare the numbers with what the app's own reader sees (scripts/gerber-facts.ts).

    .tools/gerber-venv/bin/python .claude/skills/gerbonara-crosscheck/scripts/gerber_facts.py <folder|zip> [--json]

Reads local files only; nothing is sent anywhere. Each file is opened on its own, so an unusual file name does
not matter: the facts are about the image, not about which layer the name says it is.
"""
import json
import sys
import tempfile
import warnings
import zipfile
from collections import Counter
from pathlib import Path

warnings.simplefilter("ignore")

from gerbonara import ExcellonFile, GerberFile  # noqa: E402
from gerbonara.graphic_objects import Arc, Flash, Line, Region  # noqa: E402
from gerbonara.utils import MM  # noqa: E402

SKIP = {".txt", ".pdf", ".csv", ".xlsx", ".xls", ".json", ".md", ".png", ".jpg", ".html", ".pos", ".xml", ".rpt", ".gbrjob"}


def kind_of(text: str) -> str:
    head = text[:6000]
    if "M48" in head or ("%" not in head and "T01" in head or "T1C" in head):
        return "drill"
    if "%FS" in head or "%ADD" in head or "G04" in head or "D10" in head:
        return "gerber"
    return "other"


def size(box):
    try:
        (x0, y0), (x1, y1) = box
        return round(x1 - x0, 2), round(y1 - y0, 2)
    except Exception:
        return None, None


def facts(path: Path):
    try:
        text = path.read_text(errors="ignore")
    except Exception as e:  # unreadable file
        return {"file": path.name, "kind": "unreadable", "note": str(e)[:80]}
    kind = kind_of(text)
    if kind == "other":
        return {"file": path.name, "kind": "other"}
    try:
        layer = ExcellonFile.open(path) if kind == "drill" else GerberFile.open(path)
    except Exception as e:
        return {"file": path.name, "kind": kind, "note": "gerbonara could not parse it: " + str(e)[:120]}
    objs = list(layer.objects)
    count = lambda t: sum(1 for o in objs if isinstance(o, t))  # noqa: E731
    w, h = size(layer.bounding_box(MM)) if objs else (None, None)
    out = {"file": path.name, "kind": kind, "flashes": count(Flash), "lines": count(Line), "arcs": count(Arc), "regions": count(Region), "width_mm": w, "height_mm": h}
    if kind == "drill":
        tools = Counter()
        for o in objs:
            if isinstance(o, Flash):
                try:
                    tools[round(float(o.aperture.equivalent_width(MM)), 3)] += 1
                except Exception:
                    tools["?"] += 1
        out["holes_by_diameter_mm"] = dict(sorted(tools.items(), key=lambda kv: str(kv[0])))
        out["slots"] = out["lines"] + out["arcs"]
    return out


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        print(__doc__)
        sys.exit(1)
    src = Path(args[0])
    if src.is_file() and src.suffix.lower() == ".zip":
        tmp = Path(tempfile.mkdtemp(prefix="gerber-facts-"))
        with zipfile.ZipFile(src) as z:
            z.extractall(tmp)
        src = tmp
    files = sorted(p for p in src.rglob("*") if p.is_file() and p.suffix.lower() not in SKIP and not p.name.startswith("."))
    rows = [facts(p) for p in files]
    if "--json" in sys.argv:
        print(json.dumps(rows, indent=1))
        return
    print(f"{'file':44} {'kind':7} {'flash':>6} {'line':>6} {'arc':>5} {'region':>6}  size (mm)")
    for r in rows:
        if r["kind"] in ("other", "unreadable") or "note" in r:
            print(f"{r['file'][:44]:44} {r['kind']:7} {r.get('note', 'not a Gerber or drill file')}")
            continue
        print(f"{r['file'][:44]:44} {r['kind']:7} {r['flashes']:6} {r['lines']:6} {r['arcs']:5} {r['regions']:6}  {r['width_mm']} x {r['height_mm']}")
        if r["kind"] == "drill":
            print(f"{'':44} holes by diameter: {r['holes_by_diameter_mm']}  slots: {r['slots']}")
    holes = sum(r.get("flashes", 0) for r in rows if r["kind"] == "drill" and "note" not in r)
    print(f"\n{len([r for r in rows if r['kind'] == 'gerber'])} Gerber files, {len([r for r in rows if r['kind'] == 'drill'])} drill files, {holes} drilled holes in all")


if __name__ == "__main__":
    main()
