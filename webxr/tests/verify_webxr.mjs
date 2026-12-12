import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GameSettings } from '../src/gameSettings.js';
import { WaveField } from '../src/waveField.js';
import { SupBoard } from '../src/supBoard.js';

const settings = new GameSettings();
const wf = new WaveField(settings);
const board = new SupBoard(wf, null, settings);

const DT = 1.0 / 72.0;

// 1. Verify right-hander peel geometry & breakwater lee shelter
const pts0 = wf.getActivePeelPoints(14.0);
const pts1 = wf.getActivePeelPoints(16.0);
assert.ok(pts0.length > 0 && pts1.length > 0, 'Expected active peel points');
const dxPeel = pts1[0].x - pts0[0].x;
const dzPeel = pts1[0].z - pts0[0].z;
assert.ok(dxPeel < -5.0, `Right-hander peel must advance toward -X (got ${dxPeel.toFixed(2)})`);
assert.ok(dzPeel > 5.0, `Wave crest must advance shoreward toward +Z (got ${dzPeel.toFixed(2)})`);

const expOpen = wf.breakwaterExposure(-10.0, 20.0);
const expLee = wf.breakwaterExposure(35.0, 20.0);
assert.ok(expOpen > 0.95 && expLee < 0.25, `Breakwater lee should shelter +X channel (open=${expOpen}, lee=${expLee})`);
console.log(`[PASS] Right-hander peel geometry: dx=${dxPeel.toFixed(2)}m, dz=${dzPeel.toFixed(2)}m, lee=${expLee.toFixed(2)}`);

// 2. Verify paddle propulsion + wave drop-in acceleration + riding state
wf.simTime = 11.4;
board.resetToLineup();
const startPos = board.position.clone();
let maxSpeed = 0.0;
let caught = false;

for (let step = 0; step < 280; step++) {
  wf.step(DT);
  if (step < 120) {
    const fwd = board.getForwardXZ();
    board.applyPaddleHydroForce(fwd.multiplyScalar(260.0), 0.0, 0.85);
  } else {
    board.leanLateral = 0.45;
  }
  board.step(DT);
  maxSpeed = Math.max(maxSpeed, board.velocity.length());
  if (board.isRidingWave) caught = true;
}

const travel = board.position.distanceTo(startPos);
assert.ok(maxSpeed > 5.5, `Expected drop-in acceleration > 5.5 m/s (got ${maxSpeed.toFixed(2)})`);
assert.ok(travel > 12.0, `Expected travel > 12m (got ${travel.toFixed(2)})`);
assert.ok(caught, 'Expected board to enter RIDING state on wave face');
console.log(`[PASS] Wave catch & ride physics: maxSpeed=${maxSpeed.toFixed(2)} m/s, travel=${travel.toFixed(2)}m, riding=${caught}`);

// 3. Verify right lean carves right (negative yaw delta)
board.resetToLineup();
board.velocity.copy(board.getForwardXZ().multiplyScalar(6.0));
const yawBefore = board.yaw;
for (let i = 0; i < 25; i++) {
  board.leanLateral = 0.85;
  board.step(DT);
}
const dyawLean = Math.atan2(Math.sin(board.yaw - yawBefore), Math.cos(board.yaw - yawBefore));
assert.ok(dyawLean < -0.10, `Right lean must carve right (got dyaw=${dyawLean.toFixed(3)})`);
console.log(`[PASS] Headset lean right carve verified (dyaw=${dyawLean.toFixed(3)} rad)`);

// 4. Verify right-side paddle rudder torque turns right
board.resetToLineup();
board.leanLateral = 0.0;
board.velocity.copy(board.getForwardXZ().multiplyScalar(6.5));
const yawR0 = board.yaw;
for (let i = 0; i < 20; i++) {
  board.applyPaddleHydroForce(board.getForwardXZ().multiplyScalar(-140.0), -95.0, 0.75);
  board.step(DT);
}
const dyawRudder = Math.atan2(Math.sin(board.yaw - yawR0), Math.cos(board.yaw - yawR0));
assert.ok(dyawRudder < -0.08, `Right-side rudder must turn right (got dyaw=${dyawRudder.toFixed(3)})`);
console.log(`[PASS] Paddle rudder steering verified (dyaw=${dyawRudder.toFixed(3)} rad)`);

console.log('=== ALL WEBXR PART 1 PHYSICS TESTS PASSED ===');
