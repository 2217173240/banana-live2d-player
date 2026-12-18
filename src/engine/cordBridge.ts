import type { CordBridge } from '../characters/types.ts';

export const CORD_UNIFORMS = `
uniform vec4 u_cordAxis;
uniform vec4 u_cordHeight;
uniform vec4 u_cordInk;
uniform vec2 u_cordRadius;
`;

export const CORD_FINISH = `
  // Hermite arc in rest coordinates. Use the same mesh and occlusion as the
  // surviving pieces of the cord. Retain the original paint in the overlap.
  if(u_cordAxis.x > 0.0){
    vec2 p=v_uv*u_cordAxis.xz+u_cordAxis.yw;
    float t=clamp(p.x,0.,1.);
    vec4 a=u_cordHeight;
    float dy=((a.x*t+a.y)*t+a.z)*t;
    float slope=((3.*a.x*t+2.*a.y)*t+a.z)*a.w;
    float d=(p.y-dy)*inversesqrt(1.+slope*slope);
    float r=mix(u_cordRadius.x,u_cordRadius.y,t);
    float aa=max(1.e-4,length(vec2(dFdx(d),dFdy(d))));
    float coverage=clamp((r-abs(d))/aa+0.5,0.,1.)-clamp((-r-abs(d))/aa+0.5,0.,1.);
    float join=smoothstep(0.,0.049,t)*(1.-smoothstep(.88,1.,t));
    c.rgb=min(c.aaa,c.rgb+c.a*u_cordInk.w);
    c=mix(c,vec4(c.rgb+u_cordInk.rgb*(1.-c.a),1.)*coverage,join);
  }
`;

function hermite({ from, to }: CordBridge) {
  const width = to[0] - from[0],
    dy = to[1] - from[1];
  const m0 = from[2] * width,
    m1 = to[2] * width;
  return [m0 + m1 - 2 * dy, 3 * dy - 2 * m0 - m1, m0, 1 / width] as const;
}

export class CordMaterial {
  private axis: WebGLUniformLocation | null = null;
  private height: WebGLUniformLocation | null = null;
  private ink: WebGLUniformLocation | null = null;
  private radius: WebGLUniformLocation | null = null;
  private active = false;

  bind(gl: WebGL2RenderingContext, program: WebGLProgram): void {
    this.axis = gl.getUniformLocation(program, 'u_cordAxis');
    this.height = gl.getUniformLocation(program, 'u_cordHeight');
    this.ink = gl.getUniformLocation(program, 'u_cordInk');
    this.radius = gl.getUniformLocation(program, 'u_cordRadius');
    this.active = false;
  }
  layer(
    gl: WebGL2RenderingContext,
    b: { x: number; y: number; w: number; h: number },
    bridge?: CordBridge
  ): void {
    if (bridge) {
      const { from, to, ink } = bridge;
      const a = hermite(bridge);
      gl.uniform4f(this.axis, b.w * a[3], (b.x - from[0]) * a[3], b.h, b.y - from[1]);
      gl.uniform4f(this.height, ...a);
      gl.uniform4f(this.ink, ...ink, bridge.lift ?? 0);
      gl.uniform2f(this.radius, from[3] * 0.5, to[3] * 0.5);
      this.active = true;
    } else if (this.active) {
      gl.uniform4f(this.axis, 0, 0, 0, 0);
      this.active = false;
    }
  }
}
