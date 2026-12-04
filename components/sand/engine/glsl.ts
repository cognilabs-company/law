// GLSL for the sand (WebGL2, GLSL ES 3.00; three.js maps `varying` and
// `gl_FragColor` to their 3.00 forms for ShaderMaterial). `W` is defined
// per material as the width of the state textures.
//
// State per grain: position texture (xyz + brightness) and velocity texture
// (xyz + brightness, +10 when the grain must jump). Every frame:
//   velocity pass  — forces: spring to its home, turbulence, pointer, burst
//   position pass  — p += v·dt (symplectic Euler: uses the new velocity)
// The "home" is where the grain belongs right now: between the snapshot A
// (where the previous shape was) and the target B, with a stagger per grain
// and a detour (swirl, spread, rise) in the middle of the trip.

/** Integer hash (PCG) → [0, 1). */
export const HASH = /* glsl */ `
uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float rnd(uint v) { return float(pcg(v)) * (1.0 / 4294967295.0); }
`;

/**
 * Simplex noise with its analytic gradient, and curl noise from it.
 * Noise: Ian McEwan, Ashima Arts / Stefan Gustavson, MIT licence
 * (https://github.com/stegu/webgl-noise). Curl of the vector potential
 * (n1, n2, n3) is divergence free: grains swirl without bunching up
 * (Bridson et al., "Curl-noise for procedural fluid flow", 2007).
 */
export const NOISE = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v, out vec3 gradient) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  vec4 m2 = m * m;
  vec4 m4 = m2 * m2;
  vec4 pdotx = vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3));
  vec4 temp = m2 * m * pdotx;
  gradient = -8.0 * (temp.x * x0 + temp.y * x1 + temp.z * x2 + temp.w * x3);
  gradient += m4.x * p0 + m4.y * p1 + m4.z * p2 + m4.w * p3;
  gradient *= 105.0;
  return 105.0 * dot(m4, pdotx);
}

vec3 curl3(vec3 p) {
  vec3 g1;
  vec3 g2;
  vec3 g3;
  snoise(p, g1);
  snoise(p + vec3(31.416, -47.853, 12.793), g2);
  snoise(p + vec3(-233.145, -113.408, -185.31), g3);
  return vec3(g3.y - g2.z, g1.z - g3.x, g2.x - g1.y);
}
`;

/** The home of a grain: where it belongs at this moment. */
export const HOME = /* glsl */ `
uniform sampler2D uA;
uniform sampler2D uB;
uniform int uKind;
uniform vec4 uFlow;
uniform mat3 uRot;
uniform float uScale;
uniform vec3 uOff;
uniform float uSpin;
uniform float uDiff;
uniform float uFlowT;
uniform float uT;
uniform float uStagger;
uniform vec4 uKeyW;
uniform vec3 uKeyAxis;
uniform vec3 uKeyOrigin;
uniform float uKeyRad;
uniform float uKeyFromA;
uniform vec3 uMorphC;
uniform vec3 uDetour;

// Target grain at time t in the shape's own space; w = brightness,
// u = flow phase (-1 for a still shape).
vec4 targetLocal(vec4 d, float t, float spin, out float u) {
  u = -1.0;
  if (uKind == 1) {
    // Vortex: radius falls linearly with the phase, angle follows a log
    // spiral, so the swirl speeds up towards the centre.
    u = fract(d.x + t * uFlow.w);
    float r = mix(uFlow.x, uFlow.y, u);
    float th = d.y + uFlow.z * log(uFlow.x / r) + spin;
    float tone = d.w * smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.86, 1.0, u));
    return vec4(r * cos(th), d.z * (0.02 + 0.05 * r / uFlow.x), r * sin(th), tone);
  }
  if (uKind == 2) {
    // Burst: grains run out along their ray, fading as they go.
    u = fract(d.w + t * uFlow.w);
    float r = mix(uFlow.x, uFlow.y * d.z, pow(u, uFlow.z));
    float s = sqrt(max(0.0, 1.0 - d.y * d.y));
    float th = d.x + spin;
    float h = fract(sin(d.x * 91.7) * 43758.5453);
    float tone = (0.5 + 0.5 * h) * smoothstep(0.0, 0.05, u) * pow(1.0 - u, 1.3);
    return vec4(vec3(cos(th) * s, sin(th) * s, d.y) * r, tone);
  }
  // Still shape, spinning around its own y axis; with uDiff the inner part
  // turns faster than the outer.
  float rr = length(d.xz);
  float a = spin * (1.0 + uDiff * (0.8 / max(rr, 0.16) - 1.0));
  float c = cos(a);
  float s = sin(a);
  return vec4(c * d.x - s * d.z, d.y, s * d.x + c * d.z, d.w);
}

struct Home {
  vec3 pos;
  float tone;
  float e;
  float bump;
};

