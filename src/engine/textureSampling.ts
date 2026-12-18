import type { CharacterRenderConfig } from '../characters/types.ts';
import type { Live2DPartMeta } from '../types/live2d.ts';

/** Integrate a rotated grid over one projected screen pixel at minification. */
export const ART_SAMPLE = `
uniform vec2 u_filter;
vec4 pixel(vec2 uv){
 return textureLod(u_tex,uv,0.);
}
vec4 magnify(vec2 uv,vec2 res,float span){
  vec4 c=pixel(uv);
  vec2 t=fract(uv*res-.5);
  vec2 f=.5*t*(1.-t);
  vec2 p=vec2(1./res.x,0),q=vec2(0,1./res.y);
  vec4 l=pixel(uv-p),r=pixel(uv+p),h=pixel(uv-q),k=pixel(uv+q);
  // Retain the cubic curvature term only on monotone slopes.
  vec4 u=clamp(f.x*(2.*c-l-r),min(min(l,r)-c,vec4(0.)),max(max(l,r)-c,vec4(0.)));
  vec4 v=clamp(f.y*(2.*c-h-k),min(min(h,k)-c,vec4(0.)),max(max(h,k)-c,vec4(0.)));
  vec4 g=c+(.87*(1.-smoothstep(.11,.42,span)))*(u+v);
  g.a=clamp(g.a,0.,1.);
  g.rgb=clamp(g.rgb,vec3(0.),g.aaa);
  return g;
}
vec4 sampleArt(vec2 uv){
  if(u_filter.y<.5)return texture(u_tex,uv);
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  vec2 res=vec2(textureSize(u_tex,0));
  vec2 a=dx*res,b=dy*res;
  float span=max(dot(a,a),dot(b,b));
  if(span<=.42)return magnify(uv,res,span);
  if(span<=.65)return pixel(uv);
  // A nearly edge-on triangle can span hundreds of texels along one
  // direction. Bound its reach by the transverse footprint so a pixel in
  // empty space cannot borrow ink from the other end of the layer.
  float jac=abs(a.x*b.y-a.y*b.x);
  float reach=min(1.,max(8.*jac/span,4.*inversesqrt(span)));
  dx*=reach;
  dy*=reach;
  span*=reach*reach;
  // Eight symmetric subpixel taps. Each sixteenth-grid offset uses
  // a distinct row and column so fine linework keeps moving smoothly.
  vec2 p=(7.*dx+5.*dy)*.0625, q=(7.*dy-5.*dx)*.0625;
  vec2 e=(3.*dx-dy)*.0625,h=(3.*dy+dx)*.0625;
  vec2 u=dx*u_filter.x,v=dy*u_filter.x;
  vec4 filtered=.125*(textureGrad(u_tex,uv+p,u,v)+textureGrad(u_tex,uv-p,u,v)
         +textureGrad(u_tex,uv+q,u,v)+textureGrad(u_tex,uv-q,u,v)
         +textureGrad(u_tex,uv+e,u,v)+textureGrad(u_tex,uv-e,u,v)
         +textureGrad(u_tex,uv+h,u,v)+textureGrad(u_tex,uv-h,u,v));
  return span>=1.51?filtered:mix(pixel(uv),filtered,smoothstep(.65,1.51,span));
}
`;

type Sampling = NonNullable<CharacterRenderConfig['sampling']>;

/** Use a common scale if a drawing buffer or a screen-space clip target reaches
 * a driver limit. Clamp before resizing the canvas so the aspect ratio is preserved. */
function pixelRatio(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  maxW: number,
  maxH: number
): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Math.min(ratio, maxW / Math.max(cssWidth, 1), maxH / Math.max(cssHeight, 1));
}

export function samplingForGroup(
  settings: Sampling | undefined,
  group: Live2DPartMeta['group']
): Sampling | undefined {
  return settings?.filterGroups && !settings.filterGroups.includes(group) ? undefined : settings;
}

/** GL limits and extensions belong to the context and must be re-read on restore. */
export class TextureSampler {
  private extension: EXT_texture_filter_anisotropic | null = null;
  private maxAniso = 1;
  private maxW = 1;
  private maxH = 1;
  private bias: WebGLUniformLocation | null = null;
  private lastScale = NaN;
  bind(gl: WebGL2RenderingContext, program: WebGLProgram): void {
    const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    const limit = Math.min(
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      gl.getParameter(gl.MAX_TEXTURE_SIZE)
    );
    this.maxW = Math.min(limit, viewport[0]);
    this.maxH = Math.min(limit, viewport[1]);
    this.extension = gl.getExtension('EXT_texture_filter_anisotropic');
    this.maxAniso = this.extension
      ? gl.getParameter(this.extension.MAX_TEXTURE_MAX_ANISOTROPY_EXT)
      : 1;
    this.bias = gl.getUniformLocation(program, 'u_filter');
    this.lastScale = NaN;
  }
  upload(gl: WebGL2RenderingContext, settings?: Sampling): void {
    if (this.extension && settings?.anisotropy && settings.anisotropy > 1) {
      gl.texParameterf(
        gl.TEXTURE_2D,
        this.extension.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(this.maxAniso, settings.anisotropy)
      );
    }
  }
  use(gl: WebGL2RenderingContext, settings?: Sampling): void {
    // Zero is reserved for the original trilinear sampler.
    const scale = settings ? 2 ** settings.mipBias : 0;
    if (scale === this.lastScale) return;
    gl.uniform2f(this.bias, scale || 1, scale ? 1 : 0);
    this.lastScale = scale;
  }
  resize(
    c: HTMLCanvasElement,
    settings?: Sampling,
    target?: { width: number; height: number }
  ): void {
    const dpr = c.ownerDocument.defaultView?.devicePixelRatio || window.devicePixelRatio || 1;
    // Exports specify physical pixels. Do not apply the screen scale a second time.
    const explicit =
      target &&
      Number.isFinite(target.width) &&
      Number.isFinite(target.height) &&
      target.width > 0 &&
      target.height > 0;
    const w = explicit ? target.width : c.clientWidth;
    const h = explicit ? target.height : c.clientHeight;
    const scale = pixelRatio(
      w,
      h,
      explicit ? 1 : settings ? dpr : Math.min(2, dpr),
      this.maxW,
      this.maxH
    );
    const round = explicit || settings ? Math.round : Math.floor;
    const x = Math.max(1, round(w * scale)),
      y = Math.max(1, round(h * scale));
    // On rotation shrink the larger side first, avoiding a transient square buffer.
    if (y < c.height) c.height = y;
    if (x !== c.width) c.width = x;
    if (y !== c.height) c.height = y;
  }
}
