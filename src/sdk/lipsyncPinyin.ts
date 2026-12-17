/**
 * Dedicated opt-in Chinese pinyin viseme entry point for `banana-live2d-player/lipsync/pinyin`.
 * Lazily loads `pinyin-pro` on demand so non-Chinese callers using `buildVisemeTimelineSync`
 * never bundle or reference `pinyin-pro`.
 */

import { loadPinyin, type PinyinFn } from '../engine/pinyinLoader.ts';
import {
  buildVisemeTimelineSync,
  type BuildVisemeTimelineOptions,
  type VisemeTimeline,
} from '../engine/viseme.ts';

export { loadPinyin, type PinyinFn };
export type { BuildVisemeTimelineOptions, VisemeTimeline };

/**
 * Builds a viseme timeline with Chinese pinyin-to-viseme conversion loaded lazily via `pinyin-pro`.
 */
export async function buildChineseVisemeTimeline(text: string, rate = 1): Promise<VisemeTimeline> {
  const pinyin = await loadPinyin();
  return buildVisemeTimelineSync(text, { rate, pinyin });
}
