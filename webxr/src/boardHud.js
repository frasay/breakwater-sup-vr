import * as THREE from 'three';

const MENU_ITEMS = 5;

/**
 * Diegetic 3D board-nose telemetry HUD + floating toast + toggleable Surf & Comfort Menu.
 */
export class BoardHud {
  constructor(supBoard, settings) {
    this.supBoard = supBoard;
    this.settings = settings;
    this.group = new THREE.Group();

    this.menuOpen = false;
    this.selectedIndex = 0;
    this._toastTimer = 0.0;
    this._hudRedrawAccum = 0.0;

    this._buildBoardPanel();
    this._buildToastPanel();
    this._buildMenuPanel();

    if (this.settings) {
      this.settings.onChange(() => this._redrawMenu());
    }
  }

  _buildBoardPanel() {
    this._hudCanvas = document.createElement('canvas');
    this._hudCanvas.width = 512;
    this._hudCanvas.height = 176;
    this._hudCtx = this._hudCanvas.getContext('2d');
    this._hudTex = new THREE.CanvasTexture(this._hudCanvas);

    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.72, 0.25),
      new THREE.MeshBasicMaterial({ map: this._hudTex, transparent: true, depthWrite: false })
    );
    mesh.rotation.x = THREE.MathUtils.degToRad(-52);
    this.group.add(mesh);
  }

  _buildToastPanel() {
    this._toastCanvas = document.createElement('canvas');
    this._toastCanvas.width = 640;
    this._toastCanvas.height = 96;
    this._toastCtx = this._toastCanvas.getContext('2d');
    this._toastTex = new THREE.CanvasTexture(this._toastCanvas);

    this._toastMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 0.18),
      new THREE.MeshBasicMaterial({ map: this._toastTex, transparent: true, depthWrite: false })
    );
    this._toastMesh.position.set(0, 0.85, -0.35);
    this._toastMesh.visible = false;
    this.group.add(this._toastMesh);
  }

  _buildMenuPanel() {
    this._menuCanvas = document.createElement('canvas');
    this._menuCanvas.width = 640;
    this._menuCanvas.height = 360;
    this._menuCtx = this._menuCanvas.getContext('2d');
    this._menuTex = new THREE.CanvasTexture(this._menuCanvas);

    this._menuMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.08, 0.60),
      new THREE.MeshBasicMaterial({ map: this._menuTex, transparent: true, depthWrite: false })
    );
    this._menuMesh.position.set(0, 1.05, -0.55);
    this._menuMesh.visible = false;
    this.group.add(this._menuMesh);
    this._redrawMenu();
  }

  showToast(msg, duration = 2.4) {
    const ctx = this._toastCtx;
    ctx.clearRect(0, 0, 640, 96);
    ctx.fillStyle = 'rgba(6, 22, 34, 0.78)';
    ctx.beginPath();
    ctx.roundRect(12, 12, 616, 72, 16);
    ctx.fill();
    ctx.font = 'bold 30px sans-serif';
    ctx.fillStyle = '#fde047';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, 320, 48);
    this._toastTex.needsUpdate = true;

    this._toastMesh.visible = true;
    this._toastTimer = duration;
  }

  toggleMenu() {
    this.menuOpen = !this.menuOpen;
    this._menuMesh.visible = this.menuOpen;
    this._redrawMenu();
  }

  moveSelection(deltaIdx) {
    this.selectedIndex = ((this.selectedIndex + deltaIdx) % MENU_ITEMS + MENU_ITEMS) % MENU_ITEMS;
    this._redrawMenu();
  }

  activateSelectedOption() {
    if (!this.settings) return;
    switch (this.selectedIndex) {
      case 0: this.settings.cycleWavePreset(); break;
      case 1: this.settings.toggleBreakDirection(); break;
      case 2: this.settings.cycleLeanSensitivity(); break;
      case 3: this.settings.cycleHorizonTilt(); break;
      case 4: this.toggleMenu(); break;
    }
    this._redrawMenu();
  }

  _redrawMenu() {
    if (!this._menuCtx || !this.settings) return;
    const ctx = this._menuCtx;
    ctx.clearRect(0, 0, 640, 360);
    ctx.fillStyle = 'rgba(6, 22, 34, 0.90)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(8, 8, 624, 344, 18);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BREAKWATER SUP SETTINGS', 320, 46);

    const breakStr = this.settings.breakDirection > 0 ? 'Right-Hander' : 'Left-Hander';
    const leanStr = this.settings.leanSensitivity < 0.05 ? 'Off (Paddle Only)' : `${Math.round(this.settings.leanSensitivity * 100)}%`;
    const tiltStr = this.settings.horizonTiltFactor < 0.05 ? 'Locked 0% (Comfort)' : `${Math.round(this.settings.horizonTiltFactor * 100)}%`;

    const rows = [
      `Wave Size:  ${this.settings.getWavePresetName()}`,
      `Point Break:  ${breakStr}`,
      `Headset Lean:  ${leanStr}`,
      `Horizon Tilt:  ${tiltStr}`,
      'Close Menu',
    ];

    ctx.textAlign = 'left';
    ctx.font = 'bold 23px sans-serif';
    rows.forEach((row, idx) => {
      const y = 104 + idx * 44;
      if (idx === this.selectedIndex) {
        ctx.fillStyle = 'rgba(14, 165, 233, 0.30)';
        ctx.fillRect(36, y - 26, 568, 36);
        ctx.fillStyle = '#fde047';
        ctx.fillText(`> ${row}`, 52, y);
      } else {
        ctx.fillStyle = '#e0f2fe';
        ctx.fillText(`  ${row}`, 52, y);
      }
    });

    ctx.textAlign = 'center';
    ctx.font = '18px sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('Stick: Select  |  A/X: Change  |  Keys 1-4 on Desktop', 320, 330);
    this._menuTex.needsUpdate = true;
  }

  _redrawBoardHud() {
    if (!this._hudCtx || !this.settings || !this.supBoard) return;
    const ctx = this._hudCtx;
    ctx.clearRect(0, 0, 512, 176);

    ctx.fillStyle = 'rgba(6, 24, 38, 0.78)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 164, 16);
    ctx.fill();
    ctx.stroke();

    const kmh = (this.settings.boardSpeedMps * 3.6).toFixed(1);
    let leanArrow = '  |  ';
    if (this.supBoard.leanLateral > 0.2) leanArrow = '  |>>';
    else if (this.supBoard.leanLateral < -0.2) leanArrow = '<<|  ';

    ctx.textAlign = 'center';
    ctx.font = 'bold 28px monospace';
    ctx.fillStyle = this.settings.rideState === 'RIDING' ? '#4ade80' : '#f0f9ff';
    ctx.fillText(`${this.settings.rideState}   ${kmh} km/h   [${leanArrow}]`, 256, 54);

    ctx.font = '22px monospace';
    ctx.fillStyle = '#bae6fd';
    ctx.fillText(
      `Next Set: ${this.settings.nextWaveEta.toFixed(1)}s   Ride: ${this.settings.currentRideTime.toFixed(1)}s (Best ${this.settings.bestRideTime.toFixed(1)}s)`,
      256,
      102
    );

    ctx.font = '18px sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('A/X: Lineup   B/Y: Calibrate   L-Stick: Settings', 256, 144);
    this._hudTex.needsUpdate = true;
  }

  update(delta) {
    if (!this.supBoard) return;
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.supBoard.yaw);
    const offset = new THREE.Vector3(0, 0.24, -1.02).applyQuaternion(qYaw);
    this.group.position.copy(this.supBoard.position).add(offset);
    this.group.quaternion.copy(qYaw);

    if (this._toastTimer > 0.0) {
      this._toastTimer -= delta;
      if (this._toastTimer <= 0.0) this._toastMesh.visible = false;
    }

    this._hudRedrawAccum += delta;
    if (this._hudRedrawAccum >= 0.1) {
      this._hudRedrawAccum = 0.0;
      this._redrawBoardHud();
    }
  }
}
