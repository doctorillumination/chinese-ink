import * as THREE from '../vendor/three.module.js';

export const inkNoise = `
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1,0)), f.x),
             mix(hash21(i + vec2(0,1)), hash21(i + vec2(1,1)), f.x), f.y);
}
float fbm2(vec2 p) {
  return .57 * noise2(p) + .28 * noise2(p * 2.07 + 8.3) + .15 * noise2(p * 4.17 - 5.1);
}
`;

const INK_VARIANTS = Object.freeze([
  { name: 'Deep ink', family: 'dense', style: 2, load: 1.00, finGain: .95, details: .12 },
  { name: 'Pale contour', family: 'contour', style: 0, load: .95, finGain: .62, details: .07 },
  { name: 'Blotched wash', family: 'mottled', style: 1, load: 1.00, finGain: .80, details: .10 },
  { name: 'Silver contour', family: 'contour', style: 0, load: .78, finGain: .68, details: .065 },
  { name: 'Pooled ink', family: 'mottled', style: 1, load: 1.08, finGain: .78, details: .10 },
  { name: 'Charcoal wash', family: 'dense', style: 2, load: .79, finGain: .88, details: .10 },
  { name: 'Paper contour', family: 'contour', style: 0, load: .87, finGain: .60, details: .065 },
  { name: 'Scattered ink', family: 'mottled', style: 1, load: .94, finGain: .80, details: .10 },
  { name: 'Smoke wash', family: 'dense', style: 2, load: .89, finGain: .90, details: .11 },
].map(Object.freeze));

export const inkVariantForFish = (seed) => INK_VARIANTS[Math.abs(seed) % INK_VARIANTS.length];

// A narrow ribbon on each flank carries dilute pigment back from the shoulder.
// Advect the strands by distance travelled so they settle when a fish hovers.
export function createFlankWash(seed, body) {
  const variant = inkVariantForFish(seed);
  return new THREE.ShaderMaterial({
    uniforms: {
      uSeed: body.uniforms.uSeed, uDepth: body.uniforms.uDepth, uSubmerge: body.uniforms.uSubmerge,
      uFlow: body.uniforms.uFlow, uStrength: { value: variant.load * [.63, .86, 1.1][variant.style] },
    },
    vertexShader: `
      attribute vec3 aInk;
      varying vec3 vInk;
      void main() {
        vInk = aInk;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      uniform vec2 uFlow;
      uniform float uSeed, uDepth, uSubmerge, uStrength;
      varying vec3 vInk;
      ${inkNoise}
      void main() {
        float s = vInk.x, t = vInk.y;
        float seed = uSeed + sign(vInk.z) * 4.1;
        float slip = s - uFlow.y * .61;
        float pull = noise2(vec2(slip * 5.7, seed)) - .5;
        float wet = fbm2(vec2(slip * 9., t * 2.8) + seed);
        float fibres = fbm2(vec2(slip * 6.5, (t - .24 * pull) * 10.) + seed);
        float edge = .39 + .39 * wet + .41 * (fibres - .5) + .36 * pull;
        float weight = 1. - smoothstep(edge - .32, edge + .19, t);
        float strands = smoothstep(.54, .75, fibres) * (1. - smoothstep(.32, .97, t));
        float lengthwise = smoothstep(.23, .38, s) * (1. - smoothstep(.63, 1., s));
        float pigment = (.105 + .25 * wet + .22 * strands) * uStrength * uSubmerge;
        float alpha = lengthwise * uFlow.x * (.73 * weight + .33 * strands) * (.35 + .65 * wet);
        gl_FragColor = vec4(pigment, 1., uDepth, alpha * smoothstep(0., 1., abs(vInk.z)));
      }
    `,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
  });
}

