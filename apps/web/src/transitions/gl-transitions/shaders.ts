// Transitions from https://github.com/gl-transitions/gl-transitions (MIT, see
// LICENSE in this folder), at commit 938f483816ad85bfb93d5ea20201e9be211f3d07.
// The only change: the adjustable values became constants with their defaults.

export const GL_TRANSITIONS = {
	"cross-zoom": `
// License: MIT
// Author: rectalogic
// Description: A crossfade through a strong zoom blur
// Tags: zoom, blur, blend
// Preview: 0.5
// ported by gre from https://gist.github.com/rectalogic/b86b90161503a0023231

// Converted from https://github.com/rectalogic/rendermix-basic-effects/blob/master/assets/com/rendermix/CrossZoom/CrossZoom.frag
// Which is based on https://github.com/evanw/glfx.js/blob/master/src/filters/blur/zoomblur.js
// With additional easing functions from https://github.com/rectalogic/rendermix-basic-effects/blob/master/assets/com/rendermix/Easing/Easing.glsllib

// @range(0, 1) Blur strength
const float strength = 0.4;

const float PI = 3.141592653589793;

float Linear_ease(in float begin, in float change, in float duration, in float time) {
    return change * time / duration + begin;
}

float Exponential_easeInOut(in float begin, in float change, in float duration, in float time) {
    if (time == 0.0)
        return begin;
    else if (time == duration)
        return begin + change;
    time = time / (duration / 2.0);
    if (time < 1.0)
        return change / 2.0 * pow(2.0, 10.0 * (time - 1.0)) + begin;
    return change / 2.0 * (-pow(2.0, -10.0 * (time - 1.0)) + 2.0) + begin;
}

float Sinusoidal_easeInOut(in float begin, in float change, in float duration, in float time) {
    return -change / 2.0 * (cos(PI * time / duration) - 1.0) + begin;
}

float rand (vec2 co) {
  return fract(sin(dot(co.xy ,vec2(12.9898,78.233))) * 43758.5453);
}

vec4 crossFade(in vec2 uv, in float dissolve) {
    return mix(getFromColor(uv), getToColor(uv), dissolve);
}

vec4 transition(vec2 uv) {
    vec2 texCoord = uv.xy / vec2(1.0).xy;

    vec2 center = vec2(Linear_ease(0.25, 0.5, 1.0, progress), 0.5);
    float dissolve = Exponential_easeInOut(0.0, 1.0, 1.0, progress);

    // Mirrored sinusoidal loop. 0->strength then strength->0
    float strength = Sinusoidal_easeInOut(0.0, strength, 0.5, progress);

    vec4 color = vec4(0.0);
    float total = 0.0;
    vec2 toCenter = center - texCoord;

    /* randomize the lookup values to hide the fixed number of samples */
    float offset = rand(uv);

    for (float t = 0.0; t <= 40.0; t++) {
        float percent = (t + offset) / 40.0;
        float weight = 4.0 * (percent - percent * percent);
        color += crossFade(texCoord + toCenter * percent * strength, dissolve) * weight;
        total += weight;
    }
    return color / total;
}
`,
	"whip-pan": `
// Author: gre
// License: MIT
// Description: A fast camera pan that streaks both images with motion blur, the incoming one arriving from the opposite side
// Tags: slide, motion-blur, directional

// @param Direction in which the images move
const vec2 direction = vec2(-1.0, 0.0);
// @range(0, 1) Length of the motion blur at full speed
const float blur = 0.4;

const int SAMPLES = 24;

// The panned strip: the outgoing image, then the incoming one behind it
vec4 strip(vec2 q, vec2 d) {
  vec2 qt = q + d;
  // which side of the seam between the two images (works for diagonals too)
  if (dot(q - 0.5, -d) < 0.5 * dot(d, d)) {
    return getFromColor(clamp(q, 0.0, 1.0));
  }
  return getToColor(clamp(qt, 0.0, 1.0));
}

float rand(vec2 co) {
  return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
}

vec4 transition(vec2 uv) {
  vec2 d = sign(direction);
  float p = progress;
  float h = 1.0 - abs(2.0 * p - 1.0); // 0 at both ends, 1 in the middle
  // mostly cubic, with a bit of linear so that it starts moving at once
  float e = 0.5 * h * (0.1 + 0.9 * h * h);
  float pos = p < 0.5 ? e : 1.0 - e;
  float len = blur * h * (0.1 + 2.7 * h * h) / 2.8; // follows the speed

  vec2 q = uv - d * pos;
  // average along the motion, jittered to hide the sample steps
  float jitter = rand(uv);
  vec3 color = vec3(0.0);
  float alpha = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float t = (float(i) + jitter) / float(SAMPLES) - 0.5;
    vec4 c = strip(q + d * t * len, d);
    color += c.rgb * c.a;
    alpha += c.a;
  }
  return vec4(color / max(alpha, 1e-5), alpha / float(SAMPLES));
}
`,
	"camera-shake": `
// Author: gre
// License: MIT
// Description: The camera jolts violently in random directions, with motion blur and color fringes along each jolt; the cut happens at the peak of the shake, which then settles on the incoming image
// Tags: shake, camera, motion-blur, chromatic, impact
// Preview: 0.5

// @range(0, 1) How far the camera jolts (and rolls) at the peak of the shake
const float strength = 0.5;
// @range(4, 32) Number of jolts over the transition
const float jolts = 12.0;
// @range(0, 1) Length of the motion blur along each jolt
const float blur = 0.5;
// @range(0, 1) How far the color channels split apart along each jolt
const float split = 0.5;

const int TAPS = 10;

float hash12(vec2 v) {
  vec3 v3 = fract(vec3(v.xyx) * 0.1031);
  v3 += dot(v3, v3.yzx + 33.33);
  return fract((v3.x + v3.y) * v3.z);
}

vec2 mirror(vec2 v) {
  return 1.0 - abs(1.0 - mod(v, 2.0));
}

// the camera position at jolt key k: offset (x, y) and roll, each in -1..1
vec3 jolt(float k) {
  float a = 2.4 * k + 1.2 * hash12(vec2(k, 11.0));
  float m = 0.55 + 0.45 * hash12(vec2(k, 23.0));
  return vec3(m * cos(a), m * sin(a), 2.0 * hash12(vec2(k, 37.0)) - 1.0);
}

float envelope(float t) {
  float h = clamp(1.6 * (1.0 - abs(2.0 * t - 1.0)), 0.0, 1.0);
  return h * h * (3.0 - 2.0 * h);
}

// the image seen by the camera at time t (in progress units), premultiplied
vec4 shot(vec2 uv, float t, bool incoming) {
  float env = envelope(t);
  // a key every 1/jolts, one of them exactly at the cut
  float s = (t - 0.5) * jolts;
  float k = floor(s);
  float g = 1.0 - (s - k);
  float e = 1.0 - g * g * g;
  vec3 j = mix(jolt(k), jolt(k + 1.0), e) * env;
  float omax = 0.14 * strength * env;
  float rmax = 0.07 * strength * env;
  vec2 off = j.xy * omax;
  float roll = j.z * rmax;
  // zoom in just enough that the frame edges never show, for any offset and roll up to these
  float zoom = (cos(rmax) + sin(rmax) * max(ratio, 1.0 / ratio)) / (1.0 - 2.0 * omax);
  vec2 q = (uv - 0.5) * vec2(ratio, 1.0);
  q = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * q / zoom;
  vec2 p = mirror(q / vec2(ratio, 1.0) + 0.5 + off);
  vec4 c = incoming ? getToColor(p) : getFromColor(p);
  return vec4(c.rgb * c.a, c.a);
}

vec4 transition(vec2 uv) {
  float open = envelope(progress);
  float shutter = 0.8 * blur / jolts * open;
  float lag = 0.2 * split / jolts * open;
  vec2 sumR = vec2(0.0);
  vec2 sumG = vec2(0.0);
  vec2 sumB = vec2(0.0);
  float wsum = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float u = (float(i) + 0.5) / float(TAPS) - 0.5;
    float t = progress + u * shutter;
    float w = 1.0 - 1.4 * abs(u);
    // the cut happens during the exposure: the channels of a tap show the same image
    bool incoming = t >= 0.5;
    vec4 r = shot(uv, t + lag, incoming);
    vec4 c = shot(uv, t, incoming);
    vec4 b = shot(uv, t - lag, incoming);
    sumR += w * r.ra;
    sumG += w * c.ga;
    sumB += w * b.ba;
    wsum += w;
  }
  float alpha = (sumR.y + sumG.y + sumB.y) / (3.0 * wsum);
  if (alpha <= 0.0) return vec4(0.0);
  vec3 color = vec3(
    sumR.x / max(sumR.y, 1e-5),
    sumG.x / max(sumG.y, 1e-5),
    sumB.x / max(sumB.y, 1e-5)
  );
  return vec4(color, alpha);
}
`,
	"swirl": `
// License: MIT
// Author: Sergey Kosarevsky
// Description: The image twists into a round swirl around the center that peaks mid-way, where the outgoing image dissolves into the incoming one, then untwists
// Tags: swirl, rotate, blend
// ( http://www.linderdaum.com )
// ported by gre from https://gist.github.com/corporateshark/cacfedb8cca0f5ce3f7c

// @range(-3, 3) Turns of the swirl at its center at the peak (negative turns clockwise)
const float strength = 1.0;
// @range(0.1, 2) Radius of the swirl, in frame heights
const float radius = 0.9;
// Center of the swirl
const vec2 center = vec2(0.5, 0.5);

const float PI = 3.141592653589793;
const float TAU = 6.283185307179586;
const float ZOOM = 0.12;
// spread of the motion blur, as a fraction of the swirl's speed
const float BLUR = 0.05;
const int TAPS = 12;

// fold the coordinates back into the frame, so the image stays filled without smearing its border
vec2 mirrored(vec2 v) {
  vec2 m = mod(v, 2.0);
  return mix(m, 2.0 - m, step(1.0, m));
}

vec4 transition(vec2 uv) {
  // the swirl eases in and out, and is exactly 0 at both ends
  float s = sin(PI * progress);
  float amount = s * s;
  // its speed, used for the motion blur, also 0 at both ends
  float speed = PI * sin(TAU * progress);
  float reveal = smoothstep(0.3, 0.7, progress);

  vec2 aspect = vec2(ratio, 1.0);
  vec2 d = (uv - center) * aspect;
  float x = clamp(length(d) / max(radius, 1e-3), 0.0, 1.0);
  float falloff = (1.0 - x) * (1.0 - x);
  float twist = strength * TAU * falloff;
  float angle = twist * amount;
  // capped so the blur taps never spread apart into visible streaks
  float spread = clamp(twist * speed * BLUR, -1.2, 1.2);
  d *= 1.0 - ZOOM * amount * falloff;

  vec4 col = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float k = float(i) / float(TAPS - 1) - 0.5;
    float w = 1.0 - abs(k);
    float a = angle + spread * k;
    float c = cos(a);
    float sn = sin(a);
    vec2 q = mirrored(center + vec2(c * d.x - sn * d.y, sn * d.x + c * d.y) / aspect);
    col += mix(getFromColor(q), getToColor(q), reveal) * w;
    total += w;
  }
  return col / total;
}
`,
	"glitch-displace": `
// Author: Matt DesLauriers
// License: MIT
// Description: Blocks of the image are displaced in a glitch that flashes into the incoming image
// Tags: glitch, displace

float random(vec2 co)
{
    float a = 12.9898;
    float b = 78.233;
    float c = 43758.5453;
    float dt= dot(co.xy ,vec2(a,b));
    float sn= mod(dt,3.14);
    return fract(sin(sn) * c);
}
float voronoi( in vec2 x ) {
    vec2 p = floor( x );
    vec2 f = fract( x );
    float res = 8.0;
    for( float j=-1.; j<=1.; j++ )
    for( float i=-1.; i<=1.; i++ ) {
        vec2  b = vec2( i, j );
        vec2  r = b - f + random( p + b );
        float d = dot( r, r );
        res = min( res, d );
    }
    return sqrt( res );
}

vec2 displace(vec4 tex, vec2 texCoord, float dotDepth, float textureDepth, float strength) {
    float b = voronoi(.003 * texCoord + 2.0);
    float g = voronoi(0.2 * texCoord);
    float r = voronoi(texCoord - 1.0);
    vec4 dt = tex * 1.0;
    vec4 dis = dt * dotDepth + 1.0 - tex * textureDepth;

    dis.x = dis.x - 1.0 + textureDepth*dotDepth;
    dis.y = dis.y - 1.0 + textureDepth*dotDepth;
    dis.x *= strength;
    dis.y *= strength;
    vec2 res_uv = texCoord ;
    res_uv.x = res_uv.x + dis.x - 0.0;
    res_uv.y = res_uv.y + dis.y;
    return res_uv;
}

float ease1(float t) {
  return t == 0.0 || t == 1.0
    ? t
    : t < 0.5
      ? +0.5 * pow(2.0, (20.0 * t) - 10.0)
      : -0.5 * pow(2.0, 10.0 - (t * 20.0)) + 1.0;
}
float ease2(float t) {
  return t == 1.0 ? t : 1.0 - pow(2.0, -10.0 * t);
}



vec4 transition(vec2 uv) {
  vec2 p = uv.xy / vec2(1.0).xy;
  vec4 color1 = getFromColor(p);
  vec4 color2 = getToColor(p);
  vec2 disp = displace(color1, p, 0.33, 0.7, 1.0-ease1(progress));
  vec2 disp2 = displace(color2, p, 0.33, 0.5, ease2(progress));
  vec4 dColor1 = getToColor(disp);
  vec4 dColor2 = getFromColor(disp2);
  float val = ease1(progress);
  vec3 gray = vec3(dot(min(dColor2, dColor1).rgb, vec3(0.299, 0.587, 0.114)));
  dColor2 = vec4(gray * 2.0, dColor2.a);
  color1 = mix(color1, dColor2, smoothstep(0.0, 0.5, progress));
  color2 = mix(color2, dColor1, smoothstep(1.0, 0.5, progress));
  return mix(color1, color2, val);
}
`,
	"vhs-tracking": `
// Author: gre
// License: MIT
// Description: Tape-tracking bands of white snow roll down the frame, tearing the lines around them, with smeared color, wobbling lines, a jittering strip at the bottom and a dropout flash, as the incoming image is recorded over the outgoing one under the densest band
// Tags: retro, glitch, noise, tape, scanlines

// @range(1, 4, 1) Number of noise bands rolling down (the first one carries the cut)
const int bands = 3;
// @range(0, 1) Amount of snow and tearing in the bands
const float noise = 0.6;
// @range(0, 1) How far the color smears to the right of the picture
const float bleed = 0.5;
// @range(0, 1) How much the lines wobble sideways
const float wobble = 0.5;

const float LINES = 220.0; // tape lines over the frame height
const float FRAMES = 40.0; // the noise changes this many times over the transition
const float BAND = 0.11;
const float STRIP = 0.06;
const int TAPS = 6;

float hash12(vec2 v) {
  vec3 v3 = fract(vec3(v.xyx) * 0.1031);
  v3 += dot(v3, v3.yzx + 33.33);
  return fract((v3.x + v3.y) * v3.z);
}

vec2 mirror(vec2 v) {
  return 1.0 - abs(1.0 - mod(v, 2.0));
}

// the tape image on the outgoing (or, once re-recorded, incoming) side, premultiplied
vec4 tape(vec2 p, bool fresh) {
  p = mirror(p);
  vec4 c = fresh ? getToColor(p) : getFromColor(p);
  return vec4(c.rgb * c.a, c.a);
}

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

// how dense a band centered at y = c of half height w is on line y, with ragged edges
float bandDensity(float y, float c, float w, float jitter) {
  float d = abs(y - c) / w + 0.35 * jitter;
  return 1.0 - smoothstep(0.0, 1.0, d);
}

vec4 transition(vec2 uv) {
  // the effects build up quickly and settle at the end: exactly 0 at both ends
  float h = clamp(2.5 * (1.0 - abs(2.0 * progress - 1.0)), 0.0, 1.0);
  float env = h * h * (3.0 - 2.0 * h);
  float f = clamp(1.0 - abs(progress - 0.5) / 0.04, 0.0, 1.0);
  float flash = f * f * (3.0 - 2.0 * f);

  float frame = floor(progress * FRAMES);
  float line = floor(uv.y * LINES);
  float jitter = hash12(vec2(line, frame + 7.0)) - 0.5;

  // the main band rolls from above the frame to below it; the incoming image is above it
  float c0 = mix(1.0 + 1.2 * BAND, -1.2 * BAND, progress);
  bool fresh = uv.y > c0 + 0.8 * BAND * jitter;
  float dens = bandDensity(uv.y, c0, BAND, jitter);
  float tear = 1.0 - smoothstep(0.0, 1.0, abs(uv.y - c0) / (2.5 * BAND));
  for (int i = 1; i < 4; i++) {
    if (i < bands) {
      float k = float(i);
      float w = BAND * (0.35 + 0.2 * hash12(vec2(k, 3.0)));
      float speed = 1.3 + 0.9 * k;
      float cy = -w + (1.0 + 2.0 * w) * fract(hash12(vec2(k, 5.0)) - speed * progress);
      dens = max(dens, 0.6 * bandDensity(uv.y, cy, w, jitter));
      tear = max(tear, 0.5 * (1.0 - smoothstep(0.0, 1.0, abs(uv.y - cy) / (2.5 * w))));
    }
  }
  dens *= env;
  tear *= env;

  float rowTear = hash12(vec2(floor(uv.y * LINES * 0.5), frame + 31.0)) - 0.5;
  float dx = wobble * env * (0.006 * sin(uv.y * 7.0 + progress * 23.0) + 0.004 * jitter);
  dx += (0.3 + 0.7 * noise) * tear * 0.18 * rowTear;
  float strip = env * (1.0 - smoothstep(0.0, STRIP, uv.y));
  dx += strip * (0.03 + 0.06 * (1.0 - uv.y / STRIP)) * (0.6 + 0.8 * hash12(vec2(frame, 41.0)));
  vec2 q = vec2(uv.x + dx, uv.y);

  vec4 c = tape(q, fresh);
  if (c.a <= 0.0) return vec4(0.0);
  float len = bleed * (0.02 + 0.05 * dens) * env;
  vec4 avg = c;
  if (len > 0.0) {
    avg = vec4(0.0);
    for (int i = 0; i < TAPS; i++) {
      float u = (float(i) + 0.5) / float(TAPS);
      avg += tape(q - vec2(len * (0.4 + u), 0.0), fresh);
    }
    avg /= float(TAPS);
  }
  vec3 chroma = (avg.rgb - luma(avg.rgb)) / max(avg.a, 1e-5);
  vec3 rgb = luma(c.rgb) + chroma * c.a; // premultiplied by c.a
  rgb = mix(rgb, vec3(luma(rgb)), 0.6 * dens);

  // snow: short white streaks on the tape lines, starting at a random offset on each line so they never line up
  vec2 cell = vec2(floor(uv.x * LINES * 0.3 * ratio + 40.0 * jitter), line);
  float n = hash12(cell + frame * vec2(37.0, 17.0));
  float amount = clamp(noise * max(1.3 * dens, 0.8 * strip) + 0.35 * flash, 0.0, 1.0);
  float snow = amount > 0.0 ? smoothstep(1.0 - amount, 1.0 - 0.6 * amount, n) : 0.0;
  snow *= 0.55 + 0.45 * hash12(cell.yx + frame);
  float g = hash12(vec2(floor(uv.x * LINES * ratio), line) + frame * vec2(13.0, 29.0));
  snow = max(snow, amount > 0.0 ? 0.7 * smoothstep(1.0 - 0.4 * amount, 1.0, g) : 0.0);
  float dark = g < 0.1 * amount ? min(10.0 * amount, 1.0) : 0.0;
  float group = floor(uv.y * LINES / 3.0);
  float drop = step(1.0 - 0.15 * flash, hash12(vec2(group, floor(uv.x * 6.0 + 5.0 * hash12(vec2(group, frame))) + frame * 7.0)));
  rgb *= 1.0 - 0.5 * dark;
  snow *= min(10.0 * amount, 1.0);
  rgb += (clamp(snow + drop + 0.12 * flash, 0.0, 1.0)) * (c.a - rgb);

  return vec4(clamp(rgb / c.a, 0.0, 1.0), c.a);
}
`,
	"tv-turn-off": `
// Author: gre
// License: MIT
// Description: The outgoing image collapses into a glowing line and a dot, like an old TV turned off, then the incoming image powers on from the dot
// Tags: retro, vertical, flash
// Preview: 0.1

// @color Color of the switched-off screen
const vec4 color = vec4(0.0, 0.0, 0.0, 1.0);
// @range(0, 2) Strength of the glow around the line and the dot
const float glow = 1.0;

vec4 getColor(vec2 uv, bool isFrom) {
  return isFrom ? getFromColor(uv) : getToColor(uv);
}

// The screen at a time t of its power-off: 0 is the full image, 1 is off
vec4 screen(vec2 uv, float t, bool isFrom) {
  float collapse = smoothstep(0.0, 0.4, t); // the image squeezes into a line
  float shrink = smoothstep(0.3, 0.65, t); // the line shrinks into a dot
  float fade = 0.4 * smoothstep(0.75, 1.0, t); // the dot dims
  float radius = 0.01 * (1.0 - fade);
  // half size of the picture, in height units (x is scaled by ratio)
  vec2 size = vec2(mix(0.5 * ratio, radius, shrink), mix(0.5, radius, collapse));
  vec2 p = (uv - 0.5) * vec2(ratio, 1.0);
  vec2 q = clamp(0.5 + 0.5 * p / size, 0.0, 1.0);
  vec4 c = getColor(q, isFrom);
  float white = smoothstep(0.4, 1.0, collapse);
  vec4 light = vec4(mix(min(c.rgb * (1.0 + 2.0 * collapse), 1.0), vec3(1.0), white), c.a);
  // soft edges, outside the picture so that t = 0 is the exact image
  vec2 d = abs(p) - size;
  float dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  float inside = clamp(1.0 - dist / 0.004, 0.0, 1.0);
  vec4 mid = getColor(vec2(0.5), isFrom);
  vec4 halo = vec4(mix(mix(mid.rgb, vec3(1.0), 0.7), vec3(1.0, 0.92, 0.8), shrink), mid.a);
  float h = 1.0 - exp(-2.0 * glow * white * exp(-max(dist, 0.0) / (0.02 + 0.04 * shrink)));
  vec4 col = mix(color, halo, h * (1.0 - fade));
  return mix(col, light, inside * (1.0 - fade));
}

vec4 transition(vec2 uv) {
  if (progress < 0.5) {
    return screen(uv, 2.0 * progress, true);
  }
  return screen(uv, 2.0 - 2.0 * progress, false);
}
`,
	"pixelize": `
// Author: gre
// License: MIT
// Description: Both images pixelate, crossfade, then sharpen again
// Tags: pixelate, blend
// forked from https://gist.github.com/benraziel/c528607361d90a072e98

// @param Number of squares at the strongest pixelation
const ivec2 squaresMin = ivec2(20);
// @param Number of pixelation steps; 0 for a continuous effect
const int steps = 50;

vec4 transition(vec2 uv) {
  float d = min(progress, 1.0 - progress);
  float dist = steps>0 ? ceil(d * float(steps)) / float(steps) : d;
  vec2 squareSize = 2.0 * dist / vec2(squaresMin);
  vec2 p = dist>0.0 ? (floor(uv / squareSize) + 0.5) * squareSize : uv;
  return mix(getFromColor(p), getToColor(p), progress);
}
`,
	"circle-open": `
// Author: gre
// License: MIT
// Description: A soft-edged circle opens from the center to reveal the incoming image
// Tags: circle, iris, wipe
// @param Softness of the circle's edge
const float smoothness = 0.3;
// @param Open the circle; false closes it instead
const bool opening = true;
// @param Point the circle opens from, or closes to: (0, 0) is the bottom left, (1, 1) the top right
const vec2 center = vec2(0.5, 0.5);

vec4 transition (vec2 uv) {
  float x = opening ? progress : 1.-progress;
  // Distance in radii of the circle that reaches the farthest corner
  float d = distance(center, uv) / length(max(center, 1.0 - center));
  float m = smoothstep(-smoothness, 0.0, d - x*(1.+smoothness));
  return mix(getFromColor(uv), getToColor(uv), opening ? 1.-m : m);
}
`,
	"clock-wipe": `
// Author: Fernando Kuteken
// License: MIT
// Description: A wipe that sweeps around the center from a starting angle
// Tags: wipe, radial, clock

#define PI 3.141592653589

// @range(0, 360) Angle where the wipe starts, in degrees
const float startingAngle = 90.0;
// @param Point the wipe sweeps around: (0, 0) is the bottom left, (1, 1) the top right
const vec2 center = vec2(0.5, 0.5);

vec4 transition (vec2 uv) {
  
  float offset = startingAngle * PI / 180.0;
  float angle = atan(uv.y - center.y, uv.x - center.x) + offset;
  float normalizedAngle = (angle + PI) / (2.0 * PI);
  
  normalizedAngle = normalizedAngle - floor(normalizedAngle);

  return mix(
    getFromColor(uv),
    getToColor(uv),
    step(normalizedAngle, progress)
    );
}
`,
	"heart-wipe": `
// Author: gre
// License: MIT
// Description: A heart grows from the center with a little heartbeat to reveal the incoming image
// Tags: shape, wipe, heart

// @param Center of the heart
const vec2 center = vec2(0.5, 0.5);
// @range(0, 0.1) Softness of the heart's edge
const float smoothness = 0.006;
// @range(0, 1) Strength of the heartbeat throb as the heart grows
const float pulse = 0.5;
// @color Color of the soft light glowing along the heart's edge
const vec3 glowColor = vec3(1.0, 0.85, 0.9);
// @range(0, 1) Strength of the glow (0 for a clean edge)
const float glow = 0.3;

// The heart shape: tip at (0, 0), notch at (0, 1), lobes are circles of radius sqrt(2)/4
// centered at (+-0.25, 0.75), tangent to the lines y = |x|. HEART_O is its center.
#define HEART_O vec2(0.0, 0.55)
#define LOBE vec2(0.25, 0.75)
#define LOBE_R 0.35355339

float dot2(vec2 v) { return dot(v, v); }

float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.x + p.y > 1.0) return sqrt(dot2(p - LOBE)) - LOBE_R;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}

// Scale of the smallest heart (centered on HEART_O) that contains p: the heart is the union of a
// lobe disk and the triangle |x| <= y, |x| + y <= 1, both convex around HEART_O, so the boundary
// along a ray is the farthest of their exits.
float heartScale(vec2 p) {
  float l = length(p);
  if (l < 1e-6) return 0.0;
  vec2 d = vec2(abs(p.x), p.y) / l;
  vec2 m = HEART_O - LOBE;
  float b = dot(m, d);
  float tDisk = -b + sqrt(b * b - dot2(m) + LOBE_R * LOBE_R);
  float tSide = d.x > d.y ? HEART_O.y / (d.x - d.y) : 1e6;
  float tTop = d.x + d.y > 0.0 ? (1.0 - HEART_O.y) / (d.x + d.y) : 1e6;
  return l / max(tDisk, min(tSide, tTop));
}

vec4 transition (vec2 uv) {
  vec4 a = getFromColor(uv);
  vec4 b = getToColor(uv);
  vec2 asp = vec2(ratio, 1.0);
  vec2 c = center * asp;
  // Scale at which the heart covers the whole frame: the corners, plus the point of the top edge
  // in line with the notch (the only concave part of the heart)
  float cx = clamp(center.x, 0.0, 1.0) * ratio;
  float full = max(
    max(max(heartScale(vec2(0.0, 0.0) - c), heartScale(vec2(ratio, 0.0) - c)),
        max(heartScale(vec2(0.0, 1.0) - c), heartScale(vec2(ratio, 1.0) - c))),
    heartScale(vec2(cx, 1.0) - c));
  float sm = max(smoothness, 0.001);
  // Margin so the soft edge is past the frame at progress = 1
  full += 4.0 * sm;

  float p = progress;
  float e = p * p * (2.0 - p);
  float env = max(sin(3.14159265 * p), 0.0);
  float beat = sin(6.28318531 * 2.0 * p) * env * env;
  float s = full * clamp(e + 0.09 * pulse * beat, 0.0, 1.0);
  if (s <= 0.0) return a;

  vec2 q = uv * asp - c;
  float d = s * sdHeart(q / s + HEART_O);
  float m = smoothstep(0.0, sm, -d);
  vec4 col = mix(a, b, m);
  // Soft light just outside the edge, faded in and out with the transition (adds no alpha)
  float light = exp(-max(d, 0.0) / (0.008 + sm)) * (1.0 - m) * glow * min(1.0, 4.0 * env);
  return col + vec4(glowColor * light, 0.0);
}
`,
	"window-blinds": `
// Author: Fabien Benetou
// License: MIT
// Description: A crossfade through horizontal window blinds
// Tags: blinds, stripes, blend

vec4 transition (vec2 uv) {
  float t = progress;
  
  if (mod(floor(uv.y*100.*progress),2.)==0.)
    t*=2.-.5;
  
  return mix(
    getFromColor(uv),
    getToColor(uv),
    mix(t, progress, smoothstep(0.8, 1.0, progress))
  );
}
`,
	"random-squares": `
// Author: gre
// License: MIT
// Description: The incoming image appears in random squares
// Tags: squares, grid, dissolve

// @param Number of squares (columns, rows)
const ivec2 size = ivec2(10, 10);
// @param Softness of each square's switch
const float smoothness = 0.5;
 
float rand (vec2 co) {
  return fract(sin(dot(co.xy ,vec2(12.9898,78.233))) * 43758.5453);
}

vec4 transition(vec2 p) {
  float r = rand(floor(vec2(size) * p));
  float m = smoothstep(0.0, -smoothness, r - (progress * (1.0 + smoothness)));
  return mix(getFromColor(p), getToColor(p), m);
}
`,
	"cube": `
// Author: gre
// License: MIT
// Description: The two images are faces of a box that turns a quarter turn in perspective, the outgoing face darkening as it turns away, above a reflective floor
// Tags: 3d, cube, rotate, reflection
// Preview: 0.4
// @range(0, 1) Amount of perspective
const float persp = 0.7;
// @range(0, 1) How far the camera pulls back mid-turn, as a part of the frame
const float unzoom = 0.3;
// @range(0, 1) Strength of the reflection
const float reflection = 0.4;
// @range(0, 20) Gap between the box and its reflection, as a percentage of the frame height
const float floating = 3.0;
// @range(0, 1) How much the faces darken as they turn away, and the shadow on the floor
const float shading = 0.5;

const float PI = 3.141592653589793;
const float EDGE = 0.002;

// the ray (eye, dir) in the box's frame, the box turned by (c, s) around its vertical axis:
// returns (distance along the ray, horizontal position on the face, height, face) with face 0 for
// the outgoing image's face, 1 for the incoming one's, and a negative distance where it misses
vec4 hitBox(vec3 eye, vec3 dir, float w, float c, float s) {
  vec2 pivot = vec2(0.5 * w);
  vec2 e = eye.xz - pivot;
  vec2 o = vec2(e.x * c + e.y * s, -e.x * s + e.y * c) + pivot;
  vec2 d = vec2(dir.x * c + dir.z * s, -dir.x * s + dir.z * c);
  vec2 inv = 1.0 / vec2(d.x < 0.0 ? min(d.x, -1e-6) : max(d.x, 1e-6), d.y < 0.0 ? min(d.y, -1e-6) : max(d.y, 1e-6));
  vec2 t0 = (vec2(0.0) - o) * inv;
  vec2 t1 = (vec2(w) - o) * inv;
  vec2 tn = min(t0, t1);
  vec2 tf = max(t0, t1);
  float tin = max(tn.x, tn.y);
  if (tin <= 0.0 || tin > min(tf.x, tf.y)) return vec4(-1.0);
  vec2 hit = o + tin * d;
  float y = eye.y + tin * dir.y;
  if (y < 0.0 || y > 1.0) return vec4(-1.0);
  // the face first entered: z = 0 is the outgoing face, x = 0 the incoming one, the others are hidden
  if (tn.y >= tn.x) {
    if (d.y <= 0.0) return vec4(-1.0);
    return vec4(tin, hit.x / w, y, 0.0);
  }
  if (d.x <= 0.0) return vec4(-1.0);
  return vec4(tin, 1.0 - hit.y / w, y, 1.0);
}

vec4 transition(vec2 uv) {
  float w = ratio;
  float turn = progress * progress * (3.0 - 2.0 * progress);
  float a = 0.5 * PI * turn;
  float c = cos(a), s = sin(a);
  if (progress >= 1.0) { c = 0.0; s = 1.0; }
  // 0 at both ends, for exact images and hard edges there
  float motion = sin(PI * clamp(progress, 0.0, 1.0));
  float zoom = 1.0 + max(unzoom, 0.0) * motion;

  // the front of the box is the screen: the camera keeps it framed, pulling back mid-turn
  float dist = 0.8 * max(w, 1.0) / clamp(persp, 0.01, 1.0);
  vec3 eye = vec3(0.5 * w, 0.5, -dist);
  vec2 sp = (uv - 0.5) * zoom + 0.5;
  vec3 dir = vec3(sp.x * w, sp.y, 0.0) - eye;

  float px = EDGE * zoom * min(10.0 * motion, 1.0);
  float shade0 = 1.0 - shading * (1.0 - c);
  float shade1 = 1.0 - shading * (1.0 - s);

  vec4 front = vec4(0.0);
  vec4 b = hitBox(eye, dir, w, c, s);
  if (b.x > 0.0) {
    vec4 img = b.w < 0.5 ? getFromColor(vec2(b.y, b.z)) : getToColor(vec2(b.y, b.z));
    float m = 1.0;
    if (px > 0.0) {
      float e = px * b.x;
      vec3 n = b.w < 0.5 ? vec3(s, 0.0, -c) : vec3(-c, 0.0, -s);
      float fore = max(abs(dot(n, normalize(dir))), 0.05);
      float edge = b.w < 0.5 ? 1.0 - b.y : b.y;
      m = clamp(min(b.z, 1.0 - b.z) / e, 0.0, 1.0)
        * clamp(edge * w * fore / e, 0.0, 1.0);
    }
    // where the box covers the pixel, nothing behind it shows: the exact image at both ends
    if (m >= 1.0 && img.a >= 1.0) {
      return vec4(img.rgb * (b.w < 0.5 ? shade0 : shade1), img.a);
    }
    front = vec4(img.rgb * (b.w < 0.5 ? shade0 : shade1) * img.a, img.a) * m;
  }

  vec4 ground = vec4(0.0);
  float h = 0.005 * max(floating, 0.0);
  if (dir.y < 0.0 && motion > 0.0) {
    float tf = -(eye.y + h) / dir.y;
    vec3 f = eye + tf * dir;
    vec3 meye = vec3(eye.x, -2.0 * h - eye.y, eye.z);
    vec3 mdir = vec3(dir.x, -dir.y, dir.z);
    vec4 r = hitBox(meye, mdir, w, c, s);
    if (r.x > 0.0) {
      vec4 img = r.w < 0.5 ? getFromColor(vec2(r.y, r.z)) : getToColor(vec2(r.y, r.z));
      float k = clamp(reflection, 0.0, 1.0) * (1.0 - r.z) * (1.0 - r.z);
      ground = vec4(img.rgb * (r.w < 0.5 ? shade0 : shade1) * img.a, img.a) * k;
    }
    vec2 q = f.xz - vec2(0.5 * w);
    vec2 l = vec2(q.x * c + q.y * s, -q.x * s + q.y * c);
    float soft = 0.03 + 1.5 * h;
    float sh = shading * 0.7 * exp(-length(max(abs(l) - vec2(0.5 * w), 0.0)) / soft);
    // only as opaque as the bottom of the nearest face
    vec2 bl = l + vec2(0.5 * w);
    sh *= l.y < l.x
      ? getFromColor(vec2(clamp(bl.x / w, 0.0, 1.0), 0.0)).a
      : getToColor(vec2(clamp(1.0 - bl.y / w, 0.0, 1.0), 0.0)).a;
    ground = ground * (1.0 - sh) + vec4(0.0, 0.0, 0.0, sh);
    ground *= min(6.0 * motion, 1.0);
  }

  vec4 color = front + ground * (1.0 - front.a);
  return color.a > 0.0 ? vec4(color.rgb / color.a, color.a) : vec4(0.0);
}
`,
	"book-flip": `
// Author: hong
// License: MIT
// Description: The right half of the outgoing image is a book page that turns over from right to left on the spine at the middle of the frame, curling near its free edge, its back bringing the left half of the incoming image
// Tags: page, flip, 3d
// Preview: 0.45

// @range(0, 1) Strength of the perspective: the page grows as it lifts toward the viewer
const float perspective = 0.5;
// @range(0, 1) How much the page darkens as it turns away from the light, and the shadows it casts
const float shading = 0.6;
// @range(0, 1) How much the page bends near its free edge, which trails behind as it turns
const float curl = 0.5;

const float PI = 3.141592653589793;
const float EDGE = 0.0015;
const float CURL_PART = 0.45;
// direction of the light, in (x, height toward the viewer)
const vec2 LIGHT = vec2(-0.447214, 0.894427);

float cross2(vec2 a, vec2 b) {
  return a.x * b.y - a.y * b.x;
}

// the page's angle, 0 lying on the right to PI lying on the left: eased, but never at rest
float pageAngle() {
  float p = clamp(progress, 0.0, 1.0);
  return PI * p * (0.35 + p * (1.95 - 1.3 * p));
}

// The page is seen in a cross-section across the spine, in (x, height toward the viewer) from the spine:
// a straight part at angle a from the spine, then, when k is not 0, an arc of curvature k centered on c up to its free edge,
// extruded along y. Returns the nearest point of the page hit by the ray from eye along dir:
// (ray length, distance along the page, angle there), with a negative ray length when it is missed.
vec3 hitPage(vec2 eye, vec2 dir, float a, float k, float straight, vec2 c, float w) {
  vec3 best = vec3(-1.0, 0.0, 0.0);
  vec2 d = vec2(cos(a), sin(a));
  float den = cross2(d, dir);
  if (abs(den) > 1e-7) {
    float u = cross2(eye, dir) / den;
    float t = cross2(eye, d) / den;
    if (t > 0.0 && u >= 0.0 && u <= straight) best = vec3(t, u, a);
  }
  if (k != 0.0) {
    float r = 1.0 / k;
    vec2 oc = eye - c;
    float qa = dot(dir, dir);
    float qb = dot(oc, dir);
    float disc = qb * qb - qa * (dot(oc, oc) - r * r);
    if (disc >= 0.0) {
      float sq = sqrt(disc);
      for (int i = 0; i < 2; i++) {
        float t = (-qb + (i == 0 ? -sq : sq)) / qa;
        if (t > 0.0 && (best.x < 0.0 || t < best.x)) {
          // (sin(b), -cos(b)) where b is the angle of the page at that point
          vec2 v = (oc + t * dir) * k;
          float db = atan(v.x, -v.y) - a;
          db -= 2.0 * PI * floor((db + PI) / (2.0 * PI));
          float s = db / k;
          if (s >= 0.0 && s <= w - straight) best = vec3(t, straight + s, a + db);
        }
      }
    }
  }
  return best;
}

vec2 curlPoint(vec2 c, float k, float b) {
  return c + vec2(sin(b), -cos(b)) / k;
}

vec4 transition (vec2 uv) {
  float a = pageAngle();
  float lift = sin(a);
  float w = 0.5 * ratio;
  float x = uv.x * ratio - w;
  float dist = w * (1.0 + 1.5 / max(perspective, 0.01));
  vec2 eye = vec2(0.0, dist);
  vec2 dir = vec2(x, -dist);

  vec2 d = vec2(cos(a), sin(a));
  float k = -clamp(curl, 0.0, 1.0) * lift / (CURL_PART * w);
  if (abs(k) * CURL_PART * w <= 1e-4) k = 0.0;
  float straight = k != 0.0 ? (1.0 - CURL_PART) * w : w;
  vec2 c = straight * d + vec2(-d.y, d.x) / (k != 0.0 ? k : 1.0);
  vec2 bend = straight * d;
  vec2 middle = k != 0.0 ? curlPoint(c, k, a + 0.5 * k * (w - straight)) : bend;
  vec2 edge = k != 0.0 ? curlPoint(c, k, a + k * (w - straight)) : bend;

  // anti-aliased edges, only once the page has left the frame's plane, so that it covers it exactly at both ends
  float aa = EDGE * min(20.0 * lift, 1.0);
  vec4 img = vec4(0.0);
  float m = 0.0;
  vec3 hit = hitPage(eye, dir, a, k, straight, c, w);
  if (hit.x > 0.0) {
    float t = hit.x;
    float u = hit.y;
    float b = hit.z;
    vec2 pt = eye + t * dir;
    float y = clamp(0.5 + (uv.y - 0.5) * t, 0.0, 1.0);
    float edgeX = edge.x * dist / max(dist - edge.y, 1e-4);
    m = aa > 0.0 && u > (k != 0.0 ? straight : 0.5 * w) ? clamp(abs(x - edgeX) / aa, 0.0, 1.0) : 1.0;
    vec2 normal = vec2(-sin(b), cos(b));
    bool front = dot(normal, eye - pt) > 0.0;
    img = front
      ? getFromColor(vec2(clamp(w + u, w, ratio) / ratio, y))
      : getToColor(vec2(clamp(w - u, 0.0, w) / ratio, y));
    float diffuse = max(dot(front ? normal : -normal, LIGHT), 0.0) / LIGHT.y;
    float shade = mix(1.0, 0.25 + 0.75 * diffuse, shading);
    shade *= 1.0 - 0.35 * shading * lift * exp(-u / (0.04 * w));
    img.rgb *= shade;
    if (m >= 1.0) return img;
  }

  vec4 color = x < 0.0 ? getFromColor(uv) : getToColor(uv);
  vec2 toEdge = edge - vec2(x, 0.0);
  float cosEdge = toEdge.x / max(length(toEdge), 1e-6);
  float blocked = 0.5 * abs((x < 0.0 ? 1.0 : -1.0) - cosEdge);
  float shadow = blocked * blocked * (3.0 - 2.0 * blocked);
  float slope = -LIGHT.x / LIGHT.y;
  vec3 reach = vec3(bend.x, middle.x, edge.x) + slope * vec3(bend.y, middle.y, edge.y);
  float lo = min(0.0, min(reach.x, min(reach.y, reach.z)));
  float hi = max(0.0, max(reach.x, max(reach.y, reach.z)));
  float soft = max(0.25 * edge.y, 1e-5);
  shadow = max(0.5 * shadow, 0.85 * clamp(min(x - lo, hi - x) / soft + 0.5, 0.0, 1.0) * min(4.0 * lift, 1.0));
  color.rgb *= 1.0 - shading * shadow;
  return mix(color, img, m);
}
`,
	"doorway": `
// Author: gre
// License: MIT
// Description: The outgoing image opens like double doors swinging toward the viewer, as the incoming one comes forward from the dark room behind, with a floor reflection
// Tags: doors, 3d, reflection
// Preview: 0.5

// @range(0, 1) Strength of the floor reflection under the incoming image
const float reflection = 0.4;
// @range(0, 1) Amount of perspective on the swinging doors
const float perspective = 0.4;
// @range(1, 10) How far back the incoming image starts (1: no distance)
const float depth = 3.0;

const float PI = 3.141592653589793;

// cast the view ray of screen point x (aspect units, the frame is 0..w) onto a leaf of
// width w/2 hinged on the left edge and turned toward the viewer by angle a.
// The eye is at (w/2, 0.5, -eye) and the frame at z = 0; returns (t, distance along the leaf)
// where t scales the ray so that t = 1 is the frame plane
vec2 leafHit (float x, float w, float eye, float a) {
  float c = cos(a), s = sin(a);
  float t = (eye * c - 0.5 * w * s) / (s * (x - 0.5 * w) + eye * c);
  vec2 hit = vec2(0.5 * w + t * (x - 0.5 * w), eye * (t - 1.0));
  return vec2(t, hit.x * c - hit.y * s);
}

float project (vec2 p, float w, float eye) {
  return 0.5 * w + (p.x - 0.5 * w) * eye / (eye + p.y);
}

float easeInOut (float t) {
  return t < 0.5 ? 4.0 * t * t * t : 1.0 - 4.0 * (1.0 - t) * (1.0 - t) * (1.0 - t);
}

vec4 room (vec2 uv, float x, float edgeL, float edgeR, float close, float dolly) {
  float size = mix(max(depth, 1.0), 1.0, dolly);
  vec2 p = (uv - 0.5) * size + 0.5;
  // soft border while it is far, exactly sharp once it fills the frame
  float soft = 0.004 * (size - 1.0) + 1e-6;
  vec2 m = smoothstep(-soft, soft, p) * smoothstep(-soft, soft, 1.0 - p);
  vec4 c = getToColor(clamp(p, 0.0, 1.0)) * (m.x * m.y);
  if (p.y < 0.0) {
    vec2 r = vec2(p.x, -1.2 * p.y - 0.02);
    float f = reflection * (1.0 - r.y) * m.x * smoothstep(0.0, 0.01, r.y);
    c += getToColor(clamp(r, 0.0, 1.0)) * f * (1.0 - m.y);
  }
  float wl = 0.03 + 0.12 * close;
  float shadow = (1.0 - smoothstep(0.0, wl, x - edgeL)) + (1.0 - smoothstep(0.0, wl, edgeR - x));
  float light = (1.0 + 0.6 * close * close) * (1.0 - 0.7 * close * min(shadow, 1.0));
  return vec4(min(c.rgb * light, vec3(c.a)), c.a);
}

vec4 transition (vec2 uv) {
  float w = ratio;
  float x = uv.x * w;
  // camera distance: the leaves always stay in front of it
  float eye = max(w, 1.0) * (0.5 + 0.2 / max(perspective, 0.01));
  float swing = progress * progress * (3.0 - 2.0 * progress);
  float a = min(atan(2.0 * eye / w) + 0.1, 0.5 * PI) * swing;
  float dolly = mix(easeInOut(progress), progress, 0.3);
  float hw = 0.5 * w;
  vec2 front = hw * vec2(cos(a), -sin(a));
  float thick = 0.02 * w * (1.0 - smoothstep(0.8, 1.0, swing));
  float edgeL = project(front, w, eye);
  float backL = project(front + thick * vec2(sin(a), cos(a)), w, eye);
  float close = 1.0 - swing;
  vec4 back = room(uv, x, backL, w - backL, close, dolly);
  // the leaf on this side of the frame (each one stays in its own half)
  bool left = x < hw;
  float lx = left ? x : w - x;
  vec2 hit = leafHit(lx, w, eye, a);
  float s = clamp(hit.y, 0.0, hw);
  float v = 0.5 + (uv.y - 0.5) * hit.x;
  vec4 leaf = getFromColor(clamp(vec2(left ? s / w : 1.0 - s / w, v), 0.0, 1.0));
  leaf.rgb *= 1.0 - 0.5 * (1.0 - cos(a)) - 0.25 * sin(a) * (s / hw);
  vec4 side = getFromColor(clamp(vec2(left ? 0.499 : 0.501, v), 0.0, 1.0));
  side.rgb = min(side.rgb * 1.5, vec3(side.a));
  // sharp at both ends, so that nothing of the doors is left at the start and the end
  float aa = 0.003 * min(1.0, 20.0 * min(a, close)) + 1e-6;
  vec4 c = mix(back, side, smoothstep(-aa, aa, backL - lx));
  return mix(c, leaf, smoothstep(-aa, aa, edgeL - lx));
}
`,
	"paper-tear": `
// Author: gre
// License: MIT
// Description: The outgoing image tears in two along a ragged line, and the halves are pulled apart to reveal the incoming one
// Tags: split, horizontal, shadow

// @range(0, 0.3) How far the tear wanders from the middle, relative to the image height
const float roughness = 0.12;
// @range(0, 0.5) How much the top of each half leans away first, so that the tear opens from the top
const float tilt = 0.1;
// @range(0, 0.05) Width of the white torn edge, relative to the image height
const float rim = 0.012;
// @color Color of the paper fibers on the torn edges
const vec4 paper = vec4(1.0, 0.98, 0.94, 1.0);
// @color Color of the shadow cast on the incoming image
const vec4 shadow = vec4(0.0, 0.0, 0.0, 0.35);

float tri (float x) {
  return abs(fract(x) - 0.5) - 0.25;
}

// horizontal position of the tear at height y: smooth meanders...
float meander (float y) {
  return 0.5 * ratio + roughness * (0.5 * sin(y * 4.7 + 1.3) + 0.25 * sin(y * 11.3 + 4.1));
}

// ...and sharp jags
float tear (float y) {
  return meander(y) + roughness * (0.1 * sin(y * 29.0 + 0.7) + 0.35 * tri(y * 19.0 + sin(y * 7.0)) + 0.12 * tri(y * 47.0 + 0.6 * sin(y * 13.0)));
}

float fibers (float y, float seed) {
  return rim * (0.7 + 0.3 * sin(y * 37.0 + seed) + 0.4 * tri(y * 83.0 + seed));
}

// the left half (or the mirrored right half) slides out, its top leaning away first:
// from a point on screen to the point of the paper (the frame edges stay covered)
vec2 unfold (vec2 q, float away, float lean) {
  return vec2(q.x + away + lean * q.y, q.y);
}

// a torn half over bg; e: distance past the torn edge, limit: how far the fibers reach, aa: edge softness
vec4 torn (vec4 bg, vec4 col, float e, float limit, float aa) {
  vec4 c = vec4(mix(col.rgb, paper.rgb, clamp(0.5 + e / aa, 0.0, 1.0) * paper.a), col.a);
  return mix(bg, c, clamp(0.5 - (e - limit) / aa, 0.0, 1.0));
}

vec4 transition (vec2 uv) {
  float p = progress;
  float away = p * p * (0.5 * ratio + 0.1 + roughness + 2.0 * rim); // far enough to leave the frame
  float lean = tilt * p * (2.0 - p);
  float fiber = smoothstep(0.0, 0.15, p); // no torn edge on the intact image
  float aa = 0.002 * fiber + 1e-6;
  vec2 q = vec2(uv.x * ratio, uv.y);
  vec2 l = unfold(q, away, lean);
  vec2 r = unfold(vec2(ratio - q.x, q.y), away, lean);
  float el = l.x - tear(l.y); // > 0 right of the left half's torn edge
  float er = r.x - (ratio - tear(r.y)); // > 0 left of the right half's torn edge
  vec2 sq = q - vec2(0.01, 0.0);
  float dl = unfold(sq, away, lean).x - meander(sq.y);
  float dr = unfold(vec2(ratio - sq.x, sq.y), away, lean).x - (ratio - meander(sq.y));
  vec4 to = getToColor(uv);
  float sh = shadow.a * (1.0 - smoothstep(-0.02, 0.08, min(dl, dr)));
  vec4 c = vec4(mix(to.rgb, shadow.rgb, sh), to.a);
  if (r.x >= 0.0) {
    c = torn(c, getFromColor(vec2(1.0 - r.x / ratio, r.y)), er, fibers(r.y, 2.0) * 1.5 * fiber, aa);
  }
  if (l.x >= 0.0) {
    c = torn(c, getFromColor(vec2(l.x / ratio, l.y)), el, fibers(l.y, 0.0) * fiber, aa);
  }
  return c;
}
`,
	"film-burn": `
// Author: Anastasia Dunbar
// License: MIT
// Description: Glowing film-burn light leaks wash over the image and reveal the incoming one
// Tags: burn, film, light-leak
// Preview: 0.5
// @param Random seed
const float Seed = 2.31;
float sigmoid(float x, float a) {
    float b = pow(x*2.,a)/2.;
    if (x > .5) {
        b = 1.-pow(2.-(x*2.),a)/2.;
    }
	return b;
}
float rand(float co){
    return fract(sin((co*24.9898)+Seed)*43758.5453);
}
float rand(vec2 co){
    return fract(sin(dot(co.xy ,vec2(12.9898,78.233))) * 43758.5453);
}
float apow(float a,float b) { return pow(abs(a),b)*sign(b); }
vec3 pow3(vec3 a,vec3 b) { return vec3(apow(a.r,b.r),apow(a.g,b.g),apow(a.b,b.b)); }
float ease(float x) {
    return x > .5 ? 1.-2.*(1.-x)*(1.-x) : 2.*x*x;
}
float random(vec2 co, float k) {
    return fract(sin(dot(co+10., vec2(12.9898+(k*.5),78.233+Seed))) * 43758.5453);
}
vec4 corners(vec2 co, float k) {
    vec2 c = floor(co);
    return vec4(random(c,k),random(c+vec2(1.,0.),k),random(c+vec2(0.,1.),k),random(c+vec2(1.,1.),k));
}
float bilinear(vec4 v, vec2 co) {
    float x = ease(fract(co.x));
    return mix(mix(v.x,v.y,x),mix(v.z,v.w,x),ease(fract(co.y)));
}
float smooth_random(vec2 co, float shft) {
    return bilinear(mix(corners(co,floor(shft)),corners(co,floor(shft+1.)),ease(fract(shft))),co);
}
#define pi 3.14159265358979323
#define clamps(x) clamp(x,0.,1.)

vec4 transition(vec2 p) {
  vec3 f = vec3(0.);
  for (float i = 0.; i < 13.; i++) {
    f += sin(((p.x*rand(i)*6.)+(progress*8.))+rand(i+1.43))*sin(((p.y*rand(i+4.4)*6.)+(progress*6.))+rand(i+2.4));
    float x = p.x-bilinear(corners(vec2(progress*1.3),i+1.),vec2(progress*1.3));
    float sharp = mix(20.,70.,rand(i));
    if (abs(x)*sharp < 1.) f += 1.-clamps(length(vec2(x,p.y-smooth_random(vec2(progress*.5),i+6.25)))*sharp);
  }
  f += 4.;
  f /= 11.;
  f = pow3(f*vec3(1.,0.7,0.6),vec3(1.,2.-sin(progress*pi),1.3));
  f *= sin(progress*pi);
  
  p -= .5;
  p *= 1.+(smooth_random(vec2(progress*5.),6.3)*sin(progress*pi)*.05);
  p += .5;
  
  float bluramount = sin(progress*pi)*.03;
  #define repeats  50.
  float turned = sigmoid(progress,10.);
  vec4 blurred_image = vec4(0.);
  vec2 dir = vec2(1.,0.);
  // from one tap to the next, degrees(360./repeats)
  vec2 turn = vec2(cos(412.5296125),sin(412.5296125));
  for (float i = 0.; i < repeats; i++) { 
      vec2 q = dir * (rand(vec2(i,p.x+p.y))+bluramount);
      vec2 uv2 = p+(q*bluramount);
      blurred_image += mix(getFromColor(uv2),getToColor(uv2),turned);
      dir = vec2(dir.x*turn.x-dir.y*turn.y, dir.x*turn.y+dir.y*turn.x);
  }
  blurred_image /= repeats;
  
  return blurred_image+vec4(f,0.);
}
`,
	"lens-flare": `
// Author: gre
// License: MIT
// Description: A bright light sweeps across the frame and flares the lens: a long thin horizontal streak, a glowing core and a trail of colored ghost reflections; at its peak the incoming image spreads out from the light under its glare
// Tags: light, flare, glow, streak

// @range(-90, 90) Angle of the path of the light, in degrees (0 sweeps from left to right)
const float angle = -12.0;
// @range(-0.5, 0.5) How far above the center of the frame the light passes
const float height = 0.18;
// @range(0, 2) Brightness of the flare
const float intensity = 1.0;
// @color Color of the streak and of the glare
const vec3 color = vec3(0.35, 0.6, 1.0);

const int BLOOM_TAPS = 12;
const int GHOSTS = 6;

vec2 mirror(vec2 v) {
  return 1.0 - abs(1.0 - mod(v, 2.0));
}

vec4 premultiplied(vec4 c) {
  return vec4(c.rgb * c.a, c.a);
}

vec4 frame(vec2 st, float m) {
  if (m <= 0.0) return premultiplied(getFromColor(st));
  if (m >= 1.0) return premultiplied(getToColor(st));
  return mix(premultiplied(getFromColor(st)), premultiplied(getToColor(st)), m);
}

vec3 highlight(vec4 c) {
  float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  return c.rgb * smoothstep(0.55, 0.95, lum);
}

vec4 transition(vec2 uv) {
  float p = progress;

  float env = 4.0 * p * (1.0 - p);
  float peak = pow(env, 24.0);
  vec2 aspect = vec2(ratio, 1.0);
  vec2 q = (uv - 0.5) * aspect;
  float r = radians(angle);
  vec2 dir = vec2(cos(r), -sin(r));
  vec2 normal = vec2(-dir.y, dir.x);
  float t = p - 0.5;
  float travel = 0.5 * (abs(dir.x) * ratio + abs(dir.y)) + 0.3;
  float along = travel * (2.0 * t) * (0.55 + 1.8 * t * t);
  vec2 src = dir * along + normal * height;

  vec2 d = q - src;
  float dist = length(d);
  float k = intensity * env;

  // the cut, under the glare: the incoming image spreads out from the light in a soft circle,
  // slower as the flare gets dimmer so that it still reads as intended
  float cut = mix(0.2, 0.06, clamp(intensity, 0.0, 1.0));
  float s = clamp((p - 0.5 + cut) / (2.0 * cut), 0.0, 1.0);
  float soft = 0.3;
  float reach = 0.5 * length(aspect) + length(src) + soft;
  float front = s * (reach + soft);
  float m = smoothstep(front, front - soft, dist);
  vec4 base = frame(uv, m);

  float ax = abs(d.x);
  float ay = abs(d.y);
  float thin = exp(-ay * 140.0) * exp(-ax * 0.7);
  float wide = exp(-ay * 30.0) * exp(-ax * 1.6);
  vec3 tint = color;
  vec3 streak = (thin * mix(vec3(1.0), tint, smoothstep(0.0, 0.3, ax)) + 0.5 * wide * tint) * 3.0;

  vec3 core = vec3(1.0, 0.97, 0.92) * exp(-dist * dist * 600.0) * 3.0 + mix(vec3(1.0), tint, 0.5) * exp(-dist * 7.0) * 0.6;

  vec3 ghosts = vec3(0.0);
  for (int i = 0; i < GHOSTS; i++) {
    float fi = float(i);
    float f = -0.45 + 0.42 * fi + 0.08 * sin(fi * 2.3);
    vec2 g = -src * f;
    float size = 0.025 + 0.06 * fract(fi * 0.618 + 0.2);
    float gd = length(q - g) / size;
    float disc = smoothstep(1.0, 0.8, gd) * (0.35 + 0.65 * smoothstep(0.4, 0.95, gd));
    vec3 hue = mix(tint, vec3(1.0, 0.65, 0.35), fract(fi * 0.53));
    hue = mix(hue, vec3(0.5, 1.0, 0.6), step(4.5, fi) * 0.6);
    ghosts += disc * hue * 0.45;
  }

  vec3 bloom = vec3(0.0);
  if (peak > 1e-3) {
    float radius = 0.06 * env;
    for (int i = 0; i < BLOOM_TAPS; i++) {
      float fi = float(i);
      float a = fi * 2.39996;
      float rr = radius * sqrt((fi + 0.5) / float(BLOOM_TAPS));
      vec2 o = vec2(cos(a), sin(a)) * rr / aspect;
      bloom += highlight(frame(mirror(uv + o), m));
    }
    bloom /= float(BLOOM_TAPS);
  }

  // at the peak, the glare: a wide halo around the light and a light veil over the frame, to hide the cut
  vec3 glare = mix(vec3(1.0), tint, 0.5) * peak * (0.45 + 2.2 * exp(-dist * 3.0));

  vec3 light = k * (streak + core + ghosts) + intensity * (bloom * 2.5 * peak + glare);
  light = 1.0 - exp(-light);

  // screened over the image; the flare only shows on the image, so transparency is kept
  vec3 c = base.rgb + light * base.a - base.rgb * light;
  if (base.a <= 0.0) return vec4(0.0);
  return vec4(clamp(c / base.a, 0.0, 1.0), base.a);
}
`,
	"light-streaks": `
// Author: gre
// License: MIT
// Description: The highlights of the outgoing image flare into long horizontal (or vertical) lens streaks while it smears with motion blur; at the peak the incoming image takes over and its streaks shrink back into its highlights as it sharpens
// Tags: light, flare, motion-blur, glow

// @range(0, 2) Length of the streaks at the peak, in frame widths
const float reach = 0.6;
// @range(0, 1) Brightness above which the image flares
const float threshold = 0.7;
// @range(0, 4) Brightness of the streaks
const float intensity = 1.5;
// @color Tint of the streaks, toward their ends
const vec3 tint = vec3(0.45, 0.7, 1.0);
// @range(0, 0.5) Length of the motion blur at the peak
const float blur = 0.1;
// @param Streak and smear vertically instead
const bool vertical = false;

const int BLUR_TAPS = 6;
// taps on each side of a streak, spaced further and further apart along its falloff
const int STREAK_TAPS = 11;

float hash12(vec2 v) {
  vec3 v3 = fract(vec3(v.xyx) * 0.1031);
  v3 += dot(v3, v3.yzx + 33.33);
  return fract((v3.x + v3.y) * v3.z);
}

vec2 mirror(vec2 v) {
  return 1.0 - abs(1.0 - mod(v, 2.0));
}

vec4 frame(vec2 st, float m) {
  if (m <= 0.0) return getFromColor(st);
  if (m >= 1.0) return getToColor(st);
  return mix(getFromColor(st), getToColor(st), m);
}

vec3 glow(vec4 c, float knee) {
  float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  return c.rgb * c.a * smoothstep(knee, knee + 0.2, lum);
}

// one image only, for the blur and streak taps: during the switch, every other tap reads each image
vec4 light(vec2 st, float m, bool incoming) {
  if (m <= 0.0) return getFromColor(st);
  if (m >= 1.0) return getToColor(st);
  return incoming ? getToColor(st) : getFromColor(st);
}

float lightWeight(float m, bool incoming) {
  if (m <= 0.0 || m >= 1.0) return 1.0;
  return incoming ? 2.0 * m : 2.0 * (1.0 - m);
}

vec4 transition(vec2 uv) {
  float p = progress;
  // eased in on the outgoing side, and quickly out after the switch so the incoming image lands sharp
  float amount = p < 0.5 ? smoothstep(0.0, 0.5, p) : pow(2.0 - 2.0 * p, 3.0);
  float peak = amount * amount * amount;
  float m = smoothstep(0.44, 0.56, p);
  vec2 axis = vertical ? vec2(0.0, 1.0) : vec2(1.0, 0.0);
  // a small shift of the taps, under their spacing, blends their copies into a smooth smear;
  // hashed by integer cell so that every GPU computes the same shift
  float jitter = hash12(floor(uv * vec2(ratio, 1.0) * 997.0)) - 0.5;

  float smear = blur * amount;
  vec3 base = vec3(0.0);
  float alpha = 0.0;
  float total = 0.0;
  for (int i = 0; i < BLUR_TAPS; i++) {
    float t = (float(i) + 0.5 + jitter) / float(BLUR_TAPS) - 0.5;
    float w = 1.0 - abs(t);
    total += w;
    bool incoming = mod(float(i), 2.0) > 0.5;
    w *= lightWeight(m, incoming);
    vec4 c = light(mirror(uv + axis * t * smear), m, incoming);
    base += w * c.rgb * c.a;
    alpha += w * c.a;
  }
  base /= total;
  alpha /= total;

  float falloff = 0.25 * reach * amount;
  float knee = mix(threshold, 0.8 * threshold, peak);
  vec3 streak = glow(frame(uv, m), knee);
  float weights = 1.0;
  for (int k = 1; k <= STREAK_TAPS; k++) {
    float d = exp(0.14 * (float(k) + 0.8 * jitter)) - 1.0;
    float span = 0.14 * (d + 1.0);
    vec3 hue = mix(vec3(1.0), tint, smoothstep(0.0, 0.8, d));
    hue *= exp(-d * vec3(0.6, 0.2, -0.15));
    float w = exp(-d) * span * 4.0;
    bool incoming = mod(float(k), 2.0) > 0.5;
    vec4 ahead = light(mirror(uv + axis * d * falloff), m, incoming);
    vec4 behind = light(mirror(uv - axis * d * falloff), m, !incoming);
    streak += w * hue * (glow(ahead, knee) * lightWeight(m, incoming) + glow(behind, knee) * lightWeight(m, !incoming));
    weights += 2.0 * w;
  }
  streak *= intensity * amount * (0.6 + 2.4 * peak) * 2.0 / weights;
  // compressed, so that bright skies never flatten into white
  streak = 0.85 * (1.0 - exp(-streak));

  base = min(base * (1.0 + 0.2 * peak), vec3(alpha));
  vec3 color = base + streak - base * streak;
  float a = alpha + max(streak.r, max(streak.g, streak.b)) * (1.0 - alpha);
  return vec4(clamp(color / max(a, 1e-5), 0.0, 1.0), a);
}
`,
	"ink-bleed": `
// Author: gre
// License: MIT
// Description: The incoming image spreads over the outgoing one like drops of ink in water, blooming from a few points with curling, wispy edges and a darker rim, until it fills the frame
// Tags: ink, organic, fluid, noise

// @range(1, 8, 1) Number of ink drops
const float drops = 4.0;
// @range(0, 1) How far the curling tendrils reach out of the blooms
const float tendrils = 0.7;
// @range(0, 1) How dark the rim of ink at the front of the blooms is
const float rim = 0.5;
// @param Random seed for the drop positions and the swirls
const float seed = 3.0;

float hash (vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise (vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm (vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3;
    a *= 0.5;
  }
  return v / 0.9375;
}

vec2 fold (vec2 p) {
  return 1.0 - abs(1.0 - mod(p, 2.0));
}

vec4 transition (vec2 uv) {
  float p = progress;
  vec2 q = vec2(uv.x * ratio, uv.y);
  vec2 o = vec2(seed * 3.1, seed * 1.7);
  vec2 sq = q * 2.2 + o;
  vec2 w1 = vec2(fbm(sq + vec2(0.0, 0.6 * p)), fbm(sq + vec2(5.2, 1.3) - vec2(0.5 * p, 0.0)));
  vec2 w2 = vec2(fbm(sq + 3.0 * w1 + vec2(1.7, 9.2)), fbm(sq + 3.0 * w1 + vec2(8.3, 2.8)));
  float swirl = fbm(sq * 0.8 + 2.5 * w2) - 0.5;
  vec2 flow = w2 - 0.5;
  float amp = 0.05 + 0.35 * tendrils;
  float n = clamp(floor(drops + 0.5), 1.0, 8.0);
  float rimW = 0.1;
  float feather = 0.05;
  float margin = 1.2 * amp + rimW + 0.08; // how far the swirls can pull the front back
  float f = -1e3; // > 0 inside the ink
  float fs = -1e3; // the same, only for the drops already fallen, which fades their haze in
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    if (fi < n) {
      vec2 hs = vec2(fi * 7.13 + seed, fi * 3.71 - seed);
      vec2 c = vec2(mix(0.15, 0.85, hash(hs)) * ratio, mix(0.15, 0.85, hash(hs + 19.7)));
      float start = 0.2 * fi / n;
      float s = clamp((p - start) / (1.0 - start), 0.0, 1.0);
      // distance to the farthest corner: each bloom alone covers the frame in the end
      vec2 m = max(c, vec2(ratio, 1.0) - c);
      float far = length(m) + margin;
      float s3 = s * s * s;
      float r = (far + 0.02) * s * (0.35 + 0.65 * s3 * s3) - 0.02;
      float reach = amp * min(1.0, max(r, 0.0) * 5.0);
      float g = r - length(q - c + 1.3 * reach * flow) + reach * 0.9 * swirl;
      f = max(f, g);
      fs = max(fs, g - 0.15 * (1.0 - min(1.0, s * 12.0)));
    }
  }
  float aa = 0.003;
  float inside = smoothstep(-aa, aa, f);
  float wisp = 1.0 - smoothstep(0.0, 0.08, abs(fbm(sq * 2.0 + 5.0 * w2) - 0.5));
  float soft = smoothstep(-feather, 0.0, fs) * (0.35 + 0.4 * wisp);
  float haze = 0.35 * wisp * (1.0 - smoothstep(0.0, 0.1, -fs));
  float cover = max(inside, max(soft, haze));
  float edge = 1.0 - smoothstep(0.0, rimW, f);
  vec4 to = getToColor(fold(uv - 0.015 * edge * flow / vec2(ratio, 1.0)));
  to.rgb = mix(to.rgb, to.rgb * to.rgb * 0.7, rim * edge);
  return mix(getFromColor(uv), to, cover);
}
`,
	"water-drop": `
// Author: Paweł Płóciennik
// License: MIT
// Description: A drop falls into the image like into still water: round ripples spread out from where it hits, bending the image with glints on their slopes, the incoming image shows up inside the leading ripple, and the water calms down
// Tags: ripple, water, refraction, circle
// @range(10, 80) Frequency of the ripples: higher makes them closer together
const float amplitude = 30.0;
// @range(0, 80) Speed of the ripples as they run outward through the spreading rings
const float speed = 30.0;
// @param Where the drop falls, in texture coordinates
const vec2 center = vec2(0.5, 0.5);
// @range(0, 0.08) How far the ripples bend the image, in frame heights
const float refraction = 0.015;
// @range(0, 1) Brightness of the glints on the ripples
const float highlight = 0.5;

vec2 mirror(vec2 v) {
  return 1.0 - abs(1.0 - mod(v, 2.0));
}

// height of the water, from -1 to 1, at a distance s inside the front
float wave(float s, float k, float lambda, float t) {
  float env = smoothstep(-0.3 * lambda, 0.6 * lambda, s) * exp(-s / (3.5 * lambda));
  // the ripples run out through the train, faster than the train itself spreads
  return env * sin(k * s + speed * t);
}

vec4 transition(vec2 uv) {
  float k = 2.0 * max(amplitude, 1.0);
  float lambda = 6.2831853 / k;
  // measured in square pixels, so the ripples are round
  vec2 q = (uv - center) * vec2(ratio, 1.0);
  float r = length(q);
  vec2 dir = r > 0.0 ? q / r : vec2(0.0);
  vec2 far = max(center, 1.0 - center) * vec2(ratio, 1.0);
  float R = length(far);

  float edge = 0.35 * lambda;
  float soft = 0.1 * lambda;
  // the front spreads out, slowing down a little, from just before the drop hits until
  // its revealed area is past the farthest corner
  float t = progress;
  float e = mix(t, 1.0 - (1.0 - t) * (1.0 - t), 0.4);
  float front = mix(-0.3 * lambda, R + edge + soft + 0.01, e);
  float s = front - r;

  float calm = 1.0 - smoothstep(0.55, 1.0, t);
  calm *= calm;
  // slope of the water along the radius, normalized to at most about 1
  // (one-sided at the very center)
  float d = 0.02 * lambda;
  float r0 = max(r - d, 0.0);
  float slope = calm * (wave(front - r - d, k, lambda, t) - wave(front - r0, k, lambda, t)) / ((r + d - r0) * k);
  vec2 offset = dir * slope * refraction / vec2(ratio, 1.0);

  vec4 ca = getFromColor(mirror(uv - offset));
  vec4 cb = getToColor(mirror(uv - offset));
  float m = smoothstep(edge - soft, edge + soft, s);
  // mixed premultiplied, so transparent images do not bleed their color
  vec4 c = mix(vec4(ca.rgb * ca.a, ca.a), vec4(cb.rgb * cb.a, cb.a), m);

  float h = calm * wave(s, k, lambda, t);
  float lit = -dot(dir, normalize(vec2(-0.6, 0.8))) * slope;
  float glint = highlight * (0.2 * h + 0.6 * smoothstep(0.2, 0.9, lit) - 0.3 * smoothstep(0.2, 0.9, -lit));
  c.rgb = clamp(c.rgb + glint * c.a, 0.0, c.a);
  return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}
`,
	"ripple": `
// Author: gre
// License: MIT
// Description: Ripples spread from the center while crossfading
// Tags: ripple, wave, blend
// Preview: 0.5
// @param Frequency of the ripples
const float amplitude = 100.0;
// @param Speed of the ripples
const float speed = 50.0;
// @param Point the ripples spread from: (0, 0) is the bottom left, (1, 1) the top right
const vec2 center = vec2(0.5, 0.5);

vec4 transition (vec2 uv) {
  vec2 dir = uv - center;
  float dist = length(dir);
  vec2 offset = dir * (sin(progress * dist * amplitude - progress * speed) + .5) / 30. * progress;
  return mix(
    getFromColor(uv + offset),
    getToColor(uv),
    smoothstep(0.2, 1.0, progress)
  );
}
`,
	"shatter": `
// Author: lbl
// License: MIT
// Description: The outgoing image cracks like a pane of glass from an impact point, then its shards break loose from the impact outward, tumbling in 3D and falling away with gravity to reveal the incoming image behind
// Tags: shatter, fragments, glass, 3d

// @param Impact point where the cracks start, from (0, 0) at the bottom left to (1, 1) at the top right
const vec2 center = vec2(0.5, 0.5);
// @range(3, 8) Approximate number of rows of shards across the height of the frame
const float shards = 6.0;
// @range(0.5, 3) Strength of the gravity: the shards fall faster, and break loose over a longer time
const float gravity = 1.0;
// @param Random seed: another value gives other shards, tumbling another way
const float seed = 0.0;

// distance from the camera to the pane, as a part of the frame's height
const float EYE = 2.5;
// how far the corners of the shards are moved from a regular grid, as a part of a cell
const float JITTER = 0.32;
// width of the anti-aliased edges, the crack lines and the bevels, as a part of the frame's height
const float EDGE = 0.0012;
const float CRACK_WIDTH = 0.0025;
const float BEVEL = 0.006;

vec3 hash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

float cellSize() {
  return 1.0 / clamp(shards, 3.0, 8.0);
}

vec2 seedOffset() {
  return vec2(37.0, 17.0) * floor(seed);
}

vec2 corner(vec2 p) {
  return (p + JITTER * (2.0 * hash32(p + seedOffset()).xy - 1.0)) * cellSize();
}

// signed distance from q to the line a -> b, positive on its left
float side(vec2 q, vec2 a, vec2 b) {
  vec2 d = b - a;
  return (d.x * (q.y - a.y) - d.y * (q.x - a.x)) / length(d);
}

bool diagonalUp(vec2 c) {
  return hash32(c + seedOffset() + 0.5).z > 0.5;
}

// distance from q to the edges of the triangle p0 p1 p2 (counterclockwise), positive inside
float triangleDist(vec2 q, vec2 p0, vec2 p1, vec2 p2) {
  return min(min(side(q, p0, p1), side(q, p1, p2)), side(q, p2, p0));
}

// the shard that contains q on the unbroken pane: (its cell, its triangle, the distance from q to its nearest crack)
vec4 locate(vec2 q) {
  vec2 c = floor(q / cellSize());
  // the cells' sides are not straight: step to the neighbor cell when q is beyond one of them
  vec2 a, b, cc, d;
  for (int i = 0; i < 2; i++) {
    a = corner(c);
    b = corner(c + vec2(1.0, 0.0));
    cc = corner(c + 1.0);
    d = corner(c + vec2(0.0, 1.0));
    c.x += side(q, d, a) < 0.0 ? -1.0 : (side(q, b, cc) < 0.0 ? 1.0 : 0.0);
    a = corner(c);
    b = corner(c + vec2(1.0, 0.0));
    cc = corner(c + 1.0);
    d = corner(c + vec2(0.0, 1.0));
    c.y += side(q, a, b) < 0.0 ? -1.0 : (side(q, cc, d) < 0.0 ? 1.0 : 0.0);
  }
  a = corner(c);
  b = corner(c + vec2(1.0, 0.0));
  cc = corner(c + 1.0);
  d = corner(c + vec2(0.0, 1.0));
  bool up = diagonalUp(c);
  float d0 = up ? triangleDist(q, a, b, cc) : triangleDist(q, a, b, d);
  float d1 = up ? triangleDist(q, a, cc, d) : triangleDist(q, b, cc, d);
  return vec4(c, d1 > d0 ? 1.0 : 0.0, abs(max(d0, d1)));
}

// Rodrigues' rotation of v around the unit axis k
vec3 rotate(vec3 v, vec3 k, float c, float s) {
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

vec2 impact() {
  return clamp(center, 0.0, 1.0) * vec2(ratio, 1.0);
}

float reach() {
  vec2 c = impact();
  return length(max(c, vec2(ratio, 1.0) - c));
}

float fallMargin() {
  return 0.1 + 1.5 * cellSize();
}

// the time a shard breaks loose: the nearer the impact the sooner, and late enough to fall out of the frame by the end
// (dn: its distance to the impact, as a part of the reach)
float releaseTime(vec2 mid, float dn, float h, float g, float margin) {
  float latest = max(0.98 - sqrt(2.0 * (mid.y + margin) / g), 0.04);
  return 0.04 + (latest - 0.04) * (0.8 * pow(dn, 0.8) + 0.2 * h);
}

float flash(vec2 q) {
  float f = sin(3.141592653589793 * clamp(progress / 0.12, 0.0, 1.0));
  vec2 d = q - impact();
  return 0.6 * f * exp(-dot(d, d) / (0.004 + 0.02 * progress));
}

vec4 transition(vec2 uv) {
  float s = cellSize();
  vec2 a = vec2(uv.x * ratio, uv.y);
  vec3 eye = vec3(0.5 * ratio, 0.5, -EYE);
  vec3 ray = vec3(a, 0.0) - eye;
  vec3 light = normalize(vec3(-0.35, 0.55, -1.0));
  vec3 halfway = normalize(light - normalize(ray));
  float g = 12.0 * clamp(gravity, 0.5, 3.0);
  vec2 imp = impact();
  float rch = reach();
  float margin = fallMargin();
  // the cracks run from the impact to the farthest corner, before the last shards break loose
  float crackTime = clamp(0.6 * (0.94 - sqrt(2.0 * (1.0 + margin) / g)), 0.05, 0.22);

  vec4 pane = vec4(0.0);
  float paneDepth = 1e9;
  vec4 here = locate(a);
  vec2 hc = here.xy;
  vec2 ha = corner(hc), hb = corner(hc + vec2(1.0, 0.0)), hcc = corner(hc + 1.0), hd = corner(hc + vec2(0.0, 1.0));
  bool hup = diagonalUp(hc);
  vec2 hcenter = here.z < 0.5 ? (hup ? ha + hb + hcc : ha + hb + hd) : (hup ? ha + hcc + hd : hb + hcc + hd);
  vec3 hh = hash32(hc + vec2(0.31, 0.57) * (here.z + 1.0) + seedOffset());
  hcenter /= 3.0;
  if (progress < releaseTime(hcenter, clamp(length(hcenter - imp) / rch, 0.0, 1.0), hh.x, g, margin)) {
    vec4 col = getFromColor(uv);
    float crack = clamp((progress - crackTime * length(a - imp) / rch) / 0.03, 0.0, 1.0);
    // cracked shards settle at slightly different angles (no change while flat: dot(n, light) = -light.z)
    float tilt = 0.06 * crack * (hh.x - 0.5);
    vec3 n = rotate(vec3(0.0, 0.0, -1.0), normalize(vec3(hh.yz - 0.5, 0.0) + 1e-4), cos(tilt), sin(tilt));
    col.rgb *= 1.0 + 1.2 * (dot(n, light) + light.z);
    col.rgb += crack * 0.35 * pow(max(dot(n, halfway), 0.0), 400.0) * col.a;
    float line = crack * (1.0 - smoothstep(0.0, CRACK_WIDTH, here.w));
    col.rgb = mix(col.rgb, vec3(0.95, 0.98, 1.0) * col.a, 0.85 * line);
    pane = col;
    paneDepth = 1.0;
  }

  // the two nearest loose shards: depth along the ray, color, coverage
  float t1 = 1e9, t2 = 1e9;
  vec4 c1 = vec4(0.0), c2 = vec4(0.0);
  float a1 = 0.0, a2 = 0.0;
  float shadow = 0.0;

  // the shards that broke loose, searched in the cells around and above the pixel since they fall,
  // looking a bit toward the impact and the middle since they drift away and grow toward the camera
  vec2 look = a - 0.06 * progress * (a - imp) / rch - (a - eye.xy) * 0.06 * progress;
  vec2 g0 = floor(look / s) - 1.0;
  float rows = ceil(1.0 / s);
  float j0 = max(g0.y, -1.0);
  // a shard from above had no time to fall down to here
  float highest = g0.y + min(10.5, 4.0 + (0.5 * g * progress * progress + 0.25 * progress) / s);
  float raySq = dot(ray, ray);
  for (int ci = 0; ci < 3; ci++) {
    vec2 cd = corner(vec2(g0.x + float(ci), j0)), ccc = corner(vec2(g0.x + float(ci) + 1.0, j0));
    for (int ri = 0; ri < 11; ri++) {
      vec2 c = vec2(g0.x + float(ci), j0 + float(ri));
      if (c.y > rows || c.y > highest) break;
      vec2 ca = cd, cb = ccc;
      cd = corner(c + vec2(0.0, 1.0));
      ccc = corner(c + 1.0);
      bool up = diagonalUp(c);
      for (int k = 0; k < 2; k++) {
        vec2 p0 = (k == 1 && !up) ? cb : ca;
        vec2 p1 = k == 0 ? cb : ccc;
        vec2 p2 = (k == 0 && up) ? ccc : cd;
        vec2 mid = (p0 + p1 + p2) / 3.0;
        vec3 h1 = hash32(c + vec2(0.31, 0.57) * float(k + 1) + seedOffset());
        vec2 away = mid - imp;
        float dist = length(away);
        float dn = clamp(dist / rch, 0.0, 1.0);
        float e = progress - releaseTime(mid, dn, h1.x, g, margin);
        if (e <= 0.0) continue;
        vec2 d0 = p0 - mid, d1 = p1 - mid, d2 = p2 - mid;
        float size2 = max(dot(d0, d0), max(dot(d1, d1), dot(d2, d2)));
        // it fell too far or not enough to be met from here, whatever its own speed and the slants of the rays
        if (abs(mid.y - 0.5 * g * e * e - a.y) > 1.25 * sqrt(size2) + 0.36 * e) continue;
        float near = 1.0 - dn;
        vec3 vel = vec3(away / max(dist, 1e-3) * (0.03 + 0.08 * h1.y) * (0.4 + near), -(0.05 + 0.2 * near * h1.z));
        vec3 pos = vec3(mid, 0.0) + vel * e - vec3(0.0, 0.5 * g * e * e, 0.0);
        if (pos.y + 1.5 * s < -0.05) continue;
        // neither the eye nor the light can reach the shard from here
        vec3 missed = cross(pos - eye, ray);
        vec3 unlit = cross(pos - vec3(a, 0.0), light);
        bool seen = dot(missed, missed) < size2 * raySq;
        bool lit = dot(unlit, unlit) < size2;
        if (!seen && !lit) continue;
        vec3 h2 = hash32(c + vec2(0.73, 0.19) * float(k + 1) + seedOffset());
        vec3 axis = normalize(vec3(h2.x - 0.5, h2.y - 0.5, 0.3 * (h2.z - 0.5)) + 1e-4);
        float angle = (3.0 + 5.0 * h2.z) * (h2.x < 0.5 ? -1.0 : 1.0) * e;
        float cs = cos(angle), sn = sin(angle);
        vec3 n = rotate(vec3(0.0, 0.0, -1.0), axis, cs, sn);
        float rel = smoothstep(0.0, 0.04, e);

        float den = dot(ray, n);
        float t = dot(pos - eye, n) / (abs(den) > 1e-4 ? den : 1e-4);
        if (seen && t > 0.0 && t < t2 && t < paneDepth) {
          vec2 q = mid + rotate(eye + t * ray - pos, axis, cs, -sn).xy;
          float border = min(min(q.x, ratio - q.x), min(q.y, 1.0 - q.y));
          float inside = triangleDist(q, p0, p1, p2);
          float ed = min(inside, border);
          if (ed > 0.0) {
            vec3 nf = den > 0.0 ? -n : n;
            vec4 col = getFromColor(vec2(q.x / ratio, q.y));
            col.rgb *= mix(1.0, clamp(dot(nf, light) / -light.z, 0.45, 1.1), rel);
            float glint = max(dot(nf, halfway), 0.0);
            col.rgb += rel * 0.3 * pow(glint, 60.0) * col.a;
            float line = 0.85 * (1.0 - smoothstep(0.0, CRACK_WIDTH, inside)) * (1.0 - rel);
            float bevel = 0.8 * rel * (1.0 - smoothstep(0.0, BEVEL, ed)) * (0.3 + 0.7 * pow(glint, 6.0));
            col.rgb = mix(col.rgb, vec3(0.92, 0.97, 0.97) * col.a, max(line, bevel));
            float cover = mix(1.0, smoothstep(0.0, 2.0 * EDGE, ed), rel);
            if (t < t1) {
              t2 = t1; c2 = c1; a2 = a1;
              t1 = t; c1 = col; a1 = cover;
            } else {
              t2 = t; c2 = col; a2 = cover;
            }
          }
        }

        float lden = dot(light, n);
        float ts = dot(pos - vec3(a, 0.0), n) / (abs(lden) > 1e-4 ? lden : 1e-4);
        if (lit && ts > 0.0) {
          vec2 qs = mid + rotate(vec3(a, 0.0) + ts * light - pos, axis, cs, -sn).xy;
          float eds = min(triangleDist(qs, p0, p1, p2), min(min(qs.x, ratio - qs.x), min(qs.y, 1.0 - qs.y)));
          if (eds > 0.0) {
            shadow = max(shadow, rel * smoothstep(0.0, 0.004 + 0.08 * ts, eds) * 0.45 * (1.0 - smoothstep(0.1, 0.9, ts)));
          }
        }
      }
    }
  }

  // the incoming image behind, then the pane still in place, then the loose shards in front
  vec4 back = getToColor(uv);
  back.rgb *= 1.0 - shadow;
  pane.rgb *= 1.0 - shadow;
  if (paneDepth == 1.0) back = pane;
  vec4 color = c1 * a1 + c2 * min(a2, 1.0 - a1) + back * max(1.0 - a1 - a2, 0.0);
  color.rgb += flash(a) * color.a;
  return color;
}
`,
} as const;
