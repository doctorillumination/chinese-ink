import * as THREE from '../vendor/three.module.js';
import { inkNoise } from './ink-material.mjs';
import { InkGarden } from './ink-garden.mjs';
import { WaterSurface, rippleGLSL } from './water.mjs';

const quadVertex = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

export class InkRenderer {
  constructor(renderer) {
    this.renderer = renderer;
    this.params = { strength: 1.0, bleed: 0.85, paper: .91, water: 0.65, depth: .8, rippleInk: .75, surfaceLight: .7 };
    this.garden = new InkGarden();
    this.gardenTarget = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.gardenTarget.samples = Math.min(2, renderer.capabilities.maxSamples);
    this.precision = '8-bit';
    this.paperTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.fishTarget = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
    this.fishTarget.samples = Math.min(2, renderer.capabilities.maxSamples);
    this.softTargets = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false }));
    this.blurMaterial = new THREE.ShaderMaterial({
      uniforms: { uSource: { value: null }, uDirection: { value: new THREE.Vector2() } },
      vertexShader: quadVertex,
      fragmentShader: `
        uniform sampler2D uSource;
        uniform vec2 uDirection;
        varying vec2 vUv;
        void main() {
          vec4 ink = texture2D(uSource, vUv) * .227027;
          ink += (texture2D(uSource, vUv + uDirection * 1.384615)
                + texture2D(uSource, vUv - uDirection * 1.384615)) * .316216;
          ink += (texture2D(uSource, vUv + uDirection * 3.230769)
                + texture2D(uSource, vUv - uDirection * 3.230769)) * .070270;
          gl_FragColor = ink;
        }
      `,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.water = new WaterSurface();
    this.ripples = this.water.ripples;
    // The paper stays still beneath the pond. Bake its grain and the direction
    // and absorbency of its fibres once at each canvas resolution.
    this.paperMaterial = new THREE.ShaderMaterial({
      uniforms: { uRatio: { value: 1 } },
      vertexShader: quadVertex,
      fragmentShader: `
        uniform float uRatio;
        ${inkNoise}
        float paperFibre(vec2 p, float seed) {
          vec2 cell = floor(p), local = fract(p);
          float sampleSeed = hash21(cell + seed);
          float angle = hash21(cell.yx + seed * 3.7) * 6.28318;
          vec2 axis = vec2(cos(angle), sin(angle));
          vec2 center = .28 + vec2(hash21(cell + seed + 8.), hash21(cell + seed + 17.)) * .44;
          vec2 d = local - center;
          float along = dot(d, axis), across = dot(d, vec2(-axis.y, axis.x));
          across -= sin(along * 13. + sampleSeed * 6.) * .015;
          float halfLength = .07 + sampleSeed * .14;
          float distance = length(vec2(max(0., abs(along) - halfLength), across));
          float strand = 1. - smoothstep(.009, .045, distance);
          return strand * (sampleSeed - .45) * smoothstep(.28, .62, hash21(cell + seed + 27.));
        }
        void main() {
          vec2 p = gl_FragCoord.xy / uRatio;
          float cotton = fbm2(p * vec2(.18, .15));
          float tooth = noise2(p * .76);
          float broad = fbm2(p * .005);
          float pulp = fbm2(p * .023 + vec2(broad * 2., cotton * .52));
          float threads = paperFibre(p / 15., 6.) + paperFibre(p / 7., 31.) * .55;
          float grain = .5 + (cotton - .5) * .34 + (tooth - .5) * .16
                      + (pulp - .5) * .33 + (broad - .5) * .28 + threads * .50;
          vec2 fibre = vec2(fbm2(p * .13), fbm2(p.yx * .15 + 13.));
          fibre += .22 * (vec2(tooth, cotton) - .5);
          float wet = fbm2(p * .047 + fibre * .7) * .74 + pulp * .26;
          gl_FragColor = vec4(grain, wet, fibre);
        }
      `,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.displayMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uFish: { value: this.fishTarget.texture }, uSoft: { value: this.softTargets[1].texture }, uSheet: { value: this.paperTarget.texture },
        uGarden: { value: this.gardenTarget.texture }, uTime: { value: 0 }, uWater: { value: .65 },
        uRippleInk: { value: .75 },
        uSurfaceLight: { value: .7 },
        uResolution: { value: new THREE.Vector2(1, 1) }, uRatio: { value: 1 },
        uInverseProjection: { value: new THREE.Matrix4() }, uCameraWorld: { value: new THREE.Matrix4() },
        uStrength: { value: 1 }, uBleed: { value: .65 }, uPaper: { value: .65 },
        uRipples: { value: this.ripples },
        uRippleShapes: { value: this.water.shapes },
        uRippleLives: { value: this.water.lives },
      },
      vertexShader: quadVertex,
      fragmentShader: `
        uniform sampler2D uFish, uSoft, uSheet, uGarden;
        uniform vec2 uResolution;
        uniform mat4 uInverseProjection, uCameraWorld;
        uniform float uRatio, uStrength, uBleed, uPaper;
        uniform float uTime, uWater, uRippleInk, uSurfaceLight;
        varying vec2 vUv;
        ${inkNoise}
        ${rippleGLSL}
        void main() {
          vec2 pixel = 1. / uResolution;
          vec4 sheet = texture2D(uSheet, vUv);
          float grain = sheet.r - .5;
          vec3 paper = vec3(.966, .964, .955) + grain * .118 * uPaper;
          vec4 nearView = uInverseProjection * vec4(vUv * 2. - 1., -1., 1.);
          vec3 origin = (uCameraWorld * vec4(nearView.xyz, 1.)).xyz;
          vec3 ray = normalize((uCameraWorld * vec4(0., 0., -1., 0.)).xyz);
          float denominator = abs(ray.y) < .05 ? -.05 : ray.y;
          vec3 world = origin - ray * origin.y / denominator;
          vec2 surface = world.xz;
          vec2 slope = vec2(.80, .60) * cos(dot(surface, vec2(1.76, 1.32)) - uTime * .83) * .52;
          slope += vec2(-.44, .90) * cos(dot(surface, vec2(-1.43, 2.92)) + uTime * .64 + 1.7) * .30;
          slope += vec2(.95, -.31) * sin(dot(surface, vec2(3.23, -1.05)) - uTime * .41 + 3.1) * .13;
          vec2 ringA = surface - vec2(-6., -4.5), ringB = surface - vec2(6.5, 5.);
          float lapA = cos(length(ringA) * 3.6 - uTime * .90);
          float lapB = sin(length(ringB) * 3.1 - uTime * .73 + 1.4);
          slope += ringA / max(length(ringA), .05) * lapA * .19;
          slope += ringB / max(length(ringB), .05) * lapB * .13;
          float surfaceRelief = dot(slope, vec2(-.55, -.835)) * .018;
          surfaceRelief += sin(dot(surface, vec2(.33, .19)) - uTime * .14) * .004;
          vec4 ripple = waterRipple(surface);
          slope += ripple.xy * 2.4;
          vec2 unit = pixel * min(uRatio, uResolution.y / 690.);
          vec2 fibre = sheet.ba - .5;
          float wet = smoothstep(.29, .71, sheet.g + dot(slope, vec2(.06, -.075)));
          vec4 metadata = texture2D(uSoft, vUv);
          float depth = clamp(metadata.b / max(metadata.g, .001), 0., 1.);
          // The clear leading edge receives refraction but no spreading wash.
          float bleed = smoothstep(.32, .90, metadata.a / max(metadata.g, .05));
          vec2 uv = vUv + fibre * unit * uBleed * (1.15 + bleed * (1. + 1.55 * wet));
          vec3 deflection = vec3(slope.x, 0., slope.y);
          vec2 screenSlope = vec2(dot(deflection, uCameraWorld[0].xyz), dot(deflection, uCameraWorld[1].xyz));
          // Deeper ink moves further beneath the same surface wave.
          uv += screenSlope * unit * uWater * (1.8 + depth * 7.5);
          vec3 coreInk = texture2D(uFish, uv).rgb;
          // The leading edge softens inwards only. Further back, feather
          // the ends of the wet strokes carried along the spine.
          vec2 seep = unit * (fibre * (3. + wet * 5.) + screenSlope * .77);
          vec4 wash = texture2D(uSoft, uv + seep * .76);
          float aft = smoothstep(.45, .91, wash.a / max(wash.g, .035));
          float definition = smoothstep(.01, .55, coreInk.g);
          float soften = .11 + wet * .15 + depth * .23;
          float blend = mix(definition, 1., aft) * soften + aft * (.06 + .10 * wet);
          float pigment = mix(coreInk.r, wash.r, blend * uBleed);
          pigment += aft * max(0., wash.r - coreInk.r) * (.08 + .36 * wet) * uBleed;
          // Break the wash where a crest lifts the pigment. No previous frame
          // is retained, even at the fastest part of a tail beat.
          pigment *= (1. - depth * .46) * (1. + uWater * (.06 * lapA + .045 * lapB));
          pigment *= 1. - min(.29, ripple.w * 4.1);
          pigment += ripple.z * uRippleInk * (.55 + .86 * wet);
          vec2 garden = texture2D(uGarden, vUv + fibre * unit * 1.26).rg;
          vec2 wick = texture2D(uGarden, vUv + seep * 1.3).rg;
          vec2 leaves = mix(garden, wick, .13 + wet * .24);
          pigment = pigment * (1. - leaves.g) + leaves.r;
          pigment += max(0., wick.r - garden.r) * .15 * wet;
          pigment *= 1. + grain * uPaper * .53;
          vec3 absorption = mix(vec3(3.95, 3.52, 3.05), vec3(4.34, 4.08, 3.68), smoothstep(.12, .67, pigment));
          vec3 colour = paper * exp(-pigment * uStrength * absorption);
          colour *= 1. + surfaceRelief * uSurfaceLight * uWater;
          colour += vec3(ripple.w) * uSurfaceLight * (.35 + uRippleInk * .65) * (1. - garden.g * .85);
          gl_FragColor = vec4(colour, 1.);
        }
      `,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.paperMaterial);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  ripple(x, z, time, strength = 1) {
    return this.water.add(x, z, time, strength);
  }

  resize(width, height, ratio) {
    this.fishTarget.setSize(Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio)));
    this.paperTarget.setSize(this.fishTarget.width, this.fishTarget.height);
    this.paperMaterial.uniforms.uRatio.value = ratio;
    const previous = this.renderer.getRenderTarget();
    this.quad.material = this.paperMaterial;
    this.renderer.setRenderTarget(this.paperTarget);
    this.renderer.render(this.quadScene, this.quadCamera);
    this.renderer.setRenderTarget(previous);
    this.gardenTarget.setSize(this.fishTarget.width, this.fishTarget.height);
    for (const target of this.softTargets) target.setSize(Math.max(1, Math.round(width * ratio / 2)), Math.max(1, Math.round(height * ratio / 2)));
    this.displayMaterial.uniforms.uResolution.value.set(this.fishTarget.width, this.fishTarget.height);
    this.displayMaterial.uniforms.uRatio.value = ratio;
  }

  render(scene, camera, school) {
    const renderer = this.renderer;
    this.water.emitFish(school.fish, school.time, this.params.depth);
    this.water.emitBites(school.food.bites, school.time);
    this.water.update(school.time);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.fishTarget);
    renderer.clear();
    this.garden.update(camera, school.time, this.ripples);
    this.garden.updateFood(school.food.visible(school.time), school.time);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.garden.submergedScene, camera);
    renderer.render(scene, camera);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(this.gardenTarget);
    renderer.clear();
    renderer.render(this.garden.scene, camera);
    const blur = this.blurMaterial.uniforms;
    const radius = (.26 + this.params.bleed * .66 + this.params.depth * .38) * Math.min(renderer.getPixelRatio(), this.fishTarget.height / 690);
    this.quad.material = this.blurMaterial;
    blur.uSource.value = this.fishTarget.texture;
    blur.uDirection.value.set(radius / this.softTargets[0].width, 0);
    renderer.setRenderTarget(this.softTargets[0]);
    renderer.render(this.quadScene, this.quadCamera);
    blur.uSource.value = this.softTargets[0].texture;
    blur.uDirection.value.set(0, radius / this.softTargets[1].height);
    renderer.setRenderTarget(this.softTargets[1]);
    renderer.render(this.quadScene, this.quadCamera);
    const u = this.displayMaterial.uniforms;
    u.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    u.uCameraWorld.value.copy(camera.matrixWorld);
    u.uStrength.value = this.params.strength;
    u.uBleed.value = this.params.bleed;
    u.uPaper.value = this.params.paper;
    u.uTime.value = school.time;
    u.uWater.value = this.params.water;
    u.uRippleInk.value = this.params.rippleInk;
    u.uSurfaceLight.value = this.params.surfaceLight;
    this.quad.material = this.displayMaterial;
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCamera);
  }
}
