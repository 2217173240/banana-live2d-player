import type { HairFinish } from '../characters/types.ts';

export const HAIR_UNIFORMS = `
uniform vec4 u_hairWindow;
uniform vec4 u_hairFinish;
uniform vec4 u_napeBasis;
uniform vec4 u_napeTone;
uniform float u_shellCover;
`;

export const HAIR_FINISH = `
  if (u_shellCover != 0.0) {
    float side = (0.5-v_uv.x) * sign(u_shellCover);
    float h = smoothstep(0.11,0.32,v_uv.y)*(1.0-smoothstep(0.71,0.97,v_uv.y));
    c *= smoothstep(-0.04,0.15,side)*h;
  }
  // Work on the painted layer in UV space, before any clip and in premultiplied colour.
  if (u_hairFinish.y != 0.0) {
    float neighbour = texture(u_tex, v_uv + vec2(u_hairFinish.y,0.0)).a;
    float v = (v_uv.y-u_hairFinish.z)/(u_hairFinish.w-u_hairFinish.z);
    float band = smoothstep(0.,0.18,v)*(1.-smoothstep(0.82,1.,v));
    vec3 ink = vec3(0.392,0.382,0.370)*c.a;
    c.rgb = mix(c.rgb,min(c.rgb,ink),band*(1.-neighbour));
  }
  if (u_napeTone.w > 0.0) {
    vec2 d = v_pos - u_napeBasis.xy;
    vec2 p = vec2(dot(d,u_napeBasis.zw), dot(d,vec2(-u_napeBasis.w,u_napeBasis.z)));
    float centre = 1.0-smoothstep(0.84,1.06,abs(p.x));
    float below = smoothstep(-0.94,-0.24,p.y) * (1.-smoothstep(0.5,0.92,p.y));
    c.rgb = mix(c.rgb, min(c.rgb, u_napeTone.rgb * c.a), u_napeTone.a * centre * below);
  }
`;

// Preserve the source silhouette even where a moving part exposes empty space.
// First pass places (1-f) of the ink in front. A destination-over pass restores
// the remainder only where no other surface backed this pixel.
export const HAIR_COVERAGE = `
  if (u_hairFinish.x != 0.0) {
    vec2 t = smoothstep(vec2(0.0),vec2(1.0),v_uv * u_hairWindow.xz + u_hairWindow.yw);
    float f = abs(u_hairFinish.x)*t.x*t.y;
    float back = f/max(1.e-5, 1.0 - outColor.a*(1.0-f));
    outColor *= u_hairFinish.x < 0.0 ? back : (1.0-f);
  }
`;

interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class HairMaterial {
  private window: WebGLUniformLocation | null = null;
  private finish: WebGLUniformLocation | null = null;
  private basis: WebGLUniformLocation | null = null;
  private tone: WebGLUniformLocation | null = null;
  private cover: WebGLUniformLocation | null = null;
  private readonly controls = new Float32Array(4);
  private changed = false;
  private tinted = false;

  bind(gl: WebGL2RenderingContext, program: WebGLProgram): void {
    this.cover = gl.getUniformLocation(program, 'u_shellCover');
    this.window = gl.getUniformLocation(program, 'u_hairWindow');
    this.finish = gl.getUniformLocation(program, 'u_hairFinish');
    this.basis = gl.getUniformLocation(program, 'u_napeBasis');
    this.tone = gl.getUniformLocation(program, 'u_napeTone');
    this.controls[0] = 0;
    this.changed = this.tinted = false;
  }

  surface(gl: WebGL2RenderingContext, yaw: number): void {
    gl.uniform1f(this.cover, yaw);
  }

  frame(gl: WebGL2RenderingContext, x: number, y: number, c: number, s: number): void {
    gl.uniform4f(this.basis, x, y, c, s);
  }

  under(gl: WebGL2RenderingContext): boolean {
    if (!(this.controls[0] > 0)) return false;
    this.controls[0] *= -1;
    gl.uniform4fv(this.finish, this.controls);
    return true;
  }

  layer(
    gl: WebGL2RenderingContext,
    b: Bounds,
    f: HairFinish | undefined,
    shadow: readonly number[] | undefined
  ): void {
    if (f) {
      const q = f.fadeY,
        t = f.fadeX,
        k = f.ink;
      const sy = q ? 1 / (q[1] - q[0]) : 0,
        sx = t ? 1 / (t[1] - t[0]) : 0;
      if (q || t)
        gl.uniform4f(
          this.window,
          b.w * sx,
          t ? (b.x - t[0]) * sx : 1,
          b.h * sy,
          q ? (b.y - q[0]) * sy : 1
        );
      const weight = q || t ? 1 : 0;
      const u = this.controls;
      u[0] = weight;
      u[1] = k ? k[2] / b.w : 0;
      u[2] = k ? (k[0] - b.y) / b.h : 0;
      u[3] = k ? (k[1] - b.y) / b.h : 1;
      gl.uniform4fv(this.finish, u);
      this.changed = true;
    } else if (this.changed) {
      this.controls[0] = 0;
      gl.uniform4f(this.finish, 0, 0, 0, 1);
      this.changed = false;
    }
    if (shadow && !this.tinted) {
      gl.uniform4f(this.tone, shadow[0], shadow[1], shadow[2], shadow[3]);
      this.tinted = true;
    } else if (!shadow && this.tinted) {
      gl.uniform4f(this.tone, 0, 0, 0, 0);
      this.tinted = false;
    }
  }
}
