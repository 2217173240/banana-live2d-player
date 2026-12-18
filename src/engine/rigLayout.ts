import { Role, type RigRole } from './rigRoles.ts';
import type { CharacterRenderConfig, Live2DPartMeta } from '../types/live2d.ts';

type Layer = { role: RigRole; meta: Pick<Live2DPartMeta, 'maskOnly' | 'clipInvert' | 'ledGlow'> };

/**
 * The layered SDK and earlier rigs share a format number. Use their authored
 * part flags to distinguish the two conventions, including on cache restore.
 * A visibility toggle must not switch the rig to another coordinate system.
 */
export function rigLayout(parts: readonly Layer[], render: CharacterRenderConfig) {
  const layered = parts.some(
    ({ meta }) => meta.maskOnly || meta.clipInvert || meta.ledGlow !== undefined
  );
  const panels = parts.filter((p) => p.role === Role.SKIRT_PLEATED || p.role === Role.CLOTH_SWAY);
  return {
    // The layered player closes on a flat line. A solid head provides its own closing arc.
    projectLids: !layered || Boolean(render.headSolid || render.smileBend),
    cavityCutoff: layered && !render.lipSeam ? 0.12 : 0.32,
    authoredMouth: Boolean(render.lipSeam || render.headSolid || render.mouthLine),
    // Keep a legacy one-piece skirt's original UV precision. Split panels need common bounds.
    worldSkirt: layered || panels.length > 1,
  };
}
