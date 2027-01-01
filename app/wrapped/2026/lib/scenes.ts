// Fragment shaders for the pictures behind the text. Each draws a small image, two by four
// pixels to a character cell, that shaders.ts turns into characters: colour picks the
// palette entry and alpha, the brightness, picks the glyph.

import { rgb, SONG_COLORS } from "./glyphs";

const UNIFORMS = `
uniform float time;
uniform vec2 resolution;
uniform vec2 look;
`;

const ROTATE = `
mat2 rotate(float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c, -s, s, c);
}`;

/** The presenter: a raymarched cat in headphones. */
const cat = `${UNIFORMS}${ROTATE}
uniform vec2 center;
uniform float zoom;
uniform float talking;
uniform float blink;
uniform float hearts;
uniform float dizzy;

const float FUR = 1., NOSE = 2., WHISKER = 3., HEADPHONES = 4., MOUTH = 5., LIGHT = 6.;

float smoothMin(float a, float b, float k) {
  float h = clamp(.5 + .5 * (b - a) / k, 0., 1.);
  return mix(b, a, h) - k * h * (1. - h);
}
float ellipsoid(vec3 p, vec3 radius) {
  float k0 = length(p / radius), k1 = length(p / (radius * radius));
  return k0 * (k0 - 1.) / k1;
}
float cone(vec3 p, vec3 a, vec3 b, float from, float to) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
  return length(pa - ba * h) - mix(from, to, h);
}
vec2 nearest(vec2 a, vec2 b) { return a.x < b.x ? a : b; }

// Distance and material.
vec2 map(vec3 p) {
  vec3 q = vec3(abs(p.x), p.yz);
  float twitch = step(.97, fract(time * .13 + .2)) * sin(time * 40.) * .06;

  float head = ellipsoid(p, vec3(1.06, .86, .84));
  head = smoothMin(head, ellipsoid(q - vec3(.48, -.24, .38), vec3(.48, .38, .44)), .22);
  float ear = .8 * cone(q * vec3(1., 1., 1.25), vec3(.58, .55, 0.), vec3(.90 + twitch, 1.34, -.06), .40, .035);
  ear = max(ear, -.8 * cone(q, vec3(.60, .62, .30), vec3(.87 + twitch, 1.20, .22), .20, .01));
  float fur = smoothMin(head, ear, .10);
  fur = smoothMin(fur, ellipsoid(q - vec3(.17, -.36, .80), vec3(.25, .18, .18)), .07);
  vec2 result = vec2(fur, FUR);

  float open = talking * .16;
  float mouth = ellipsoid(p - vec3(0., -.56 - open * .4, .80), vec3(.15, .02 + open, .22));
  result = nearest(result, vec2(ellipsoid(p - vec3(0., -.52 - open, .66), vec3(.20, .10, .16)), FUR));
  if (-mouth > result.x) result = vec2(-mouth, MOUTH);
  result = nearest(result, vec2(ellipsoid(p - vec3(0., -.235, .97), vec3(.095, .062, .06)), NOSE));

  for (int i = -1; i <= 1; i++) {
    float f = float(i);
    vec3 tip = vec3(1.28, -.30 - f * .19 + sin(time * 2. + f) * .02, .72);
    result = nearest(result, vec2(cone(q, vec3(.34, -.34 + f * .05, .88), tip, .014, .014), WHISKER));
  }

  float band = max(length(vec2(length(p.xy - vec2(0., .02)) - 1.20, p.z + .05)) - .075, -p.y);
  result = nearest(result, vec2(band, HEADPHONES));
  vec3 cup = q - vec3(1.14, -.06, -.05);
  cup.xy *= rotate(-.08);
  result = nearest(result, vec2(.9 * (max(length(cup.yz) - .42, abs(cup.x) - .17) - .05), HEADPHONES));
  result = nearest(result, vec2(length(vec2(length(cup.yz) - .28, cup.x - .20)) - .045, LIGHT));
  return result;
}

float stripes(vec3 p, float side) {
  float cheeks = smoothstep(.25, .6, sin(p.y * 13. + side * 3.5)) * smoothstep(.48, .75, side) * step(-.45, p.y);
  float brow = smoothstep(.3, .6, cos(p.x * 19.)) * smoothstep(.36, .5, p.y) * step(side, .36) * step(p.y, .86) * step(0., p.z);
  return max(cheeks, brow);
}

vec4 eye(vec3 p, float side) {
  vec2 place = vec2(side, p.y) - vec2(.42, .06);
  place *= rotate(-.16);
  float radius = length(place / vec2(.245, .215 * mix(1., .08, blink)));
  if (radius >= 1.24 || p.z <= 0.) return vec4(-1.);
  if (radius >= 1.) return vec4(0.);
  vec2 pupil = vec2(p.x < 0. ? -1. : 1., 1.) * place - look * vec2(.07, .05);
  if (hearts > .5) {
    bool lobes = length(vec2(abs(pupil.x) - .055, pupil.y - .03)) < .075;
    bool tip = abs(pupil.x) + abs(pupil.y + .02) < .125 && pupil.y < .03;
    return lobes || tip ? vec4(1., .35, .37, 1.) : vec4(0.);
  }
  if (dizzy > .5) {
    return abs(length(pupil) - .11) < .035 ? vec4(0.) : vec4(.36, .96, 1., .82);
  }
  if (length(pupil - vec2(-.07, .09)) < .04) return vec4(1.);
  return length(pupil / vec2(.055 + .03 * talking, .19)) < 1. ? vec4(0.) : vec4(.3, 1., .56, .82);
}

void main() {
  vec2 screen = ((gl_FragCoord.xy * 2. - resolution) / resolution.y - center) * zoom;
  vec3 origin = vec3(0., .08, 5.2), ray = normalize(vec3(screen * .52, -1.9));
  vec3 light = normalize(vec3(-.55, .75, .75));
  mat2 nod = rotate(look.y * .25 - sin(time * .9) * .03);
  mat2 turn = rotate(look.x * .42 + sin(time * .7) * .07);
  origin.yz *= nod; ray.yz *= nod; light.yz *= nod;
  origin.xz *= turn; ray.xz *= turn; light.xz *= turn;

  float depth = 3.2, closest = 9.;
  vec2 hit = vec2(1.);
  for (int i = 0; i < 64 && depth < 8.; i++) {
    hit = map(origin + ray * depth);
    closest = min(closest, hit.x);
    if (hit.x < .004) break;
    depth += hit.x * .9;
  }
  if (hit.x >= .004) {
    color = vec4(.3, .5, 1., exp(-closest * 9.) * .10);
    return;
  }

  vec3 p = origin + ray * depth;
  vec2 e = vec2(.004, 0.);
  vec3 normal = normalize(vec3(
    map(p + e.xyy).x - map(p - e.xyy).x,
    map(p + e.yxy).x - map(p - e.yxy).x,
    map(p + e.yyx).x - map(p - e.yyx).x));
  float glow = .13 + .62 * max(dot(normal, light), 0.)
    + .22 * pow(1. - max(dot(normal, -ray), 0.), 2.)
    + .25 * pow(max(dot(reflect(ray, normal), light), 0.), 18.);
  float side = abs(p.x);
  vec3 tint;
  if (hit.y == FUR) {
    tint = vec3(1., .48, .16);
    if (stripes(p, side) > .4) glow *= .45;
    bool muzzle = length((vec2(side, p.y) - vec2(.17, -.38)) * vec2(1., 1.25)) < .30 && p.z > .4;
    bool chin = p.y < -.5 && p.z > .2 && side < .4;
    if (muzzle || chin) { tint = vec3(1., 1., .96); glow = glow * .95 + .12; }
    if (p.y > .70 && side > .45 && p.z > 0. && abs(side - .80) < .247 * (1.4 - p.y)) tint = vec3(1., .42, .94);
    vec4 iris = eye(p, side);
    if (iris.a >= 0.) { tint = iris.rgb; glow = iris.a; }
  } else if (hit.y == NOSE) {
    tint = vec3(1., .42, .94); glow += .25;
  } else if (hit.y == WHISKER) {
    tint = vec3(1.); glow = .75;
  } else if (hit.y == HEADPHONES) {
    tint = vec3(.37, .49, 1.); glow = glow * .95 + .06;
  } else if (hit.y == MOUTH) {
    tint = vec3(1., .35, .37); glow = .35;
  } else {
    tint = vec3(.36, .96, 1.); glow = .6;
  }
  color = vec4(tint, clamp(glow, 0., 1.));
}`;

