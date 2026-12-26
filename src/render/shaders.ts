export const atomVert = /* glsl */ `
attribute vec3 aColor;
attribute vec2 aFx; // x: glow, y: opacity
varying vec3 vColor; varying vec2 vFx; varying vec3 vN; varying vec3 vV; varying float vDepth;
void main() {
  vColor = aColor; vFx = aFx;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
  vV = normalize(-mv.xyz);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

export const atomFrag = /* glsl */ `
uniform vec2 uFade; // near and far distance for depth dimming
varying vec3 vColor; varying vec2 vFx; varying vec3 vN; varying vec3 vV; varying float vDepth;
float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  if (vFx.y < 0.99 && vFx.y <= dither(gl_FragCoord.xy)) discard;
  vec3 n = normalize(vN), v = normalize(vV), l = normalize(vec3(-0.45, 0.75, 0.65));
  float ndv = max(dot(n, v), 0.0);
  float diff = 0.22 + 0.78 * max(dot(n, l), 0.0);
  float rim = pow(1.0 - ndv, 2.6);
  float spec = pow(max(dot(reflect(-l, n), v), 0.0), 38.0);
  vec3 c = vColor * (diff * 0.95 + vFx.x * (0.35 + 0.65 * ndv)) + (vColor * 0.7 + 0.3) * rim * 0.55 + spec * 0.6;
  float far = smoothstep(uFade.x, uFade.y, vDepth);
  gl_FragColor = vec4(c * mix(1.0, 0.42, far), 1.0);
  #include <colorspace_fragment>
}`;

/** Cell tiles (2D) and cages (3D): glowing outline, faint fill. */
export const cellVert = /* glsl */ `
attribute vec3 aColor;
attribute vec4 aFx; // x: outline, y: fill, z: wall, w: charge 0..1
varying vec3 vColor; varying vec4 vFx; varying vec2 vUv; varying float vDepth;
void main() {
  vColor = aColor; vFx = aFx; vUv = uv;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

export const cellFrag = /* glsl */ `
uniform float uRadius; uniform float uLine; uniform vec2 uFade;
varying vec3 vColor; varying vec4 vFx; varying vec2 vUv; varying float vDepth;
void main() {
  vec2 p = vUv - 0.5;
  vec2 q = abs(p) - (0.5 - uRadius);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
  float aa = fwidth(d);
  float inside = 1.0 - smoothstep(-aa, 0.0, d);
  float line = inside * smoothstep(-uLine - aa, -uLine, d);
  float halo = inside * exp(d * 14.0);
  float pool = vFx.y * (0.35 + 0.65 * exp(-dot(p, p) * 7.0));
  float a = line * vFx.x + halo * vFx.x * 0.28 + inside * pool;
  if (vFx.z > 0.5) { // wall: hatched
    float s = smoothstep(0.35, 0.5, abs(fract((vUv.x + vUv.y) * 4.0) - 0.5));
    a = inside * (0.14 + 0.3 * s) * vFx.x + line * vFx.x * 0.5;
  }
  a *= mix(1.0, 0.4, smoothstep(uFade.x, uFade.y, vDepth));
  gl_FragColor = vec4(vColor * a, a);
  #include <colorspace_fragment>
}`;

/** Camera-facing quads: 0 soft glow, 1 shock ring, 2 target marker, 3+ digits from the atlas. */
export const spriteVert = /* glsl */ `
attribute vec4 aPos; // xyz, size
attribute vec4 aCol; // rgb, strength
attribute vec2 aKind; // kind, offset toward the corner
varying vec4 vCol; varying vec2 vUv; varying float vKind;
void main() {
  vCol = aCol; vUv = uv; vKind = aKind.x;
  vec4 mv = modelViewMatrix * vec4(aPos.xyz, 1.0);
  mv.xy += position.xy * aPos.w + vec2(aKind.y, -aKind.y);
  gl_Position = projectionMatrix * mv;
}`;

export const spriteFrag = /* glsl */ `
uniform sampler2D uAtlas; uniform float uTime;
varying vec4 vCol; varying vec2 vUv; varying float vKind;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p), a = 0.0;
  if (vKind < 0.5) { a = pow(max(1.0 - r, 0.0), 2.2); }
  else if (vKind < 1.5) { a = smoothstep(0.62, 0.9, r) * smoothstep(1.0, 0.92, r); }
  else if (vKind < 2.5) {
    float seg = smoothstep(0.1, 0.2, abs(fract(atan(p.y, p.x) / 6.28318 * 4.0 + uTime * 0.15) - 0.5));
    a = smoothstep(0.78, 0.82, r) * smoothstep(0.94, 0.9, r) * seg;
  } else {
    float i = vKind - 3.0;
    vec2 cell = vec2(mod(i, 8.0), floor(i / 8.0 + 0.001));
    a = texture2D(uAtlas, vec2((cell.x + vUv.x) / 8.0, 1.0 - (cell.y + 1.0 - vUv.y) / 4.0)).r;
  }
  a *= vCol.a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vCol.rgb * a, a);
  #include <colorspace_fragment>
}`;

export const backVert = /* glsl */ `
uniform float uTime; uniform float uAspect; uniform float uStyle; uniform vec2 uView;
varying vec2 vUv; varying float vCloud;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float a = 0.0, w = 0.5; for (int i = 0; i < 5; i++) { a += w * noise(p); p = p * 2.03 + 7.1; w *= 0.5; } return a; }
void main() {
  vUv = uv;
  vCloud = 0.0;
  // The clouds are soft, so working them out per grid point is plenty.
  if (uStyle > 1.5) {
    vec2 q = (uv - 0.5) * vec2(uAspect, 1.0) * 1.7 + uView * 0.3;
    vCloud = pow(smoothstep(0.35, 0.95, fbm(q + fbm(q * 1.4 + uTime * 0.012) * 1.5)), 2.0);
  }
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

export const backFrag = /* glsl */ `
uniform vec3 uTint; uniform float uTime; uniform float uAspect; uniform float uStyle; uniform vec2 uView;
varying vec2 vUv; varying float vCloud;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
  vec3 c = mix(vec3(0.0052, 0.0065, 0.013), vec3(0.0015, 0.002, 0.005), smoothstep(0.0, 0.9, length(p)));
  c += uTint * 0.010 * exp(-dot(p, p) * 3.2);
  if (uStyle > 0.5) {
    vec2 q = p * 95.0 + uView * 19.0;
    vec2 cell = floor(q); float h = hash(cell);
    float star = step(0.972, h) * smoothstep(0.16, 0.0, length(fract(q) - 0.5 - (vec2(hash(cell + 3.0), hash(cell + 9.0)) - 0.5) * 0.4));
    c += star * (0.1 + 0.1 * sin(uTime * (0.6 + h * 2.0) + h * 90.0)) * vec3(0.75, 0.85, 1.0);
  }
  c += vCloud * (uTint * 0.022 + vec3(0.004, 0.006, 0.02));
  c += (hash(gl_FragCoord.xy) - 0.5) / 700.0;
  gl_FragColor = vec4(c, 1.0);
}`;
