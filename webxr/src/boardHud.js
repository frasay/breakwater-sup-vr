import * as THREE from 'three';

const MENU_ITEMS = 6;

/**
 * Diegetic 3D board-nose telemetry HUD + floating toast + toggleable Surf & Comfort Menu,
 * styled in crisp high-contrast 16mm black-and-white ink-on-paper.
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
    this._toastCanvas.width = 680;
    this._toastCanvas.height = 96;
    this._toastCtx = this._toastCanvas.getContext('2d');
    this._toastTex = new THREE.CanvasTexture(this._toastCanvas);

    this._toastMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.22, 0.18),
      new THREE.MeshBasicMaterial({ map: this._toastTex, transparent: true, depthWrite: false })
    );
    this._toastMesh.position.set(0, 0.85, -0.35);
    this._toastMesh.visible = false;
    this.group.add(this._toastMesh);
  }

  _buildMenuPanel() {
    this._menuCanvas = document.createElement('canvas');
    this._menuCanvas.width = 660;
    this._menuCanvas.height = 410;
    this._menuCtx = this._menuCanvas.getContext('2d');
    this._menuTex = new THREE.CanvasTexture(this._menuCanvas);

    this._menuMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.10, 0.68),
      new THREE.MeshBasicMaterial({ map: this._menuTex, transparent: true, depthWrite: false })
    );
    this._menuMesh.position.set(0, 1.05, -0.55);
    this._menuMesh.visible = false;
    this.group.add(this._menuMesh);
    this._redrawMenu();
  }

  showToast(msg, duration = 2.6) {
    const ctx = this._toastCtx;
    ctx.clearRect(0, 0, 680, 96);
    ctx.fillStyle = 'rgba(248, 248, 245, 0.94)';
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(10, 10, 660, 76, 12);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 28px monospace';
    ctx.fillStyle = '#111111';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, 340, 48);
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
      case 4: this.settings.toggleGripMode(); break;
      case 5: this.toggleMenu(); break;
    }
    this._redrawMenu();
  }

  _redrawMenu() {
    if (!this._menuCtx || !this.settings) return;
    const ctx = this._menuCtx;
    ctx.clearRect(0, 0, 660, 410);
    ctx.fillStyle = 'rgba(248, 248, 245, 0.95)';
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(8, 8, 644, 394, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#111111';
    ctx.font = 'bold 26px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('BREAKWATER SUP — SETTINGS', 330, 48);

    const breakStr = this.settings.breakDirection > 0 ? 'Right-Hander' : 'Left-Hander';
    const leanStr = this.settings.leanSensitivity < 0.05 ? 'Off (Paddle Only)' : `${Math.round(this.settings.leanSensitivity * 100)}%`;
    const tiltStr = this.settings.horizonTiltFactor < 0.05 ? 'Locked 0% (Comfort)' : `${Math.round(this.settings.horizonTiltFactor * 100)}%`;
    const gripStr = this.settings.gripMode === 'triggers' ? 'Top Trigger + Mid Grip' : 'Auto-Hold';

    const rows = [
      `Wave Size:    ${this.settings.getWavePresetName()}`,
      `Point Break:  ${breakStr}`,
      `Headset Lean: ${leanStr}`,
      `Horizon Tilt: ${tiltStr}`,
      `Paddle Grip:  ${gripStr}`,
      'Close Menu',
    ];

    ctx.textAlign = 'left';
    ctx.font = 'bold 22px monospace';
    rows.forEach((row, idx) => {
      const y = 104 + idx * 44;
      if (idx === this.selectedIndex) {
        ctx.fillStyle = '#111111';
        ctx.fillRect(34, y - 26, 592, 36);
        ctx.fillStyle = '#fafafa';
        ctx.fillText(`> ${row}`, 48, y);
      } else {
        ctx.fillStyle = '#18181b';
        ctx.fillText(`  ${row}`, 48, y);
      }
    });

    ctx.textAlign = 'center';
    ctx.font = '17px monospace';
    ctx.fillStyle = '#3f3f46';
    ctx.fillText('Stick: Select | A/X: Change | Keys 1-5 on Desktop', 330, 380);
    this._menuTex.needsUpdate = true;
  }

  _redrawBoardHud() {
    if (!this._hudCtx || !this.settings || !this.supBoard) return;
    const ctx = this._hudCtx;
    ctx.clearRect(0, 0, 512, 176);

    ctx.fillStyle = 'rgba(248, 248, 245, 0.90)';
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 164, 12);
    ctx.fill();
    ctx.stroke();

    const kmh = (this.settings.boardSpeedMps * 3.6).toFixed(1);
    let leanArrow = '  |  ';
    if (this.supBoard.leanLateral > 0.2) leanArrow = '  |>>';
    else if (this.supBoard.leanLateral < -0.2) leanArrow = '<<|  ';

    ctx.textAlign = 'center';
    ctx.font = 'bold 27px monospace';
    ctx.fillStyle = '#111111';
    ctx.fillText(`${this.settings.rideState}  ${kmh} km/h  [${leanArrow}]`, 256, 50);

    ctx.font = '21px monospace';
    ctx.fillStyle = '#27272a';
    ctx.fillText(
      `Set: ${this.settings.nextWaveEta.toFixed(1)}s  Ride: ${this.settings.currentRideTime.toFixed(1)}s (Best ${this.settings.bestRideTime.toFixed(1)}s)`,
      256,
      98
    );

    ctx.font = '16px monospace';
    ctx.fillStyle = '#3f3f46';
    ctx.fillText('Top Trig: T-Grip | Mid Trig: Shaft | A/X: Lineup', 256, 142);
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