/** The year as a landscape: days run away from the viewer, each day's hours run across. */
const terrain = `${UNIFORMS}${ROTATE}
uniform sampler2D year;
uniform float day;
uniform float rise;

const float WIDTH = 14.;
const vec3 LOW = vec3(.1, .17, .82);

float height(vec2 p) {
  vec2 u = vec2(p.x / WIDTH + .5, p.y / 365.);
  if (u != clamp(u, 0., 1.)) return 0.;
  float plays = texture(year, u).r * .5
    + texture(year, u - vec2(0., 1. / 365.)).r * .25
    + texture(year, u + vec2(0., 1. / 365.)).r * .25;
  return pow(plays, .8) * 1.55 * rise;
}

float gridLine(float value) { return smoothstep(.9, 1., abs(fract(value) * 2. - 1.)); }

vec4 ground(vec3 p, float depth) {
  float h = height(p.xz);
  float slope = height(p.xz + vec2(.3, 0.)) - height(p.xz - vec2(.3, 0.));
  float line = max(gridLine(p.z), gridLine((p.x / WIDTH + .5) * 24.) * .5);
  if (abs(p.x) > WIDTH / 2.) return vec4(LOW, .10 * line * exp(-depth * .06));
  vec3 tint = h < .2 ? LOW : h < .48 ? vec3(.7, .17, .75) : h < .82 ? vec3(1., .42, .94) : vec3(1., .9, .36);
  return vec4(tint, clamp((.16 + .55 * h + .35 * line - slope * .5) * exp(-depth * .045), 0., 1.));
}

// A setting sun with ears.
vec4 sky(vec2 screen) {
  vec2 p = screen - vec2(look.x * -.15, .47);
  vec2 q = vec2(abs(p.x), p.y);
  float ears = max(max(dot(q - vec2(.33, .20), vec2(.97, .10)), dot(q - vec2(.12, .33), vec2(-.72, .69))), .15 - q.y);
  float edge = min(length(p) - .35, ears);
  if (edge < 0.) {
    bool gap = fract((p.y - time * .03) * 9.) < clamp(.15 - p.y * 1.4, 0., .85);
    bool eyes = length(vec2(q.x - .15, (q.y - .06) * .8)) < .065;
    bool nose = length(p + vec2(0., .06)) < .035;
    if (gap || eyes || nose) return vec4(0.);
    return vec4(p.y > .1 ? vec3(1., .9, .36) : vec3(1., .54, .17), .95);
  }
  float halo = exp(-edge * 7.) * .16;
  if (random(floor(gl_FragCoord.xy / vec2(2., 4.))) > .988) return vec4(1., 1., 1., .25 + .3 * sin(time * 3. + gl_FragCoord.x));
  return vec4(1., .54, .17, halo);
}

void main() {
  vec2 screen = (gl_FragCoord.xy * 2. - resolution) / min(resolution.x, resolution.y);
  vec3 origin = vec3(look.x * 1.1, 3.3 + look.y * .4, day - 6.);
  vec3 ray = normalize(vec3(screen.x, screen.y - .42, 1.3));
  ray.xy *= rotate(-look.x * .12);
  float depth = .4;
  for (int i = 0; i < 110 && depth < 46.; i++) {
    vec3 p = origin + ray * depth;
    if (p.y > 3.8) break;
    float above = p.y - height(p.xz);
    if (above < .01) { color = ground(p, depth); return; }
    depth += max(.03, above * .38);
  }
  color = sky(screen);
}`;

