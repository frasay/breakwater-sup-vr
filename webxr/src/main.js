import * as THREE from 'three';
import { GameSettings } from './gameSettings.js';
import { WaveField } from './waveField.js';
import { OceanMesh } from './oceanMesh.js';
import { CoastalEnvironment } from './coastalEnv.js';
import { SupBoard } from './supBoard.js';
import { SupPaddle } from './supPaddle.js';
import { XRSupRig } from './xrRig.js';
import { BoardHud } from './boardHud.js';
import { CoastalAudio } from './coastalAudio.js';

const settings = new GameSettings();
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(76, window.innerWidth / window.innerHeight, 0.05, 450);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

// Build synchronized world & player systems
const waveField = new WaveField(settings);
const oceanMesh = new OceanMesh(waveField);
const coastalEnv = new CoastalEnvironment(waveField, settings);
const supBoard = new SupBoard(waveField, coastalEnv, settings);
const boardHud = new BoardHud(supBoard, settings);
const xrRig = new XRSupRig(renderer, camera, supBoard, boardHud, settings);
const supPaddle = new SupPaddle(waveField, supBoard, xrRig, settings);
const coastalAudio = new CoastalAudio();

scene.add(coastalEnv.group);
scene.add(oceanMesh.group);
scene.add(supBoard.group);
scene.add(boardHud.group);
scene.add(xrRig.originGroup);
scene.add(supPaddle.group);
scene.add(supPaddle.splashGroup);

// Wire feedback hooks
supBoard.onWaveCaught = () => boardHud.showToast('WAVE CAUGHT! CARVE RIGHT ->');
supBoard.onWipedOut = () => boardHud.showToast('WIPEOUT — RECOVERING...');
supBoard.onReset = () => boardHud.showToast('BACK IN LINEUP', 1.8);
xrRig.onStanceCalibrated = () => boardHud.showToast('STANCE CALIBRATED', 1.8);
supPaddle.onBladeWaterEntered = (intensity) => coastalAudio.triggerSplash(intensity);

boardHud.showToast('RIGHT-HAND POINT BREAK — PADDLE TO CATCH!', 3.2);

// --- Landing Overlay & WebXR Session Management ---
const overlay = document.getElementById('overlay');
const vrStatus = document.getElementById('vr-status');
const btnEnterVr = document.getElementById('btn-enter-vr');
const btnDesktop = document.getElementById('btn-desktop');
const floatingBar = document.getElementById('floating-bar');
const btnReenterVr = document.getElementById('btn-reenter-vr');
const btnLineup = document.getElementById('btn-lineup');
const btnMenu = document.getElementById('btn-menu');

let vrSupported = false;

async function checkWebXR() {
  if (!('xr' in navigator)) {
    vrStatus.textContent = 'WebXR not detected in this browser — open this URL in Meta Quest Browser for VR, or try 2D Preview below.';
    return;
  }
  try {
    vrSupported = await navigator.xr.isSessionSupported('immersive-vr');
    if (vrSupported) {
      vrStatus.textContent = 'Meta Quest / WebXR headset ready!';
      btnEnterVr.disabled = false;
      btnReenterVr.style.display = 'inline-block';
    } else {
      vrStatus.textContent = 'No VR headset active — use Meta Quest Browser for VR, or try 2D Desktop Preview.';
    }
  } catch (err) {
    vrStatus.textContent = `WebXR check note: ${err.message}`;
  }
}

async function startVRSession() {
  coastalAudio.start();
  try {
    const session = await navigator.xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'bounded-floor'],
    });
    await renderer.xr.setSession(session);
    overlay.classList.add('hidden');
    floatingBar.classList.remove('visible');
    session.addEventListener('end', () => {
      overlay.classList.remove('hidden');
    });
  } catch (err) {
    vrStatus.textContent = `Could not start VR session: ${err.message}`;
  }
}

btnEnterVr.addEventListener('click', startVRSession);
btnReenterVr.addEventListener('click', startVRSession);
btnDesktop.addEventListener('click', () => {
  coastalAudio.start();
  overlay.classList.add('hidden');
  floatingBar.classList.add('visible');
});
btnLineup.addEventListener('click', () => supBoard.resetToLineup());
btnMenu.addEventListener('click', () => boardHud.toggleMenu());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

checkWebXR();

// --- Main XR-Synced Animation Loop ---
let prevTimeMs = performance.now();
renderer.setAnimationLoop((nowMs) => {
  const delta = Math.min((nowMs - prevTimeMs) / 1000, 0.05);
  prevTimeMs = nowMs;

  if (delta > 0.0) {
    waveField.step(delta);
    supPaddle.step(delta);
    supBoard.step(delta);
    xrRig.step(delta);
    coastalEnv.update();
    oceanMesh.update(delta, supBoard.position);
    boardHud.update(delta);
    coastalAudio.update(delta, supBoard.velocity.length(), supBoard.isRidingWave);
  }

  renderer.render(scene, camera);
});
