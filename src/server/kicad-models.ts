import "server-only";
import { db } from "@/lib/db";
import { kicadFootprint } from "@/knowledge/kicad-footprints";
import { meshFromVrml, type PartMesh } from "@/lib/board/vrml-mesh";
import { getCache } from "@/server/sourcing/cache";

/**
 * KiCad's 3D models, one at a time and only when a board shows the part (Phase 51). The whole library is some nine
 * thousand models; a model is fetched from the library's own repository the first time it is asked for, turned into
 * our compact mesh (src/lib/board/vrml-mesh.ts) and kept in the shared cache. Only the name of a KiCad footprint
 * leaves the app — nothing of a customer's. With no network, or KICAD_MODELS=off, parts are drawn as before.
 *
 * The models are CC-BY-SA 4.0 with KiCad's exception, like the footprints (https://www.kicad.org/libraries/license/).
 */

/** The release the models are read from: the last that ships them as VRML (later ones are STEP only). */
export const KICAD_MODELS_RELEASE = "9.0.0";
const BASE = () => (process.env.KICAD_MODELS_URL?.trim() || `https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/${KICAD_MODELS_RELEASE}`).replace(/\/+$/, "");
const KEPT = 180 * 86_400;
const MISSING = 14 * 86_400;
/** A file larger than this is not read: such a model would not pass the triangle limit either. */
const MAX_BYTES = 8 * 1024 * 1024;

const MEM = new Map<string, PartMesh | null>();
const cacheKey = (name: string) => `kicad-mesh:1:${KICAD_MODELS_RELEASE}:${name}`;

/** The mesh of a KiCad footprint's model (by the footprint's name), or null when it has none or it cannot be had. */
export async function kicadMesh(name: string): Promise<PartMesh | null> {
  if (process.env.KICAD_MODELS === "off") return null;
  const f = kicadFootprint(name);
  // Only names the library holds are ever asked for: the address is built from the table, not from the request.
  if (!f?.model) return null;
  const key = cacheKey(f.name);
  if (MEM.has(key)) return MEM.get(key)!;
  const store = await getCache(db).catch(() => null);
  const kept = await store?.get<PartMesh | { none: true }>(key).catch(() => null);
  if (kept) {
    const mesh = "none" in kept ? null : kept;
    remember(key, mesh);
    return mesh;
  }
  let mesh: PartMesh | null = null;
  try {
    const url = `${BASE()}/${encodeURIComponent(f.model.folder)}.3dshapes/${encodeURIComponent(f.model.name)}.wrl`;
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "footprint-models" } });
    if (res.status === 404) {
      // Not in this release (a footprint newer than it): remembered, so it is not asked for on every view.
      await store?.set(key, { none: true }, MISSING).catch(() => undefined);
      remember(key, null);
      return null;
    }
    if (!res.ok) return null;
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("too large");
    const text = await res.text();
    if (text.length > MAX_BYTES || !text.startsWith("#VRML")) throw new Error("not a model this reads");
    mesh = meshFromVrml(text, { centre: f.landCentre, turn: !f.longAlongX && f.body[0] > f.body[1] * 1.05 });
  } catch (e) {
    // The network, a time-out: not remembered, the next view asks again.
    if (e instanceof Error && !/too large|not a model/.test(e.message)) return null;
  }
  await store?.set(key, mesh ?? { none: true }, mesh ? KEPT : MISSING).catch(() => undefined);
  remember(key, mesh);
  return mesh;
}

function remember(key: string, mesh: PartMesh | null) {
  if (MEM.size > 200) MEM.delete(MEM.keys().next().value!);
  MEM.set(key, mesh);
}
