/** Compile the shared character shaders. Material snippets live next to their uniforms. */
import { CAST_FILTER } from './castLight.ts';
import { LIP_PAINT } from './lipSeam.ts';
import { ART_SAMPLE } from './textureSampling.ts';
import { CORD_UNIFORMS, CORD_FINISH } from './cordBridge.ts';
import { HAIR_UNIFORMS, HAIR_FINISH, HAIR_COVERAGE } from './hairMaterial.ts';

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;

uniform vec2 u_canvasSize;
uniform vec2 u_viewportSize;
uniform float u_zoom;
uniform vec2 u_pan;
uniform vec2 u_offsetPx;
uniform vec4 u_cast;
uniform highp int u_mode;

out vec2 v_uv;
out vec2 v_pos;

void main() {
  v_uv = a_uv;
  v_pos = a_pos;
  if (u_mode == 10) {
    gl_Position=vec4(2.*((a_pos+u_offsetPx)*u_cast.xy+u_cast.zw)-1.,0.,1.);
    return;
  }
  float modelAspect = u_canvasSize.x / u_canvasSize.y;
  float viewAspect = u_viewportSize.x / u_viewportSize.y;

  float scaleX = 1.0;
  float scaleY = 1.0;
  if (viewAspect > modelAspect) {
    scaleX = modelAspect / viewAspect;
  } else {
    scaleY = viewAspect / modelAspect;
  }

  vec2 norm = ((a_pos + u_offsetPx) / u_canvasSize) * 2.0 - 1.0;
  norm.y = -norm.y;

  vec2 fitted = vec2(norm.x * scaleX, norm.y * scaleY) * u_zoom + u_pan;
  gl_Position = vec4(fitted, 0.0, 1.0);
}
`;

// Textures are uploaded with UNPACK_PREMULTIPLY_ALPHA_WEBGL = true so bilinear/mipmap
// sampling across transparent (0,0,0,0) borders produces zero dark-fringe halos.
const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_pos;

uniform sampler2D u_tex;
${ART_SAMPLE}
${LIP_PAINT}
uniform float u_opacity;
uniform vec4 u_lashFold; // inner tip UV scale + offset, lower fringe start, strength
uniform float u_lidShade;
${HAIR_UNIFORMS}
${CORD_UNIFORMS}
uniform float u_alphaCutoff;
uniform float u_ledGlow;
uniform float u_cheekBlush;
uniform float u_sparkleBoost;
uniform vec2 u_headAngles;
uniform vec3 u_faceAxis;
uniform vec2 u_faceOrigin;
uniform vec3 u_nose;     // projected nose tip (rig px), interocular span (rig px)
uniform vec2 u_noseAxis; // cos/sin of the eye line after head roll
uniform vec2 u_faceEdge[24]; // front face outline (left, right) per row, span units
uniform vec3 u_faceRows;     // top, bottom row, 1 when the outline is known
uniform vec2 u_vClip; // x: texture-v cut (texels with smaller v are not drawn; < -0.5 disables), y: soft half-width in v
uniform highp int u_mode; // what to draw; see DrawMode
uniform vec3 u_shadowCol; // cast-shadow colour for mode 3
uniform vec2 u_castRamp; // fade a tilted brim from its lifted edge in the caster's rest UV
uniform sampler2D u_clipMask; // screen-sized coverage of the clipping part
uniform int u_useClip;
${CAST_FILTER}

out vec4 outColor;

void main() {
  if (u_mode == 1) {
    if (texture(u_tex, v_uv).a < 0.08) discard;
    float a = u_opacity;
    outColor = vec4(u_shadowCol * a, a);
    return;
  }
  if (u_mode == 10) {
    float a=texture(u_tex,v_uv).a*u_opacity;
    if(u_castRamp.y>u_castRamp.x) a*=smoothstep(u_castRamp.x,u_castRamp.y,v_uv.x);
    outColor=vec4(a);
    return;
  }
  if (u_mode == 11 || u_mode == 12) {
    float a=texture(u_tex,v_uv).a;
    if(a<=.002)discard;
    float sa=u_opacity*castMask(v_pos*u_cast.xy+u_cast.zw);
    if (u_mode == 12)sa*=a;
    outColor=vec4(u_shadowCol*sa,sa);
    return;
  }
  if (u_mode == 8 || u_mode == 9) {
    outColor=lipSurface(v_uv,u_mode==9)*u_opacity;
    if(u_useClip == 1)outColor*=texelFetch(u_clipMask,ivec2(gl_FragCoord.xy),0).a;
    else if (u_useClip == 2) outColor *= 1.0 - texelFetch(u_clipMask,ivec2(gl_FragCoord.xy),0).a;
    return;
  }
  if (u_mode == 5) {
    // Stand-in tongue for a rig with no tongue-out layer: a capsule in the inner tongue's own
    // colour, straight-sided above and round at the tip, fading in below the lip.
    vec2 q = vec2((v_uv.x - 0.5) * 2.0, v_uv.y);
    float halfWidth = mix(0.72, 0.60, smoothstep(0.18, 0.64, q.y));
    float d = length(vec2(q.x / halfWidth, max(q.y - 0.54, 0.0) / 0.40));
    float soft = max(fwidth(d), 0.03);
    float cover = (1.0 - smoothstep(1.0 - soft, 1.0 + soft, d)) * smoothstep(0.18, 0.42, q.y) * u_opacity;
    if (cover <= 0.002) discard;

    // The colour: the tongue art averaged down its middle (level 0, safe after the discard).
    vec4 sum = vec4(0.0);
    for (int k = 0; k < 4; k++) {
      vec4 t = textureLod(u_tex, vec2(0.5, 0.40 + 0.107 * float(k)), 0.0);
      if (t.a > 0.2) sum += vec4(clamp(t.rgb / t.a, 0.0, 1.0) * t.a, t.a);
    }
    vec3 flesh = sum.a > 0.01 ? sum.rgb / sum.a : vec3(0.95, 0.58, 0.58);

    // Darker under the lip and along the middle line, and toward the edge.
    float underLip = 0.20 * (1.0 - smoothstep(0.20, 0.50, q.y));
    float midLine = 0.10 * (1.0 - smoothstep(0.0, 0.14, abs(q.x))) * smoothstep(0.26, 0.42, q.y) * (1.0 - smoothstep(0.64, 0.80, q.y));
    float edge = 0.72 * smoothstep(0.76, 0.96, d) * smoothstep(0.28, 0.44, q.y);
    vec3 col = mix(flesh * (1.0 - underLip - midLine), flesh * vec3(0.54, 0.36, 0.40), edge);
    outColor = vec4(col * cover, cover);
    return;
  }

  vec4 c = (u_mode==2 || u_mode==3) ? texture(u_tex,v_uv) : sampleArt(v_uv);
${HAIR_FINISH}
${CORD_FINISH}
  c.rgb *= vec3(1.0) - vec3(0.94, 1.0, 0.90) * u_lidShade;
  if (u_lashFold.w > 0.0) {
    float inner = smoothstep(0.0, 1.0, u_lashFold.x * v_uv.x + u_lashFold.y);
    float low = smoothstep(u_lashFold.z, u_lashFold.z + 0.15, v_uv.y);
    c *= 1.0 - u_lashFold.w * max(inner, low);
  }
  if (u_vClip.x > -0.5) {
    // Sliding mouth_tongue_out: hide what is still inside the mouth (premultiplied, so scale all).
    c *= smoothstep(u_vClip.x - u_vClip.y, u_vClip.x + u_vClip.y, v_uv.y);
  }
  if (u_mode == 2) {
    if (c.a < u_alphaCutoff) discard;
    outColor = vec4(1.0);
    return;
  }
  if (u_mode == 4) {
    // Clip mask for the screen-sized clip texture: the same alpha threshold as the stencil
    // mask, spread over one screen pixel so the clipped part ends on an anti-aliased edge.
    float m = clamp((c.a - u_alphaCutoff) / max(fwidth(c.a), 1e-4) + 0.5, 0.0, 1.0);
    outColor = vec4(m);
    return;
  }

  if (c.a <= 0.002) discard;

  if (u_mode == 6) {
    outColor = vec4(c.a * u_opacity);
    return;
  }
  if (u_mode == 3 || u_mode == 7) {
    float sa = c.a * u_opacity;
    if(u_mode == 7) sa *= u_castStep.x > 0.0 ? castMask(gl_FragCoord.xy*u_cast.xy) : texelFetch(u_clipMask,ivec2(gl_FragCoord.xy),0).a;
    outColor = vec4(u_shadowCol * sa, sa);
    return;
  }

  if (u_ledGlow > 0.001 || u_sparkleBoost > 0.001 || u_cheekBlush > 0.001) {
    vec3 rgb = clamp(c.rgb / c.a, 0.0, 1.0);

    // Cybernetic cat-ear cyan/neon-lime LED emissive glow
    if (u_ledGlow > 0.001) {
      float cyanMask = smoothstep(0.34, 0.85, rgb.b) * smoothstep(0.24, 0.75, rgb.g);
      float limeMask = smoothstep(0.42, 0.85, rgb.g) * (1.0 - smoothstep(0.35, 0.75, rgb.r * 0.5));
      rgb += vec3(0.08, 0.30, 0.45) * cyanMask * u_ledGlow * 0.7;
      rgb += vec3(0.20, 0.46, 0.09) * limeMask * u_ledGlow * 0.7;
      rgb = min(rgb, vec3(1.0));
    }

    // Glossy Eye Jelly, Iris Glow & starry specular boost
    if (u_sparkleBoost > 0.001) {
      rgb = min(vec3(1.0), rgb * (1.0 + u_sparkleBoost * 0.32));
    }

    // Dynamic rosy cheek blush on earless face_base
    if (u_cheekBlush > 0.001) {
      vec2 leftCheek = vec2(0.23, 0.69);
      vec2 rightCheek = vec2(0.77, 0.69);
      float dL = length((v_uv - leftCheek) * vec2(1.0, 1.55));
      float dR = length((v_uv - rightCheek) * vec2(1.0, 1.55));
      float blush = (smoothstep(0.24, 0.02, dL) + smoothstep(0.24, 0.02, dR)) * u_cheekBlush * 0.38;
      rgb = mix(rgb, vec3(1.0, 0.44, 0.54), clamp(blush, 0.0, 0.48));
    }

    c.rgb = rgb * c.a;
  }

  if (u_headAngles.x != 0.0 || u_headAngles.y != 0.0) {
    // Face-local coordinates follow the painted eye line rather than screen space.
    vec2 r = v_uv * u_faceAxis.xy + u_faceOrigin;
    float ct = cos(u_faceAxis.z), st = sin(u_faceAxis.z);
    vec2 f = vec2(ct*r.x+st*r.y, -st*r.x+ct*r.y);
    float up = max(0.0,u_headAngles.y);
    float down = max(0.0,-u_headAngles.y);
    float side = smoothstep(0.33,1.04,abs(f.x));
    float shade = down*(0.038*smoothstep(0.10,0.74,f.y)+0.045*side);
    c.rgb *= vec3(1.0)-vec3(0.62,1.0,0.88)*shade;
    if (u_faceRows.z > 0.0 && u_headAngles.x != 0.0) {
      // Near side of a turned head: a pale side plane.
      float h = clamp((f.y-u_faceRows.x)/(u_faceRows.y-u_faceRows.x), 0.0, 1.0);
      float t = h*23.0;
      int i0 = int(floor(t));
      int i1 = min(i0+1, 23);
      vec2 e = mix(u_faceEdge[i0], u_faceEdge[i1], t-float(i0));
      float s = (f.x-e.x)/max(1e-3, e.y-e.x);
      float sn = u_headAngles.x > 0.0 ? s : 1.0-s;
      float k = smoothstep(0.05, 0.85, abs(u_headAngles.x));
      float plane = (1.0-smoothstep(0.10, 0.36, sn))*smoothstep(0.08, 0.30, h)*k;
      // The painted blush already warms the lower cheek; keep the plane itself pale.
      plane *= 1.0-0.6*smoothstep(0.55, 0.75, h);
      c.rgb *= vec3(1.0) - vec3(0.0, 0.028, 0.03)*plane;
    } else if (u_faceRows.z <= 0.0) {
      c.rgb *= vec3(1.0)-vec3(0.62,1.0,0.88)*smoothstep(0.18,0.92,-f.x*u_headAngles.x)*0.105;
    }
    if (u_nose.z > 0.0 && abs(u_headAngles.x) > 0.02) {
      // Nose in profile: a fold that points toward the turn, with the bridge
      // fading upward and the side plane shaded behind it.
      vec2 d = v_pos - u_nose.xy;
      vec2 q = vec2(u_noseAxis.x*d.x + u_noseAxis.y*d.y,
                   -u_noseAxis.y*d.x + u_noseAxis.x*d.y) / u_nose.z;
      float yaw = u_headAngles.x;
      float k = smoothstep(0.08, 0.75, abs(yaw));
      q.x *= sign(yaw);
      vec2 B = vec2(-0.05*k, -0.16);
      vec2 C = vec2(-0.035*k, 0.062);
      // Drawn like the painting around it: about one art pixel wide with a soft edge of its
      // own (an art pixel is ~0.01 span), not a crisp one-screen-pixel vector line.
      float aa = max(fwidth(q.x), fwidth(q.y));
      float soft = max(0.007, aa);
      float tU = clamp(dot(q,B)/dot(B,B), 0.0, 1.0);
      float tL = clamp(dot(q,C)/dot(C,C), 0.0, 1.0);
      float lineU = (1.0-smoothstep(0.002, 0.004+1.6*soft, length(q-B*tU)))
        * (1.0-tU)*(1.0-tU) * 0.22;
      float wL = 0.0045*(1.2-0.6*tL);
      float lineL = (1.0-smoothstep(wL-0.002, wL+soft, length(q-C*tL))) * (1.0-0.5*tL);
      float line = max(lineU, lineL) * k;
      float edge = q.y < 0.0 ? B.x*(q.y/B.y) : C.x*(q.y/C.y);
      float behind = edge - q.x;
      float plane = smoothstep(0.0, 0.015, behind) * (1.0-smoothstep(0.02, 0.10, behind))
        * smoothstep(-0.18, -0.06, q.y) * (1.0-smoothstep(0.04, 0.09, q.y)) * k;
      c.rgb *= vec3(1.0) - vec3(0.30, 0.70, 0.62)*plane*0.14;
      // The warm brown of the painted mouth line, not a saturated red.
      c.rgb = mix(c.rgb, c.rgb*vec3(0.80, 0.62, 0.58), line*0.75);
    }
  }
  outColor = vec4(c.rgb * u_opacity, c.a * u_opacity);
  if (u_useClip == 1) outColor *= texelFetch(u_clipMask, ivec2(gl_FragCoord.xy), 0).a;
  else if (u_useClip == 2) outColor *= 1.0 - texelFetch(u_clipMask, ivec2(gl_FragCoord.xy), 0).a;
${HAIR_COVERAGE}
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${log}`);
  }
  return sh;
}

export function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  let fs: WebGLShader | null = null;
  let prog: WebGLProgram | null = null;
  try {
    fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    prog = gl.createProgram();
    if (!prog) throw new Error('Failed to create program');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  } catch (err) {
    if (prog) gl.deleteProgram(prog);
    if (fs) gl.deleteShader(fs);
    gl.deleteShader(vs);
    throw err;
  }
}
