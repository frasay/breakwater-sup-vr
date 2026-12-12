import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Two-handed WebXR stand-up paddle with real-time WaveField hydrodynamics,
 * proportional Quest Touch controller haptics, splash VFX, and desktop fallback.
 */
export class SupPaddle {
  constructor(waveField, supBoard, xrRig, settings) {
    this.waveField = waveField;
    this.supBoard = supBoard;
    this.xrRig = xrRig;
    this.settings = settings;

    this.shaftLength = 1.88;
    this.bladeLength = 0.44;
    this.bladeWidth = 0.21;
    this.bladeDragGain = 210.0;
    this.rudderLiftGain = 145.0;

    this.group = new THREE.Group();
    this.splashGroup = new THREE.Group();

    this._prevBladeWorld = new THREE.Vector3();
    this._hasPrevBlade = false;
    this._wasInWater = false;
    this._topIsRight = true;

    // Desktop animation state
    this._desktopStrokePhase = 0.0;
    this._desktopSide = 1.0;

    this.onBladeWaterEntered = null;

    this._buildVisual();
    this._buildSplashParticles();
  }

  _buildVisual() {
    const carbonMat = new THREE.MeshStandardMaterial({ color: 0x242930, roughness: 0.35 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xc28548, roughness: 0.32 });
    const coralMat = new THREE.MeshStandardMaterial({ color: 0xf56638, roughness: 0.28 });

    // T-grip handle at local origin
    const tGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.11, 10), carbonMat);
    tGrip.rotation.z = Math.PI * 0.5;
    this.group.add(tGrip);

    // Shaft extending along -Y
    const shaftLen = this.shaftLength - this.bladeLength * 0.7;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, shaftLen, 10), carbonMat);
    shaft.position.y = -shaftLen * 0.5;
    this.group.add(shaft);

    // 8-degree canted SUP blade
    const bladeHolder = new THREE.Group();
    bladeHolder.position.y = -(this.shaftLength - this.bladeLength * 0.5);
    bladeHolder.rotation.x = THREE.MathUtils.degToRad(-8.0);
    this.group.add(bladeHolder);

    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(this.bladeWidth, this.bladeLength, 0.018),
      woodMat
    );
    bladeHolder.add(blade);

    const tipStripe = new THREE.Mesh(
      new THREE.BoxGeometry(this.bladeWidth + 0.004, 0.11, 0.022),
      coralMat
    );
    tipStripe.position.y = -this.bladeLength * 0.34;
    bladeHolder.add(tipStripe);

    this.bladeTipMarker = new THREE.Object3D();
    this.bladeTipMarker.position.y = -this.bladeLength * 0.35;
    bladeHolder.add(this.bladeTipMarker);
  }

  _buildSplashParticles() {
    this._splashCount = 16;
    const geo = new THREE.IcosahedronGeometry(0.09, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xf5fbff, transparent: true, opacity: 0.85 });
    this._splashMesh = new THREE.InstancedMesh(geo, mat, this._splashCount);
    this._splashMesh.frustumCulled = false;
    this._splashData = [];
    for (let i = 0; i < this._splashCount; i++) {
      this._splashData.push({ pos: new THREE.Vector3(0, -50, 0), vel: new THREE.Vector3(), life: 1.0 });
    }
    this._dummy = new THREE.Object3D();
    this.splashGroup.add(this._splashMesh);
  }

  step(delta) {
    if (!this.waveField || !this.supBoard) return;

    const vrHands = this.xrRig ? this.xrRig.getTrackedHandsWorld() : null;
    if (vrHands) {
      this._updatePoseFromVR(vrHands);
    } else {
      this._updatePoseFromDesktop(delta);
    }

    this.group.updateMatrixWorld(true);
    this._evaluateBladeHydrodynamics(delta, Boolean(vrHands));
  }

  _updatePoseFromVR(hands) {
    const lPos = hands.leftPos;
    const rPos = hands.rightPos;

    const heightDiff = rPos.y - lPos.y;
    if (heightDiff > 0.10) this._topIsRight = true;
    else if (heightDiff < -0.10) this._topIsRight = false;

    const topPos = this._topIsRight ? rPos : lPos;
    const botPos = this._topIsRight ? lPos : rPos;
    const botFwd = this._topIsRight ? hands.leftForward : hands.rightForward;

    const shaftVec = new THREE.Vector3().subVectors(botPos, topPos);
    if (shaftVec.lengthSq() < 0.0025) shaftVec.set(0, -1, 0);
    const shaftDir = shaftVec.normalize(); // T-grip -> blade tip

    // Project lower-hand forward onto plane perpendicular to shaft for blade angle
    const bladeFace = botFwd.clone().addScaledVector(shaftDir, -botFwd.dot(shaftDir));
    if (bladeFace.lengthSq() < 0.01) {
      const bf = this.supBoard.getForwardXZ();
      bladeFace.copy(bf).addScaledVector(shaftDir, -bf.dot(shaftDir));
    }
    if (bladeFace.lengthSq() < 0.01) bladeFace.set(0, 0, 1);
    bladeFace.normalize();

    const upAxis = shaftDir.clone().negate(); // +Y points toward T-grip
    const bladeSide = new THREE.Vector3().crossVectors(shaftDir, bladeFace).normalize();
    bladeFace.crossVectors(bladeSide, shaftDir).normalize();

    const m = new THREE.Matrix4().makeBasis(bladeSide, upAxis, bladeFace);
    this.group.position.copy(topPos);
    this.group.quaternion.setFromRotationMatrix(m);
  }

  _updatePoseFromDesktop(delta) {
    const keys = this.xrRig ? this.xrRig.keys : {};
    const fwdIn = (keys['KeyW'] ? 1 : 0) - (keys['KeyS'] ? 1 : 0);
    const dipLeft = Boolean(keys['KeyQ']);
    const dipRight = Boolean(keys['KeyE']);

    if (dipLeft) this._desktopSide = -1.0;
    else if (dipRight) this._desktopSide = 1.0;

    let topLocal = new THREE.Vector3(-0.34, 1.24, -0.38);
    let botLocal = new THREE.Vector3(0.46, 0.96, -0.44);

    if (Math.abs(fwdIn) > 0.1) {
      this._desktopStrokePhase += delta * 5.2 * Math.sign(fwdIn);
      if (!dipLeft && !dipRight && this._desktopStrokePhase > Math.PI * 4) {
        this._desktopStrokePhase -= Math.PI * 4;
        this._desktopSide = -this._desktopSide;
      }
      const sweepZ = -Math.cos(this._desktopStrokePhase) * 0.62;
      const liftY = Math.max(Math.sin(this._desktopStrokePhase), -0.35) * 0.34;
      topLocal.set(-this._desktopSide * 0.10, 1.50 - liftY * 0.2, sweepZ * 0.35 - 0.12);
      botLocal.set(this._desktopSide * 0.48, 0.62 + liftY, sweepZ - 0.15);
    } else if (dipLeft || dipRight) {
      topLocal.set(-this._desktopSide * 0.12, 1.38, 0.10);
      botLocal.set(this._desktopSide * 0.56, 0.48, 0.38);
    }

    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.supBoard.yaw);
    const boardPos = this.supBoard.position;
    const topWorld = topLocal.applyQuaternion(qYaw).add(boardPos);
    const botWorld = botLocal.applyQuaternion(qYaw).add(boardPos);

    const shaftDir = new THREE.Vector3().subVectors(botWorld, topWorld).normalize();
    const upAxis = shaftDir.clone().negate();
    const bf = this.supBoard.getForwardXZ();
    const bladeFace = bf.clone().addScaledVector(shaftDir, -bf.dot(shaftDir)).normalize();
    const bladeSide = new THREE.Vector3().crossVectors(shaftDir, bladeFace).normalize();
    bladeFace.crossVectors(bladeSide, shaftDir).normalize();

    const m = new THREE.Matrix4().makeBasis(bladeSide, upAxis, bladeFace);
    this.group.position.copy(topWorld);
    this.group.quaternion.setFromRotationMatrix(m);
  }

  _evaluateBladeHydrodynamics(delta, vrTracked) {
    const bladePos = new THREE.Vector3();
    this.bladeTipMarker.getWorldPosition(bladePos);

    if (!this._hasPrevBlade) {
      this._prevBladeWorld.copy(bladePos);
      this._hasPrevBlade = true;
      return;
    }

    const bladeVel = new THREE.Vector3().subVectors(bladePos, this._prevBladeWorld).divideScalar(Math.max(delta, 0.001));
    this._prevBladeWorld.copy(bladePos);

    const sample = this.waveField.sampleFull(bladePos.x, bladePos.z);
    const waveH = sample.height;
    const waterVel = sample.waterVelocity;

    const submergeDepth = waveH - bladePos.y;
    const immersion = clamp((submergeDepth + this.bladeLength * 0.35) / this.bladeLength, 0.0, 1.0);
    const inWater = submergeDepth > -0.06;

    if (inWater && !this._wasInWater) {
      const intensity = clamp(bladeVel.length() / 4.0, 0.25, 1.0);
      if (this.onBladeWaterEntered) this.onBladeWaterEntered(intensity);
      if (vrTracked && this.xrRig) this.xrRig.pulseHaptics(this._topIsRight ? 'left' : 'right', 0.30, 45);
    }
    this._wasInWater = inWater;

    const vRel = new THREE.Vector3().subVectors(bladeVel, waterVel);
    const vRelHoriz = new THREE.Vector3(vRel.x, 0.0, vRel.z);
    const relSpeed = vRelHoriz.length();

    this._updateSplashParticles(delta, bladePos.x, waveH + 0.04, bladePos.z, immersion > 0.12 && relSpeed > 1.2);

    if (immersion <= 0.02 || relSpeed < 0.05) return;

    const faceN = new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
    const faceHoriz = new THREE.Vector3(faceN.x, 0.0, faceN.z);
    if (faceHoriz.lengthSq() < 0.01) faceHoriz.copy(this.supBoard.getForwardXZ());
    else faceHoriz.normalize();

    const vDotN = vRelHoriz.dot(faceHoriz);
    const forceNormal = faceHoriz.clone().multiplyScalar(
      -(vDotN * Math.abs(vDotN) * 0.35 + vDotN * 0.85) * this.bladeDragGain * immersion
    );
    const forceRudder = vRelHoriz.clone().multiplyScalar(
      -clamp(relSpeed, 0.0, 8.0) * 0.24 * this.rudderLiftGain * immersion
    );

    const totalForce = forceNormal.add(forceRudder);
    if (totalForce.length() > 820.0) {
      totalForce.setLength(820.0);
    }

    const lever = new THREE.Vector3().subVectors(bladePos, this.supBoard.position);
    const fwd = this.supBoard.getForwardXZ();
    const right = this.supBoard.getRightXZ();
    const rx = lever.dot(right);
    const rz = -lever.dot(fwd);
    const fx = totalForce.dot(right);
    const fz = -totalForce.dot(fwd);

    const torqueY = (rz * fx - rx * fz) * 0.72;
    this.supBoard.applyPaddleHydroForce(totalForce, torqueY, immersion);

    if (vrTracked && this.xrRig) {
      const bite = clamp(totalForce.length() / 420.0, 0.0, 1.0) * immersion;
      if (bite > 0.06) {
        this.xrRig.pulseHaptics(this._topIsRight ? 'left' : 'right', bite * 0.55, 35);
        this.xrRig.pulseHaptics(this._topIsRight ? 'right' : 'left', bite * 0.25, 35);
      }
    }
  }

  _updateSplashParticles(delta, x, y, z, emitting) {
    for (let i = 0; i < this._splashCount; i++) {
      const s = this._splashData[i];
      s.life += delta * 2.4;
      if (s.life >= 1.0 && emitting) {
        s.pos.set(x + (Math.random() - 0.5) * 0.22, y, z + (Math.random() - 0.5) * 0.22);
        s.vel.set((Math.random() - 0.5) * 2.2, 1.6 + Math.random() * 1.8, (Math.random() - 0.5) * 2.2);
        s.life = 0.0;
      } else {
        s.vel.y -= 8.5 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }
      const sc = s.life < 1.0 ? Math.sin(s.life * Math.PI) * 1.15 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._splashMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._splashMesh.instanceMatrix.needsUpdate = true;
  }
}
