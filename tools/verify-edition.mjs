import { writeFile, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.js';
import { SchoolSimulation } from '../src/school.mjs';
import { SchoolSimulation as PreviousSchool } from '../archive/v0.17-paper-water/src/school.mjs';
import { ProceduralFish } from '../src/fish.mjs';
import { ProceduralFish as PreviousFish } from '../archive/v0.17-paper-water/src/fish.mjs';
import { WaterSurface } from '../src/water.mjs';
import { biteAmount } from '../src/bite-feedback.mjs';
import { FIXED_STEP } from '../src/simulation.mjs';

const report = { edition: '0.18', date: '2026-12-12', preservedSources: [], motion: {}, geometry: {}, feedback: {} };
for (const name of ['simulation.mjs', 'simulation-math.mjs', 'school.mjs', 'pond-life.mjs', 'rhythm.mjs', 'bite-feedback.mjs', 'style.css', 'shell.html']) {
  assert.equal(await readFile(new URL('../src/' + name, import.meta.url), 'utf8'), await readFile(new URL('../archive/v0.17-paper-water/src/' + name, import.meta.url), 'utf8'));
  report.preservedSources.push(name);
}
const previousApp = await readFile(new URL('../archive/v0.17-paper-water/src/app.mjs', import.meta.url), 'utf8');
assert.equal(await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8'), previousApp.replace("version: '0.17'", "version: '0.18'"));
report.shell = { cameraAndControlsPreserved: true };
const waterLogic = (source) => source.split('export const rippleGLSL')[0];
assert.equal(waterLogic(await readFile(new URL('../src/water.mjs', import.meta.url), 'utf8')),
  waterLogic(await readFile(new URL('../archive/v0.17-paper-water/src/water.mjs', import.meta.url), 'utf8')));
report.water = { rippleMotionAndDepthPreserved: true };
const school = new SchoolSimulation(), previous = new PreviousSchool(), water = new WaterSurface();
const model = new ProceduralFish(new THREE.Scene(), school.fish[3], 'pond');
const oldModel = new PreviousFish(new THREE.Scene(), previous.fish[3], 'pond');
for (const fish of [model, oldModel]) { fish.setStyle('ink'); fish.setInspection({ spine: false, translucent: false, wireframe: false }); }
let poses = 0, finDelta = 0, maxBend = 0;
let motionDeviation = 0, geometryDeviation = 0, compared = 0, maxOpening = 0, activeFrames = 0;
for (let i = 0; i < 40 / FIXED_STEP; i++) {
  if (i === 360) { school.feed(0, 0); previous.feed(0, 0); water.add(0, 0, school.time); }
  school.step(); previous.step();
  for (let f = 0; f < school.fish.length; f++) for (const key of ['x', 'y', 'z', 'yaw', 'phase', 'speed', 'omega', 'effort', 'finVelocityX', 'finVelocityZ']) motionDeviation = Math.max(motionDeviation, Math.abs(school.fish[f][key] - previous.fish[f][key]));
  if (i % 2) continue;
  water.emitFish(school.fish, school.time); water.emitBites(school.food.bites, school.time); water.update(school.time);
  model.biteAmount = biteAmount(school.food.bites, model.sim.id, school.time);
  maxOpening = Math.max(maxOpening, model.biteAmount); activeFrames += model.biteAmount > 0 ? 1 : 0;
  if (i % 120 && !model.biteAmount) continue;
  oldModel.biteAmount = biteAmount(previous.food.bites, oldModel.sim.id, previous.time);
  model.update(); oldModel.update(); poses++;
  maxBend = Math.max(maxBend, ...model.geometry.attributes.aBend.array.map(Math.abs));
  function compare(current, old, changedTip = false) {
    const a = current.attributes.position.array, b = old.attributes.position.array;
    assert.equal(a.length, b.length);
    for (let j = 0; j < a.length; j++) {
      const delta = Math.abs(a[j] - b[j]);
      if (changedTip && Math.floor(j / 3) % (changedTip.nv + 1) !== 0) {
        finDelta = Math.max(finDelta, delta);
      } else {
        geometryDeviation = Math.max(geometryDeviation, delta);
        compared++;
      }
    }
  }
  compare(model.geometry, oldModel.geometry);
  compare(model.mouth.geometry, oldModel.mouth.geometry);
  model.gills.forEach(({ line }, j) => compare(line.geometry, oldModel.gills[j].line.geometry));
  model.fins.forEach((fin, j) => compare(fin.geometry, oldModel.fins[j].geometry,
    ['tail', 'paired'].includes(fin.spec.type) ? fin : false));
}
assert.ok(maxBend > .3 && maxBend <= 1);
assert.ok(finDelta > .1 && finDelta < .7);
assert.equal(motionDeviation, 0); assert.deepEqual(school.food.bites, previous.food.bites);
assert.equal(geometryDeviation, 0); assert.equal(school.food.eaten, 3); assert.equal(water.biteCount, 3);
assert.ok(maxOpening > .98 && activeFrames > 30);
report.motion = { seconds: 40, fish: 12, includesFeeding: true, maximumDeviation: motionDeviation, biteEventsUnchanged: true };
report.geometry = { poses, includesBites: true, comparedValues: compared,
  bodyMouthGillsAndFinRootsDeviation: geometryDeviation, largestFinChange: finDelta, maxBend };
report.feedback = { foodEaten: school.food.eaten, biteRipples: water.biteCount, maximumMouthOpening: maxOpening, activeFramesAt60Hz: activeFrames, openingDurationSeconds: .45, rippleLifetimeSeconds: 1.9, rippleStrength: .30, rippleSpeedMultiplier: .22, clickRippleCount: water.count, biteEvents: school.food.bites };
model.dispose(); oldModel.dispose();
await writeFile(new URL('../verification/edition-18-living-ink.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ...report, feedback: { ...report.feedback, biteEvents: report.feedback.biteEvents.length } }, null, 2));
