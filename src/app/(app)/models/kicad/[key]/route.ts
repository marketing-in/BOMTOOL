import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { kicadMesh, KICAD_MODELS_RELEASE } from "@/server/kicad-models";

/**
 * The 3D model of one KiCad footprint as our compact mesh (src/server/kicad-models.ts), for the board view. The
 * address carries the footprint's name; a model never changes within a release, so the browser keeps it. Signed-in
 * users only.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const { key } = await params;
  const mesh = await kicadMesh(decodeURIComponent(key));
  if (!mesh) return NextResponse.json({ error: "no model" }, { status: 404, headers: { "Cache-Control": "private, max-age=3600" } });
  return NextResponse.json(mesh, { headers: { "Cache-Control": "private, max-age=31536000, immutable", "X-Kicad-Models": KICAD_MODELS_RELEASE } });
}
