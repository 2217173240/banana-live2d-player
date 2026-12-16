/**
 * Custom part meshes (rig.json parts[].mesh): vertices in canvas px, triangles, a content hash.
 *
 * A part without `mesh` keeps the engine's rectangular grid. A part with one is drawn and deformed
 * on these vertices; their texture coordinates come from their position in the part's box, so
 * only positions and triangles are stored. The hash names the exact vertex set: per-vertex data
 * written against a mesh records it, so a regenerated mesh cannot be paired with stale data.
 */

export interface PartMesh {
  /** x0, y0, x1, y1, ... in canvas px. */
  readonly vertices: readonly number[];
  /** Vertex index triples. */
  readonly triangles: readonly number[];
  /** meshHash(vertices, triangles). */
  readonly hash: string;
}

/** FNV-1a over the vertex and triangle numbers (as written, 0.1 px precision). */
export function meshHash(vertices: readonly number[], triangles: readonly number[]): string {
  let h = 0x811c9dc5;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  feed(vertices.map((v) => v.toFixed(1)).join(','));
  feed('|');
  feed(triangles.join(','));
  return h.toString(16).padStart(8, '0');
}

/**
 * Parts whose effects need the engine's dense rectangular grid keep it even when a mesh is set:
 * the turning face (rows reshaped for the jaw), a constant-width mouth line (a vertex per px),
 * the soft chest band, the neck rows under a collar, and gripped parts. Returns the reason, or
 * null when a custom mesh can be used.
 */
export function gridOnlyReason(opts: {
  faceTurnFace: boolean;
  mouthLine: boolean;
  softBust: boolean;
  collarNeck: boolean;
  grip: boolean;
  /** A legacy head9Axis.parts grid holds one offset per grid vertex. */
  partGrid?: boolean;
}): string | null {
  if (opts.faceTurnFace) return 'the turning face reshapes its grid rows for the jaw';
  if (opts.mouthLine) return 'the constant-width mouth line needs a vertex every pixel';
  if (opts.softBust) return 'the soft chest band densifies its grid';
  if (opts.collarNeck) return 'the neck bends on grid rows every 3 px under the collar';
  if (opts.grip) return 'grips sample the rectangular grid';
  if (opts.partGrid) return 'its head9Axis.parts grid has one offset per grid vertex';
  return null;
}