/** One ring per play of the looping night, coloured by song. */
const tunnel = `${UNIFORMS}
uniform sampler2D rings;
uniform float position;

vec3 songColor(int song) {
  ${SONG_COLORS.map((color, song) => `if (song == ${song}) return vec3(${rgb(color).join()});`).join("\n  ")}
  return vec3(.3, .32, .38);
}

void main() {
  vec2 p = (gl_FragCoord.xy * 2. - resolution) / min(resolution.x, resolution.y);
  p -= vec2(sin(time * .5) * .18, cos(time * .37) * .12) + look * .25;
  float radius = max(length(p), .001);
  float angle = atan(p.y, p.x) + .35 * sin(time * .2) + .18 / radius;
  float square = max(abs(cos(angle)), abs(sin(angle)));
  float wall = max(mix(radius, radius * square * 1.15, .55), .001);
  if (wall < .16) {
    bool eyes = length(vec2(abs(p.x) - .055, (p.y - .01) * 1.3)) < .034;
    color = eyes && fract(time * .21) > .03 ? vec4(.3, 1., .56, 1.) : vec4(0.);
    return;
  }
  float depth = 1.15 / wall;
  float along = position + depth * .9;
  float ring = floor(along);
  float panel = angle / 6.2831 * 8. + .5 * mod(ring, 2.);
  int song = int(texelFetch(rings, ivec2(int(mod(ring, float(textureSize(rings, 0).x))), 0), 0).r * 255. + .5);
  float glow = step(.06, fract(panel)) * step(.10, fract(along))
    * (.25 + .75 * pow(1. - fract(along), 1.5)) * exp(-depth * .13) * smoothstep(.10, .3, wall);
  if (random(vec2(ring, floor(panel))) > .7) glow *= .45;
  color = vec4(songColor(song), clamp(glow, 0., 1.));
}`;

export const scenes = { cat, terrain, tunnel };
