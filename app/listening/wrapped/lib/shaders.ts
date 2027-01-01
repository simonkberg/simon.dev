export const VERTEX = `#version 300 es
in vec2 position;
out vec2 uv;
void main() {
  uv = position * .5 + .5;
  gl_Position = vec4(position, 0., 1.);
}`;

export const PRELUDE = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 color;
float random(float n) { return fract(sin(n) * 43758.5453); }
float random(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;

export const TEXT = `
uniform sampler2D cells;
uniform sampler2D atlas;
uniform sampler2D scene;
uniform vec3 palette[16];
uniform int ramp[16];
uniform vec2 grid;
uniform vec2 parallax;
uniform float sceneBrightness;

float glyph(int index, vec2 place) {
  vec2 cell = vec2(float(index & 15), float(index >> 4));
  return texture(atlas, (cell + clamp(place, .002, .998)) / 16.).a;
}

vec3 nearestColor(vec3 tint) {
  vec3 best = palette[7];
  float distance = 9.;
  for (int i = 1; i < 16; i++) {
    if (i == 8) continue;
    vec3 offset = tint - palette[i];
    if (dot(offset, offset) < distance) { distance = dot(offset, offset); best = palette[i]; }
  }
  return best;
}

vec3 sceneAt(vec2 position) {
  vec2 cell = floor(position * grid), place = fract(position * grid);
  place.y = 1. - place.y;
  vec3 tint = vec3(0.);
  float top = 0., bottom = 0., left = 0., right = 0.;
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 2; x++) {
      vec4 texel = texelFetch(scene, ivec2(cell) * ivec2(2, 4) + ivec2(x, y), 0);
      tint += texel.rgb;
      if (y < 2) bottom += texel.a / 4.; else top += texel.a / 4.;
      if (x < 1) left += texel.a / 4.; else right += texel.a / 4.;
    }
  }
  float brightness = (top + bottom) / 2.;
  if (brightness < .02) return vec3(0.);
  tint = nearestColor(tint / max(max(tint.r, max(tint.g, tint.b)), .001));
  // A hard edge through the cell gets a half block, which keeps outlines crisp.
  float ink;
  if (top - bottom > .42) ink = step(place.y, .5);
  else if (bottom - top > .42) ink = step(.5, place.y);
  else if (left - right > .5) ink = step(place.x, .5);
  else if (right - left > .5) ink = step(.5, place.x);
  else ink = glyph(ramp[int(clamp(brightness * 15.5, 0., 15.))], place);
  return tint * (ink * (.35 + .75 * brightness) + .10 * brightness);
}

ivec3 cellAt(vec2 position) {
  if (position != clamp(position, 0., .9999)) return ivec3(0);
  return ivec3(texelFetch(cells, ivec2(position * grid), 0).rgb * 255. + .5);
}

void main() {
  // The text floats in front: it moves the other way from the scene, and drops a shadow on it.
  vec2 front = uv + parallax;
  ivec3 cell = cellAt(front);
  vec3 result = vec3(0.);
  if (sceneBrightness > 0. && cell.b < 16) result = sceneAt(uv - parallax * .6) * sceneBrightness;
  vec2 shadow = front + vec2(-.45, .45) / grid;
  ivec3 caster = cellAt(shadow);
  vec2 place = fract(shadow * grid);
  result *= caster.b >= 16 ? .25 : 1. - .75 * glyph(caster.r, vec2(place.x, 1. - place.y));

  place = fract(front * grid);
  if (cell.b >= 16) result = palette[cell.b & 15] * (cell.b == 16 ? 1. : .85);
  result = mix(result, palette[cell.g & 15] * 1.05, glyph(cell.r, vec2(place.x, 1. - place.y)));
  color = vec4(result, 1.);
}`;

export const PERSIST = `
uniform sampler2D current;
uniform sampler2D previous;
uniform float keep;
void main() {
  color = vec4(max(texture(current, uv).rgb, texture(previous, uv).rgb * keep - .004), 1.);
}`;

export const BLUR = `
uniform sampler2D source;
uniform vec2 direction;
void main() {
  vec3 sum = vec3(0.);
  float weights = 0.;
  for (int i = -6; i <= 6; i++) {
    float weight = exp(-float(i * i) / 14.);
    sum += pow(texture(source, uv + direction * float(i)).rgb, vec3(1.35)) * weight;
    weights += weight;
  }
  color = vec4(sum / weights, 1.);
}`;

/* The light around the screen. One small level of the blur would show its squares, so this blends the ones around it. */
export const GLOW = `
uniform sampler2D source;
void main() {
  vec3 sum = vec3(0.);
  float weights = 0.;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 offset = vec2(x, y);
      float weight = exp(-dot(offset, offset) / 3.);
      sum += textureLod(source, uv + offset * vec2(.06, .09), 5.).rgb * weight;
      weights += weight;
    }
  }
  color = vec4(sum / weights, 1.);
}`;

export const MONITOR = `
uniform sampler2D source;
uniform sampler2D bloom;
uniform sampler2D light;
uniform vec2 center;
uniform vec2 size;
uniform float reach;
uniform vec2 tilt;
uniform float lines;
uniform float time;
uniform float glitch;
uniform float power;

/* Turned after the pointer, the near side past the place the page keeps for it. */
vec2 turn(vec2 p) {
  return p / (1. + .10 * dot(p, tilt)) + tilt * .012;
}

vec2 bulge(vec2 p) {
  return p * (1. + vec2(.030, .040) * (p.yx * p.yx)) * .5 + .5;
}

float box(vec2 p, vec2 size, float radius) {
  vec2 edge = abs(p) - size * .5 + radius;
  return length(max(edge, 0.)) + min(max(edge.x, edge.y), 0.) - radius;
}

vec3 fringed(vec2 p, float spread) {
  vec2 offset = (p - .5) * spread + vec2(spread * .12, 0.);
  return vec3(texture(source, p + offset).r, texture(source, p).g, texture(source, p - offset).b);
}

vec3 picture(vec2 glass) {
  vec2 open = max(vec2(smoothstep(0., .35, power), smoothstep(.25, 1., power)), .004);
  vec2 p = (glass - .5) / open;
  float border = box(p, vec2(1.), .012);
  float inside = 1. - smoothstep(0., 2. / size.y, border);
  p += .5;

  float band = floor(p.y * 28. + floor(time * 17.) * 3.);
  float tear = step(1. - glitch * .55, random(vec2(band, floor(time * 17.))));
  p.x += (random(vec2(band, floor(time * 23.))) - .5) * .16 * glitch * tear;
  p.x += .0005 * sin(p.y * 900. + time * 60.) + glitch * .004 * sin(p.y * 40. + time * 90.);
  if (random(floor(time * 11.)) < glitch * .35) p.y = fract(p.y + .06 * glitch);

  vec3 result = fringed(p, .0045 + glitch * .03 * (.3 + tear) + length(tilt) * .002);
  // Glitches make p jump, and the GPU would answer with one of the small levels there.
  result += textureLod(bloom, p, 0.).rgb * .62;
  float scanline = .72 + .42 * (.5 + .5 * cos(p.y * lines * 6.2831));
  result *= mix(1., scanline, smoothstep(.9, 1.8, size.y / lines));
  float stripe = mod(gl_FragCoord.x, 3.);
  result *= mix(vec3(1.), vec3(
    stripe < 1. ? 1.12 : .92,
    stripe >= 1. && stripe < 2. ? 1.12 : .92,
    stripe >= 2. ? 1.12 : .92), .7);
  result += (random(gl_FragCoord.xy + fract(time) * 91.) - .5) * .035 * (1. + glitch * 3.);
  result += .02 * (1. - smoothstep(0., .12, abs(fract(p.y + time * .11) - .5))) * vec3(.6, .8, 1.);
  vec2 corner = (p - .5) * 2.;
  result *= 1. - .21 * dot(corner * corner, corner * corner);
  result += (1. - power) * vec3(1.1, 1.2, 1.2) * step(.01, power);
  float glare = (1. - smoothstep(0., .6, length((glass - vec2(.22, .93) - tilt * .1) * vec2(1., 2.6)))) * .05;
  return result * inside + glare + .012;
}

void main() {
  float unit = min(size.x, size.y), pixel = 1. / unit;
  vec2 shape = size / unit;
  vec2 place = (gl_FragCoord.xy - center) / size * 2.;
  vec2 glass = bulge(turn(place) * 1.04);
  float edge = box((glass - .5) * shape, shape, .045);
  float away = max(edge, 0.);

  // Around the glass: its shadow, and the light that the picture throws on the page.
  float fade = 1. - smoothstep(reach * .3, reach, away * unit);
  vec2 lower = bulge(turn(place + vec2(0., .07)) * 1.04);
  float shadow = .45 * (1. - smoothstep(-.1, .12, box((lower - .5) * shape, shape, .045)));
  vec3 glow = texture(light, clamp(glass, .08, .92)).rgb * power * (exp(-away * 5.) + .4 * exp(-away * 30.));
  float brightest = max(glow.r, max(glow.g, glow.b));
  float lit = clamp(brightest * 1.3, 0., .9);
  // The grain hides the steps in so soft a gradient.
  float grain = (random(gl_FragCoord.xy) - .5) / 128.;
  float cover = clamp((lit + shadow * (1. - lit) + grain) * fade, 0., 1.);
  color = vec4(clamp((glow / max(brightest, .001) * lit + grain) * fade, 0., cover), cover);
  if (edge > pixel) return;

  // The picture stops short of the glass, or the round corners would cut letters off.
  vec3 result = picture((glass - .5) * 1.025 + .5);
  // The glass is thick: its edge is dark, and catches some of the picture and of the light above.
  float rim = smoothstep(-.014, 0., edge);
  vec3 caught = textureLod(bloom, clamp(glass, .02, .98), 0.).rgb * power;
  result = mix(result, vec3(.022, .024, .032) + caught * .3 + .1 * smoothstep(.6, 1., glass.y), rim);
  float solid = 1. - smoothstep(-pixel, pixel, edge);
  color = mix(color, vec4(pow(clamp(result, 0., 1.), vec3(.92)), 1.), solid);
}`;
