import * as THREE from 'three';
import { createInkMaterial } from './inkMaterial.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * 9'6" stylized surf-SUP board with multi-point wave buoyancy,
 * gravity wave drop-in, planing pocket boost, fin grip, rail carving,
 * soft rock deflection, and wake spray.
 */
export class SupBoard {
  constructor(waveField, coastalEnv, settings) {
    this.waveField = waveField;
    this.coastalEnv = coastalEnv;
    this.settings = settings;

    this.boardLength = 2.90;
    this.boardWidth = 0.78;
    this.boardMass = 82.0;

    this.gravitySlopeGain = 19.5;
    this.planingBoostGain = 12.5;
    this.forwardDragCoeff = 0.22;
    this.finLateralGrip = 6.2;
    this.carveTurnGain = 0.42;
    this.yawDamping = 3.0;
    this.maxSurfSpeed = 13.5;

    this.group = new THREE.Group();
    this.visualRoot = new THREE.Group();
    this.group.add(this.visualRoot);

    this.velocity = new THREE.Vector3();
    this.yaw = Math.PI - 0.25;
    this.yawRate = 0.0;
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.deckHeightY = 0.0;

    this.leanLateral = 0.0;
    this.leanForeAft = 0.0;
    this.assistYawInput = 0.0;

    this._paddleForceWorld = new THREE.Vector3();
    this._paddleTorqueY = 0.0;
    this._paddleImmersionRecent = 0.0;

    this.isRidingWave = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._balance = 1.0;
    this._lastFramePos = new THREE.Vector3();

    this.onWaveCaught = null;
    this.onWipedOut = null;
    this.onReset = null;

    this._buildVisual();
    this._buildWakeSpray();
    this.resetToLineup();

    if (this.settings) {
      this.settings.onChange(() => this.resetToLineup());
    }
  }

  get position() {
    return this.group.position;
  }

