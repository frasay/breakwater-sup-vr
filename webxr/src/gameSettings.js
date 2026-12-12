// Shared settings, comfort options, and live surf telemetry for Breakwater SUP WebXR.

export const WAVE_PRESETS = [
  { name: 'Mellow (1.6m)', scale: 0.72 },
  { name: 'Clean Point (2.2m)', scale: 1.0 },
  { name: 'Overhead (2.9m)', scale: 1.32 },
];

export class GameSettings {
  constructor() {
    this.wavePresetIndex = 1; // Clean Point default
    // +1.0 = Right-hander (peels to surfer's right, -X when facing shore +Z)
    this.breakDirection = 1.0;
    this.leanSensitivity = 1.0;
    // 0.0 = Horizon-locked (highest VR comfort)
    this.horizonTiltFactor = 0.0;
    this.hapticsEnabled = true;
    // 'triggers' = Top hand Index Trigger + Lower hand Middle Grip; 'auto' = Always held
    this.gripMode = 'triggers';

    // Live session telemetry
    this.rideState = 'LINEUP';
    this.boardSpeedMps = 0.0;
    this.currentRideTime = 0.0;
    this.bestRideTime = 0.0;
    this.currentRideDistance = 0.0;
    this.bestRideDistance = 0.0;
    this.topSpeedMps = 0.0;
    this.wavesCaught = 0;
    this.balanceStability = 1.0;
    this.nextWaveEta = 0.0;
    this.isVrActive = false;

    this._listeners = new Set();
  }

  onChange(fn) {
    this._listeners.add(fn);
  }

  _emitChange() {
    for (const fn of this._listeners) fn();
  }

  getWaveHeightScale() {
    return WAVE_PRESETS[this.wavePresetIndex].scale;
  }

  getWavePresetName() {
    return WAVE_PRESETS[this.wavePresetIndex].name;
  }

  cycleWavePreset() {
    this.wavePresetIndex = (this.wavePresetIndex + 1) % WAVE_PRESETS.length;
    this._emitChange();
  }

  toggleBreakDirection() {
    this.breakDirection = -this.breakDirection;
    this._emitChange();
  }

  cycleLeanSensitivity() {
    if (this.leanSensitivity < 0.1) this.leanSensitivity = 0.65;
    else if (this.leanSensitivity < 0.9) this.leanSensitivity = 1.0;
    else if (this.leanSensitivity < 1.35) this.leanSensitivity = 1.45;
    else this.leanSensitivity = 0.0;
    this._emitChange();
  }

  cycleHorizonTilt() {
    if (this.horizonTiltFactor < 0.05) this.horizonTiltFactor = 0.15;
    else if (this.horizonTiltFactor < 0.25) this.horizonTiltFactor = 0.30;
    else this.horizonTiltFactor = 0.0;
    this._emitChange();
  }

  toggleGripMode() {
    this.gripMode = this.gripMode === 'triggers' ? 'auto' : 'triggers';
    this._emitChange();
  }

  recordRideFinished() {
    if (this.currentRideTime > this.bestRideTime) {
      this.bestRideTime = this.currentRideTime;
    }
    if (this.currentRideDistance > this.bestRideDistance) {
      this.bestRideDistance = this.currentRideDistance;
    }
    this.currentRideTime = 0.0;
    this.currentRideDistance = 0.0;
  }
}