Home homeOf(ivec2 ij, uint id, vec4 L) {
  vec4 A = texelFetch(uA, ij, 0);
  vec3 pb = uOff + uScale * (uRot * L.xyz);
  float s1 = rnd(id * 3u + 1u);
  float s2 = rnd(id * 3u + 2u);
  // When this grain starts: a blend of a sweep along an axis, distance from
  // the centre, chance, and distance from a point (a click). A negative
  // weight runs that term backwards.
  vec3 kp = mix(pb, A.xyz, uKeyFromA);
  vec4 terms = vec4(
    clamp(dot(kp - uMorphC, uKeyAxis) / uKeyRad * 0.5 + 0.5, 0.0, 1.0),
    clamp(length(kp - uMorphC) / uKeyRad, 0.0, 1.0),
    s1,
    clamp(length(kp - uKeyOrigin) / (2.0 * uKeyRad), 0.0, 1.0));
  terms = mix(terms, 1.0 - terms, step(uKeyW, vec4(-1e-6)));
  vec4 w = abs(uKeyW);
  float key = dot(terms, w) / max(w.x + w.y + w.z + w.w, 1e-4);
  float m = clamp((uT - uStagger * key) / max(1.0 - uStagger, 1e-3), 0.0, 1.0);
  Home H;
  // Smootherstep: zero speed and zero acceleration at both ends.
  H.e = m * m * m * (m * (m * 6.0 - 15.0) + 10.0);
  // 16 m² (1 − m)²: 0 at both ends, 1 half way. The detour rides on it.
  H.bump = 16.0 * m * m * (1.0 - m) * (1.0 - m);
  vec3 h = mix(A.xyz, pb, H.e);
  float ang = uDetour.y * H.bump * (0.6 + 0.8 * s2);
  float c = cos(ang);
  float s = sin(ang);
  vec2 q = h.xy - uMorphC.xy;
  h.xy = uMorphC.xy + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  vec3 dc = h - uMorphC;
  float dl = length(dc);
  h += (dl > 1e-4 ? dc / dl : vec3(0.0, 1.0, 0.0)) * uDetour.x * H.bump * (0.4 + s1);
  h.y += uDetour.z * H.bump * (s2 - 0.3);
  H.pos = h;
  H.tone = mix(A.w, L.w, H.e);
  return H;
}
`;

export const QUAD_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const VEL_FRAG = /* glsl */ `
${HASH}
${NOISE}
${HOME}
uniform sampler2D uPos;
uniform sampler2D uVel;
uniform float uDt;
uniform float uTime;
uniform float uSpinRate;
uniform float uK;
uniform float uZeta;
uniform float uDrag;
uniform float uAmb;
uniform float uTurb;
uniform float uFreq;
uniform vec3 uPtr;
uniform vec3 uPtrVel;
uniform float uPtrOn;
uniform float uPtrR;
uniform vec4 uBurst;
uniform float uBurstOn;
uniform float uStill;

void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  uint id = uint(ij.y * W + ij.x);
  vec4 D = texelFetch(uB, ij, 0);
  float uNow;
  float uPrev;
  vec4 Ln = targetLocal(D, uFlowT, uSpin, uNow);
  Home H = homeOf(ij, id, Ln);
  if (uStill > 0.5) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, H.tone);
    return;
  }
  // Speed of the home itself (spin, flow), so moving targets are tracked
  // without lag.
  vec4 Lp = targetLocal(D, uFlowT - uDt, uSpin - uSpinRate * uDt, uPrev);
  bool wrapped = uKind != 0 && uNow < uPrev;
  vec3 vh = wrapped ? vec3(0.0) : uScale * (uRot * (Ln.xyz - Lp.xyz)) / max(uDt, 1e-4) * H.e;

  vec4 P = texelFetch(uPos, ij, 0);
  vec3 x = P.xyz;
  vec3 v = texelFetch(uVel, ij, 0).xyz;
  vec3 cn = curl3(x * uFreq + vec3(0.0, 0.0, uTime * 0.06));
  vec3 acc = vec3(0.0);
  float kf = 1.0;

  if (uBurstOn > 0.001) {
    // Click: a shock ring runs out from the point, springs let go as it
    // passes and catch again from the point outwards, with a swirl.
    float tb = uBurst.w;
    vec3 dv = x - uBurst.xyz;
    float d = length(dv);
    vec3 n = d > 1e-4 ? dv / d : vec3(0.0, 1.0, 0.0);
    float g = exp(-pow((d - tb * 4.5) / 0.3, 2.0));
    vec3 kick = n * g * 55.0 * exp(-tb * 0.7);
    float arrive = d / 4.5;
    float back = 0.7 + d * 0.5;
    float off = smoothstep(arrive, arrive + 0.15, tb) * (1.0 - smoothstep(back, back + 1.0, tb));
    float ret = smoothstep(back - 0.3, back + 0.4, tb) * (1.0 - smoothstep(back + 0.4, back + 1.5, tb));
    kick.xy += vec2(-n.y, n.x) * ret * 9.0;
    kick += cn * off * 3.0;
    acc += kick * uBurstOn;
    kf = 1.0 - 0.96 * off * uBurstOn;
  }

  // Critically damped spring towards home (ζ ≈ 0.85); it softens during
  // the trip so the turbulence can carry the grains.
  float k = uK * kf * (1.0 - 0.82 * H.bump);
  float c = 2.0 * uZeta * sqrt(k);
  acc += k * (H.pos - x) + c * (vh - v) - uDrag * v;
  acc += cn * (uAmb + uTurb * H.bump);

  if (uPtrOn > 0.001) {
    vec2 dp = x.xy - uPtr.xy;
    float d = length(dp);
    if (d < uPtrR) {
      float f = 1.0 - d / uPtrR;
      f *= f * uPtrOn;
      vec2 n = dp / max(d, 1e-3);
      acc.xy += (n * 26.0 + vec2(-n.y, n.x) * 10.0 + uPtrVel.xy * 5.0) * f;
    }
  }

  v += acc * uDt;
  float sp = length(v);
  if (sp > 14.0) v *= 14.0 / sp;
  float tone = H.tone;
  if (wrapped && H.e > 0.999) {
    // A flowing grain went round (centre → edge): it jumps, unseen.
    v = vec3(0.0);
    tone += 10.0;
  }
  gl_FragColor = vec4(v, tone);
}
`;

export const POS_FRAG = /* glsl */ `
${HASH}
${HOME}
uniform sampler2D uPos;
uniform sampler2D uVelNew;
uniform float uDt;
uniform float uStill;