const finWash = `
  void main() {
    float u = vInk.x, v = vInk.y;
    bool tail = vInk.z > 1.5;
    float seed = uSeed + 3.7 * vInk.z;
    float beat = sin(uMotion.x * (tail ? 1. : .63) - v * 1.65 - u * 1.2 + (tail ? -5.8 : vInk.z * .3));
    float wet = .5 + .5 * beat;
    // Pull small groups of bristles out of one loaded brush, from root to tip.
    float sweep = u + .026 * v * beat + .05 * v * (noise2(vec2(u * 6., seed)) - .5);
    float fan = fbm2(vec2(sweep * 12., v * 1.8) + seed);
    float pool = fbm2(vec2(sweep * 4., v * 3.2) + seed + fan * .45);
    float fibres = noise2(vec2(sweep * 34., v * 3.) + seed);
    float side = abs(2. * u - 1.);
    float tip = .79 + .26 * (pool - .5) + .20 * (fan - .5) + .10 * wet;
    if (tail) tip += .085 * side - .065 * (1. - side);
    float end = 1. - smoothstep(tip - .20, min(.999, tip + .12), v);
    float edge = 1. - smoothstep(.73 + .15 * pool, 1., side);
    float lobe = tail ? smoothstep(.01, .34, side + .22 * (pool - .5)) : 1.;
    float split = mix(1., lobe, smoothstep(.29, .82, v));
    float root = 1. - smoothstep(.04, .69, v);
    float line = smoothstep(.47, .8, fan) * (.55 + fibres);
    float ink = .078 + pool * .15 + line * .25 + root * .14;
    ink += .14 * smoothstep(.60, .81, pool) * (1. - root);
    ink *= (tail ? 1.21 : .88) * (.84 + wet * .32);
    float alpha = edge * end * split * (.57 + .27 * root + (fan - .5) * .38);
    gl_FragColor = vec4(ink * uLoad * uSubmerge, 1., uDepth, alpha * uOpacity);
  }
`;