  getForwardXZ() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0.0, -Math.cos(this.yaw)).normalize();
  }

  getRightXZ() {
    return new THREE.Vector3(Math.cos(this.yaw), 0.0, -Math.sin(this.yaw)).normalize();
  }

  resetToLineup() {
    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    if (this.waveField) {
      const spawn = this.waveField.getLineupSpawnPosition();
      this.group.position.copy(spawn);
      this.deckHeightY = spawn.y;
    } else {
      this.group.position.set(13.0 * bdir, 0.0, -9.5);
      this.deckHeightY = 0.0;
    }

    this.yaw = Math.PI - 0.25 * bdir;
    this.yawRate = 0.0;
    this.velocity.set(0, 0, 0);
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.isRidingWave = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._balance = 1.0;
    this._lastFramePos.copy(this.group.position);
    this._applyVisualTransform();

    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'LINEUP';
      this.settings.balanceStability = 1.0;
    }
    if (this.onReset) this.onReset();
  }

  applyPaddleHydroForce(forceWorld, torqueY, immersion) {
    this._paddleForceWorld.add(forceWorld);
    this._paddleTorqueY += torqueY;
    this._paddleImmersionRecent = Math.max(this._paddleImmersionRecent, immersion);
  }

  step(delta) {
    if (!this.waveField) return;
    const fwd = this.getForwardXZ();
    const right = this.getRightXZ();

    const pos = this.group.position;
    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;

    const sCenter = this.waveField.sampleFull(pos.x, pos.z);
    const hNose = this.waveField.sampleHeight(pos.x + fwd.x * halfL, pos.z + fwd.z * halfL);
    const hTail = this.waveField.sampleHeight(pos.x - fwd.x * halfL, pos.z - fwd.z * halfL);
    const hRight = this.waveField.sampleHeight(pos.x + right.x * halfW, pos.z + right.z * halfW);
    const hLeft = this.waveField.sampleHeight(pos.x - right.x * halfW, pos.z - right.z * halfW);

    const waveH = sCenter.height;
    const waterVel = sCenter.waterVelocity;
    const foam = sCenter.foam;
    const faceEnergy = sCenter.faceEnergy;

    if (this.isWipedOut) {
      this._wipeoutTimer -= delta;
      this.velocity.lerp(waterVel.clone().multiplyScalar(0.35), clamp(delta * 3.5, 0, 1));
      this.yawRate = lerp(this.yawRate, 0.0, clamp(delta * 4.0, 0, 1));
      if (this._wipeoutTimer <= 0.0) {
        this.isWipedOut = false;
        this._balance = 0.85;
      }
      this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
      this._clearPaddleAccum();
      return;
    }

    const relVel = this.velocity.clone().addScaledVector(waterVel, -0.55);
    const vFwd = relVel.dot(fwd);
    const vLat = relVel.dot(right);
    const speedFwd = this.velocity.dot(fwd);

    const pitchSlope = (hTail - hNose) / (2.0 * halfL);
    const rollSlope = (hLeft - hRight) / (2.0 * halfW);

    const accel = new THREE.Vector3();
    accel.addScaledVector(fwd, pitchSlope * this.gravitySlopeGain);
    accel.addScaledVector(right, rollSlope * this.gravitySlopeGain * 0.38);

    const trimFactor = 1.0 + this.leanForeAft * 0.30;
    if (faceEnergy > 0.16 && pitchSlope > 0.03) {
      const catchReadiness = clamp((speedFwd + 1.0) / 3.0, 0.35, 1.35);
      const catchBoost = faceEnergy * clamp(pitchSlope * 2.8, 0.15, 1.35) * this.planingBoostGain * trimFactor * catchReadiness;
      accel.addScaledVector(fwd, catchBoost);
      accel.z += faceEnergy * 2.8;
    }

    if (this.leanForeAft < -0.25 && speedFwd > 3.5) {
      accel.addScaledVector(fwd, -Math.abs(this.leanForeAft) * speedFwd * 0.35);
    }

    if (foam > 0.55) {
      accel.z += foam * 2.6;
    }

    // Hydrodynamic drag & fin grip
    accel.addScaledVector(fwd, -(vFwd * this.forwardDragCoeff + vFwd * Math.abs(vFwd) * 0.022));
    accel.addScaledVector(right, -(vLat * this.finLateralGrip));

    // Paddle propulsion
    accel.addScaledVector(this._paddleForceWorld, 1.0 / this.boardMass);

    // Carving yaw (headset lean + paddle rudder torque + stick assist)
    const leanSens = this.settings ? this.settings.leanSensitivity : 1.0;
    const effLean = clamp(this.leanLateral * leanSens, -1.35, 1.35);

    const speedForCarve = clamp(Math.abs(speedFwd), 0.0, 11.0);
    const tailPivotBonus = 1.0 + Math.max(-this.leanForeAft, 0.0) * 0.45;
    const carveYawAccel = -effLean * (0.65 + speedForCarve * this.carveTurnGain) * tailPivotBonus;
    const paddleYawAccel = this._paddleTorqueY / (this.boardMass * 0.28);
    const assistYawAccel = -this.assistYawInput * 1.45;

    this.yawRate += (carveYawAccel + paddleYawAccel + assistYawAccel) * delta;
    this.yawRate *= Math.exp(-this.yawDamping * delta);
    this.yawRate = clamp(this.yawRate, -2.4, 2.4);
    this.yaw = wrapAngle(this.yaw + this.yawRate * delta);

    this.velocity.addScaledVector(accel, delta);
    this.velocity.y = 0.0;
    const horizSpeed = this.velocity.length();
    if (horizSpeed > this.maxSurfSpeed) {
      this.velocity.multiplyScalar(this.maxSurfSpeed / horizSpeed);
    }

    // Soft breakwater rock deflection
    if (this.coastalEnv && this.coastalEnv.rockColliders) {
      for (const rock of this.coastalEnv.rockColliders) {
        const dx = pos.x - rock.x;
        const dz = pos.z - rock.z;
        const rad = rock.r + 1.65;
        const dist = Math.hypot(dx, dz);
        if (dist < rad && dist > 0.001) {
          const nx = dx / dist;
          const nz = dz / dist;
          pos.x = rock.x + nx * rad;
          pos.z = rock.z + nz * rad;
          const vn = this.velocity.x * nx + this.velocity.z * nz;
          if (vn < 0.0) {
            this.velocity.x -= vn * nx * 1.45;
            this.velocity.z -= vn * nz * 1.45;
          }
          this.velocity.x += nx * 2.0;
          this.velocity.z += nz * 2.0;
        }
      }
    }

    // Forgiving balance model
    let drain = 0.0;
    if (pitchSlope > 0.34 && this.leanForeAft > 0.65 && speedFwd > 6.5) drain += 0.55;
    if (foam > 0.88 && Math.abs(effLean) > 0.95) drain += 0.45;
    if (this._paddleImmersionRecent > 0.25) drain *= 0.45;

    if (drain > 0.0) this._balance = Math.max(0.0, this._balance - drain * delta);
    else this._balance = Math.min(1.0, this._balance + 0.42 * delta);

    if (this._balance <= 0.02) {
      this.isWipedOut = true;
      this._wipeoutTimer = 1.65;
      this.isRidingWave = false;
      this.velocity.multiplyScalar(0.35);
      if (this.settings) {
        this.settings.recordRideFinished();
        this.settings.rideState = 'WIPEOUT';
      }
      if (this.onWipedOut) this.onWipedOut();
    }

    const ridingNow =
      (faceEnergy > 0.24 && speedFwd > 4.2) ||
      (this.isRidingWave && speedFwd > 3.2 && (faceEnergy > 0.12 || foam > 0.30));
    if (ridingNow && !this.isRidingWave) {
      this.isRidingWave = true;
      if (this.settings) this.settings.wavesCaught += 1;
      if (this.onWaveCaught) this.onWaveCaught();
    } else if (!ridingNow && this.isRidingWave) {
      this.isRidingWave = false;
      if (this.settings) this.settings.recordRideFinished();
    }

    this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
    this._clearPaddleAccum();
  }

  _clearPaddleAccum() {
    this._paddleForceWorld.set(0, 0, 0);
    this._paddleTorqueY = 0.0;
    this._paddleImmersionRecent = 0.0;
  }

  _finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy) {
    const pos = this.group.position;
    pos.x = clamp(pos.x + this.velocity.x * delta, -165.0, 165.0);
    pos.z = clamp(pos.z + this.velocity.z * delta, -70.0, 108.0);
    this.deckHeightY = lerp(this.deckHeightY, waveH + 0.06, clamp(delta * 14.0, 0, 1));
    pos.y = this.deckHeightY;

    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;
    const targetPitch = clamp(Math.atan2(hNose - hTail, 2.0 * halfL) - this.leanForeAft * 0.08, -0.55, 0.55);
    const targetRollWave = Math.atan2(hLeft - hRight, 2.0 * halfW);
    const carveBank = -this.leanLateral * clamp(this.velocity.length() / 8.0, 0.15, 1.0) * 0.30;
    const targetRoll = clamp(targetRollWave + carveBank, -0.58, 0.58);

    this.visualPitch = lerp(this.visualPitch, targetPitch, clamp(delta * 10.0, 0, 1));
    this.visualRoll = lerp(this.visualRoll, targetRoll, clamp(delta * 10.0, 0, 1));
    this._applyVisualTransform();
    this._updateWakeSpray(delta);

    const speed = this.velocity.length();
    if (this.settings) {
      this.settings.boardSpeedMps = speed;
      this.settings.balanceStability = this._balance;
      if (speed > this.settings.topSpeedMps) this.settings.topSpeedMps = speed;
      if (this.isWipedOut) {
        this.settings.rideState = 'WIPEOUT';
      } else if (this.isRidingWave) {
        this.settings.rideState = 'RIDING';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (faceEnergy > 0.18 && this.velocity.dot(fwd) > 2.0) {
        this.settings.rideState = 'CATCHING';
      } else if (speed > 1.0) {
        this.settings.rideState = 'PADDLING';
      } else {
        this.settings.rideState = 'LINEUP';
      }
    }
    this._lastFramePos.copy(pos);
  }

  _applyVisualTransform() {
    this.group.rotation.set(0, this.yaw, 0);
    this.visualRoot.rotation.set(this.visualPitch, 0, this.visualRoll);
  }

  _buildVisual() {
    // Sculpted 9'6" Surf-SUP Hull in high-contrast 16mm ink-on-paper style
    const hullGeo = this._createSurfSupGeometry();
    const hullMat = createInkMaterial({ tone: 0.96, contrast: 1.32, dotScale: 5.0, outline: 1.0, hatch: 0.35 });
    this.visualRoot.add(new THREE.Mesh(hullGeo, hullMat));

    // Bold black ink center stringer stripe
    const inkDarkMat = createInkMaterial({ tone: 0.08, contrast: 1.5, dotScale: 4.5, outline: 1.0, hatch: 0.90 });
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.014, 2.42), inkDarkMat);
    stripe.position.set(0, 0.062, -0.04);
    this.visualRoot.add(stripe);

    // Halftone-shaded charcoal EVA traction deck pad
    const padMat = createInkMaterial({ tone: 0.24, contrast: 1.42, dotScale: 4.2, outline: 0.96, hatch: 0.85 });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.016, 1.54), padMat);
    pad.position.set(0, 0.068, 0.14);
    this.visualRoot.add(pad);

    // Bold ink nose chevron so heading reads sharply in VR
    const barL = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.016, 0.28), inkDarkMat);
    barL.position.set(-0.08, 0.072, -0.96);
    barL.rotation.y = -0.58;
    const barR = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.016, 0.28), inkDarkMat);
    barR.position.set(0.08, 0.072, -0.96);
    barR.rotation.y = 0.58;
    this.visualRoot.add(barL, barR);

    // Center surf fin under tail
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.24, 0.26), inkDarkMat);
    fin.position.set(0, -0.14, 1.05);
    this.visualRoot.add(fin);
  }

  _createSurfSupGeometry() {
    const zVals = [-1.45, -1.28, -0.95, -0.45, 0.10, 0.65, 1.08, 1.34, 1.45];
    const wVals = [0.06, 0.24, 0.36, 0.39, 0.39, 0.35, 0.27, 0.17, 0.09];
    const rocker = [0.11, 0.055, 0.015, 0.0, 0.0, 0.005, 0.02, 0.045, 0.065];
    const thick = [0.03, 0.065, 0.095, 0.115, 0.115, 0.10, 0.08, 0.055, 0.035];
    const ringPts = 12;

    const verts = [];
    const indices = [];

    for (let i = 0; i < zVals.length; i++) {
      const z = zVals[i];
      const hw = wVals[i];
      const rk = rocker[i];
      const ht = thick[i] * 0.5;
      for (let j = 0; j < ringPts; j++) {
        const ang = (j / ringPts) * Math.PI * 2;
        const x = Math.cos(ang) * hw;
        let y = Math.sin(ang) * ht + rk;
        if (y > rk) y = lerp(y, rk + ht * 0.85, 0.35);
        verts.push(x, y, z);
      }
    }

    for (let i = 0; i < zVals.length - 1; i++) {
      for (let j = 0; j < ringPts; j++) {
        const jn = (j + 1) % ringPts;
        const a = i * ringPts + j;
        const b = (i + 1) * ringPts + j;
        const c = (i + 1) * ringPts + jn;
        const d = i * ringPts + jn;
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
    }

    const noseIdx = verts.length / 3;
    verts.push(0, rocker[0], zVals[0] - 0.03);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(noseIdx, j, jn);
    }

    const tailIdx = verts.length / 3;
    const last = zVals.length - 1;
    verts.push(0, rocker[last], zVals[last] + 0.02);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(tailIdx, last * ringPts + jn, last * ringPts + j);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  _buildWakeSpray() {
    this._wakeCount = 22;
    const geo = new THREE.IcosahedronGeometry(0.11, 0);
    const mat = createInkMaterial({ tone: 0.98, contrast: 1.4, dotScale: 5.0, outline: 0.80, hatch: 0.0 });
    this._wakeMesh = new THREE.InstancedMesh(geo, mat, this._wakeCount);
    this._wakeMesh.frustumCulled = false;
    this._wakeData = [];
    for (let i = 0; i < this._wakeCount; i++) {
      this._wakeData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: Math.random() });
    }
    this._dummy = new THREE.Object3D();
    this.visualRoot.add(this._wakeMesh);
  }

  _updateWakeSpray(delta) {
    const speed = this.velocity.length();
    const active = speed > 3.0 && !this.isWipedOut;
    for (let i = 0; i < this._wakeCount; i++) {
      const w = this._wakeData[i];
      w.life += delta * 2.2;
      if (w.life >= 1.0 && active) {
        w.pos.set((Math.random() - 0.5) * 0.58, 0.02, 1.2 + Math.random() * 0.25);
        w.vel.set((Math.random() - 0.5) * 1.4, 0.7 + Math.random() * 1.1, 1.2 + speed * 0.28);
        w.life = 0.0;
      } else {
        w.vel.y -= 6.5 * delta;
        w.pos.addScaledVector(w.vel, delta);
      }
      const sc = active ? Math.sin(Math.min(w.life, 1.0) * Math.PI) * 1.2 : 0.001;
      this._dummy.position.copy(w.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._wakeMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._wakeMesh.instanceMatrix.needsUpdate = true;
  }
}