void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec4 V = texelFetch(uVelNew, ij, 0);
  if (uStill > 0.5 || V.w >= 9.0) {
    uint id = uint(ij.y * W + ij.x);
    float u;
    Home H = homeOf(ij, id, targetLocal(texelFetch(uB, ij, 0), uFlowT, uSpin, u));
    gl_FragColor = vec4(H.pos, H.tone);
    return;
  }
  vec4 P = texelFetch(uPos, ij, 0);
  gl_FragColor = vec4(P.xyz + V.xyz * uDt, V.w);
}
`;

/** Writes every grain's current home: the start of the next trip. */
export const SNAP_FRAG = /* glsl */ `
${HASH}
${HOME}
void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  uint id = uint(ij.y * W + ij.x);
  float u;
  Home H = homeOf(ij, id, targetLocal(texelFetch(uB, ij, 0), uFlowT, uSpin, u));
  gl_FragColor = vec4(H.pos, H.tone);
}
`;

export const FILL_FRAG = /* glsl */ `
uniform vec4 uValue;
void main() { gl_FragColor = uValue; }
`;

export const POINT_VERT = /* glsl */ `
${HASH}
uniform sampler2D uPos;
uniform sampler2D uVel;
uniform float uSize;
uniform float uPx;
uniform float uAlpha;
uniform float uTime;
uniform float uCamZ;
varying float vA;

void main() {
  int id = gl_VertexID;
  ivec2 ij = ivec2(id % W, id / W);
  vec4 P = texelFetch(uPos, ij, 0);
  vec3 v = texelFetch(uVel, ij, 0).xyz;
  float s1 = rnd(uint(id) * 7u + 3u);
  float s2 = rnd(uint(id) * 7u + 5u);
  vec4 mv = modelViewMatrix * vec4(P.xyz, 1.0);
  float depth = max(-mv.z, 0.5);
  // Mostly fine grains, a few coarse ones.
  float grain = 0.7 + 1.6 * pow(s1, 6.0);
  float size = uSize * grain * uPx / depth;
  float tw = 0.72 + 0.28 * sin(uTime * (0.7 + 2.3 * s2) + s1 * 60.0);
  float glow = 1.0 + min(length(v) * 0.18, 0.9);
  float near = clamp(1.0 + (uCamZ - depth) * 0.16, 0.45, 1.35);
  float a = clamp(P.w, 0.0, 2.0) * uAlpha * tw * glow * near;
  // Below one pixel: draw one pixel with the light of the smaller grain.
  if (size < 1.0) {
    a *= size * size;
    size = 1.0;
  }
  gl_PointSize = size;
  gl_Position = projectionMatrix * mv;
  vA = a;
}
`;

export const POINT_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vA;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float a = vA * (1.0 - smoothstep(0.05, 0.25, dot(q, q)));
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor, a);
}
`;

/** Streaks behind fast grains: one line per grain, along its velocity. */
export const TRAIL_VERT = /* glsl */ `
uniform sampler2D uPos;
uniform sampler2D uVel;
uniform float uAlpha;
uniform float uTrail;
uniform float uMaxTrail;
varying float vA;

void main() {
  int id = gl_VertexID;
  int i = id / 2;
  int end = id - i * 2;
  ivec2 ij = ivec2(i % W, i / W);
  vec4 P = texelFetch(uPos, ij, 0);
  vec3 v = texelFetch(uVel, ij, 0).xyz;
  float sp = length(v);
  vec3 tail = v * uTrail;
  float L = length(tail);
  if (L > uMaxTrail) tail *= uMaxTrail / L;
  vec3 p = P.xyz - tail * float(end);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  vA = end == 0 ? clamp(P.w, 0.0, 2.0) * uAlpha * smoothstep(0.12, 1.4, sp) : 0.0;
}
`;

export const TRAIL_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vA;
void main() { gl_FragColor = vec4(uColor, vA); }
`;
