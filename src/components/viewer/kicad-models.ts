"use client";

import { useEffect, useState } from "react";
import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { PartMesh } from "@/lib/board/vrml-mesh";
import type { ViewerData } from "./types";

/**
 * KiCad's 3D models in the browser (Phase 51): each model a board's parts ask for is fetched once from the app
 * (/models/kicad/<footprint>, which keeps it in the shared cache) and made into one geometry with a group per
 * material, in millimetres, the origin on the board's face at the middle of the land.
 */
export type LoadedModel = {
  geometry: THREE.BufferGeometry;
  mats: { color: string; metal: boolean; opacity: number }[];
  /** The model's box, mm: lowest and highest corner. */
  min: [number, number, number];
  max: [number, number, number];
};

const MODELS = new Map<string, Promise<LoadedModel | null>>();

const bytes = (b64: string) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

function build(mesh: PartMesh): LoadedModel | null {
  const geos: THREE.BufferGeometry[] = [];
  for (const part of mesh.parts) {
    const raw = new Int16Array(bytes(part.p).buffer);
    const pos = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) pos[i] = raw[i] * mesh.q;
    const idx = bytes(part.i).buffer;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(part.wide ? new Uint32Array(idx) : new Uint16Array(idx), 1));
    // Flat faces stay flat, rounded ones (a lead's bend, a can's side) are shaded smooth.
    const creased = toCreasedNormals(g, 0.5);
    g.dispose();
    geos.push(creased);
  }
  const geometry = mergeGeometries(geos, true);
  geos.forEach((g) => g.dispose());
  if (!geometry) return null;
  geometry.computeBoundingBox();
  const b = geometry.boundingBox!;
  return { geometry, mats: mesh.parts.map((p) => ({ color: p.c, metal: p.m === 1, opacity: p.o ?? 1 })), min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] };
}

/** One model by its footprint's name; null when the library has none or it could not be fetched. */
export function loadKicadModel(key: string): Promise<LoadedModel | null> {
  let hit = MODELS.get(key);
  if (!hit) {
    hit = fetch(`/models/kicad/${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? (r.json() as Promise<PartMesh>) : null))
      .then((m) => (m ? build(m) : null))
      .catch(() => {
        // A failed fetch is tried again by the next board.
        MODELS.delete(key);
        return null;
      });
    MODELS.set(key, hit);
  }
  return hit;
}

/**
 * The models of a board's fitted parts: null while they load, then a map by footprint name (without the ones that
 * could not be had — those parts are drawn as before). Never holds the board back for long: what has not arrived in
 * `patience` ms is left out.
 */
export function useKicadModels(data: ViewerData, patience = 12_000): Map<string, LoadedModel & { body: [number, number] }> | null {
  const [models, setModels] = useState<Map<string, LoadedModel & { body: [number, number] }> | null>(null);
  useEffect(() => {
    let alive = true;
    // One choice per first footprint: the footprint itself, then the family's next nearest (kicad-look.ts).
    const looks = new Map(data.parts.filter((p) => !p.dnp && p.model3d).map((p) => [p.model3d!.key, p.model3d!]));
    if (!looks.size) {
      setModels(new Map());
      return;
    }
    const got = new Map<string, LoadedModel & { body: [number, number] }>();
    const first = async (look: NonNullable<ViewerData["parts"][number]["model3d"]>) => {
      for (const c of [{ key: look.key, body: look.body }, ...(look.alts ?? [])]) {
        const m = await loadKicadModel(c.key);
        if (m) return void got.set(look.key, { ...m, body: c.body });
      }
    };
    const all = Promise.all([...looks.values()].map(first));
    Promise.race([all, new Promise((done) => setTimeout(done, patience))]).then(() => alive && setModels(new Map(got)));
    return () => {
      alive = false;
    };
  }, [data, patience]);
  return models;
}
