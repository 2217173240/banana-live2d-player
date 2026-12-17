export type PinyinFn = (text: string, options?: Record<string, unknown>) => string[];

let pinyinLoader: Promise<PinyinFn | null> | null = null;

export function loadPinyin(): Promise<PinyinFn | null> {
  if (!pinyinLoader) {
    pinyinLoader = import('pinyin-pro')
      .then((mod) => (typeof mod.pinyin === 'function' ? (mod.pinyin as PinyinFn) : null))
      .catch(() => null);
  }
  return pinyinLoader;
}
