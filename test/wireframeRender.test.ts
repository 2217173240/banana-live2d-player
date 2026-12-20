import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveWireframeColor } from '../src/engine/webglRenderer.ts';

describe('wireframe overlay rendering', () => {
  it('discards transparent texels and respects u_opacity in mode 1 fragment shader', () => {
    const src = readFileSync(new URL('../src/engine/characterProgram.ts', import.meta.url), 'utf8');
    const match = src.match(/if \(u_mode == 1\)\s*\{([\s\S]*?)\n  \}/);
    expect(match).not.toBeNull();
    const block = match![1];
    expect(block).toContain('texture(u_tex, v_uv).a < 0.08');
    expect(block).toContain('discard');
    expect(block).toContain('u_opacity');
    expect(block).toContain('u_shadowCol');
  });

  it('picks high-contrast wireframe tints for light vs dark backgrounds and honors overrides', () => {
    const light = resolveWireframeColor({ backgroundStyle: 'studio' });
    const md3 = resolveWireframeColor({ backgroundStyle: 'md3' });
    const dark = resolveWireframeColor({ backgroundStyle: 'dark' });
    const transparent = resolveWireframeColor({ backgroundStyle: 'transparent' });
    const custom = resolveWireframeColor({
      backgroundStyle: 'studio',
      wireframeColor: [0.9, 0.2, 0.1],
    });

    expect(light).toEqual(md3);
    expect(dark).toEqual(transparent);
    expect(light[0]).toBeLessThan(dark[0]);
    expect(custom).toEqual([0.9, 0.2, 0.1]);
  });

  it('binds part.texture in drawPartMesh even when mode === 1 so alpha discard samples the right part', () => {
    const src = readFileSync(new URL('../src/engine/webglRenderer.ts', import.meta.url), 'utf8');
    const match = src.match(/private drawPartMesh\([\s\S]*?\n  \}/);
    expect(match).not.toBeNull();
    const body = match![0];
    expect(body).toContain('gl.bindTexture(gl.TEXTURE_2D, part.texture)');
    expect(body).not.toMatch(/if\s*\(\s*mode\s*!==\s*1\s*\)/);
  });
});