const bodyWash = `
  varying float vBend;
  // A drop leaves a dark centre, a diluted skirt and a broken tide line.
  float blot(vec2 p, vec2 centre, vec2 size, float seed, float moisture) {
    vec2 q = (p - centre) / size;
    float broken = fbm2(q * 2.3 + seed);
    float r = length(q) + (broken - .5) * .94 + (noise2(q * 9. + seed) - .5) * .12;
    float spread = .25 + .22 * moisture;
    float pool = 1. - smoothstep(.48, .92, r);
    float fringe = 1. - smoothstep(.76, .95 + spread, r);
    float tide = 1. - smoothstep(.015, .15, abs(r - .78 - .58 * spread));
    return .76 * pool + .22 * fringe + .16 * tide * smoothstep(.38, .63, broken);
  }
  void main() {
    float s = vInk.x, x = vInk.y;
    float effort = uMotion.y;
    float sweep = sin(uMotion.x - s * 5.8);
    float pressure = vBend * x;
    float breath = sin(uMotion.z * .83 + uSeed - s * 4.);
    float wet = clamp(.43 + .41 * pressure + .18 * breath + .24 * effort, 0., 1.);
    // All the large marks belong to one animal. Only their wet fringes travel.
    vec2 p = vec2(s * 6.3, x * 1.12) + uSeed;
    float tooth = fbm2(p * vec2(5.5, 6.5));
    float cloud = fbm2(p + .63 * tooth);
    float load = smoothstep(.27, .71, cloud + .10 * (wet - .5));
    float bend = .23 * (noise2(vec2(s * 4.8, uSeed)) - .5);
    float drag = smoothstep(.15, .95, s) * (.19 * vBend + .09 * sweep * effort);
    float ribbon = x - bend - drag + .12 * (tooth - .5);
    float hairs = fbm2(vec2(s * 7.5, ribbon * 11.) + uSeed);
    float dry = smoothstep(.49, .76, hairs + .18 * (cloud - .5));
    float taper = smoothstep(.06, .26, s) * (1. - smoothstep(.74, 1., s));
    float reserve = 1. - smoothstep(.04, .23 + .24 * load, abs(ribbon + .28));
    reserve *= taper * (.43 + .56 * dry);
    float stroke = 1. - smoothstep(.04, .14 + .23 * load, abs(ribbon - .36));
    stroke *= taper * (.34 + .66 * load);
    float head = 1. - smoothstep(.025, .245 + .21 * (cloud - .5), s);
    float cheek = 1. - smoothstep(.02, .09, abs(s - .14 + .08 * x * x));
    // Leave intermittent, asymmetric margins, especially on the pale fish.
    float edge = max(abs(x), 1. - s * 11.);
    float aft = smoothstep(.18, .37, s);
    float pull = noise2(vec2((s - .61 * uFlow.y) * 5.7, uSeed + sign(x) * 4.1));
    float breakUp = fbm2(vec2(s * 13., x * 1.4) + uSeed * 2.);
    breakUp += (pull - .5) * uFlow.x * aft * .31;
    float inkLine = smoothstep(.14, .74, breakUp + .24 * pressure);
    float width = .055 + .26 * inkLine + .10 * wet;
    float rim = smoothstep(.97 - width, 1., edge + .16 * (tooth - .5));
    float pool = rim * (.19 + .81 * inkLine) * (.63 + .74 * wet);
    float density;
    if (uStyle < .5) {
      density = .005 + .031 * load + .020 * stroke + .033 * head;
      density += .34 * pool + .074 * cheek * smoothstep(.35, .87, abs(x));
      density *= 1. - .78 * reserve;
    } else {
      vec2 skin = vec2(s, x - drag * .46);
      vec2 a = vec2(.14 + hash21(vec2(uSeed, 4.)) * .20, -.64 + hash21(vec2(uSeed, 7.)) * 1.23);
      vec2 b = vec2(.42 + hash21(vec2(uSeed, 9.)) * .19, -.58 + hash21(vec2(uSeed, 3.)) * 1.1);
      vec2 c = vec2(.68 + hash21(vec2(uSeed, 6.)) * .13, -.48 + hash21(vec2(uSeed, 2.)) * .96);
      float marks = blot(skin, a, vec2(.13, .78), uSeed, wet);
      marks += blot(skin, b, vec2(.16, .69), uSeed + 14., wet) * .95;
      marks += blot(skin, c, vec2(.09, .51), uSeed + 27., wet) * .69;
      if (uStyle < 1.5) {
        density = .023 + .104 * load + .072 * head + .19 * pool + .065 * stroke;
        density += min(marks, 1.) * (.47 + .42 * load);
        density *= 1. - .63 * reserve;
      } else {
        density = .086 + .32 * load + .22 * head + .19 * pool + .20 * stroke;
        density += marks * .34 + .11 * smoothstep(.48, .63, tooth);
        density *= 1. - .71 * reserve;
      }
    }
    density *= 1. + .38 * pressure + .30 * (tooth - .5) - .21 * dry * taper;
    density *= mix(1., .47, smoothstep(.67, 1., s));
    density *= mix(1., .61 + cloud * .73, uDepth);
    // Opaque body pixels store the shoulder mask in the unused alpha channel.
    gl_FragColor = vec4(clamp(density * uLoad * uSubmerge, 0., 1.), 1., uDepth, uOpacity < 1. ? uOpacity : aft);
  }
`;

export function createInkMaterial(seed, fin = false) {
  const variant = inkVariantForFish(seed);
  return new THREE.ShaderMaterial({
    uniforms: {
      uSeed: { value: seed * 13.71 + 2.8 },
      uOpacity: { value: 1 },
      uLoad: { value: variant.load * (fin ? variant.finGain : 1) },
      uStyle: { value: variant.style },
      uSubmerge: { value: .9 },
      uDepth: { value: 0 },
      uMotion: { value: new THREE.Vector3() },
      uFlow: { value: new THREE.Vector2() },
    },
    vertexShader: `
      attribute vec3 aInk;
      varying vec3 vInk;
      ${fin ? '' : 'attribute float aBend; varying float vBend;'}
      void main() {
        vInk = aInk;
        ${fin ? '' : 'vBend = aBend;'}
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    // The compositor reads pigment, coverage and optical depth in RGB.
    fragmentShader: `
      uniform float uSeed, uOpacity, uLoad, uSubmerge, uStyle, uDepth;
      uniform vec3 uMotion;
      uniform vec2 uFlow;
      varying vec3 vInk;
      ${inkNoise}
      ${fin ? finWash : bodyWash}
    `,
    side: fin ? THREE.DoubleSide : THREE.FrontSide,
    transparent: fin,
    depthWrite: !fin,
    forceSinglePass: fin,
    toneMapped: false,
  });
}
