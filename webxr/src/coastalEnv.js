import * as THREE from 'three';
import { createInkMaterial, inkSharedUniforms } from './inkMaterial.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Detailed 16mm monochrome overexposed coastal landscape:
 * - Overexposed paper-white 16mm film sky with halftone clouds, sun bloom & grain
 * - Multi-tiered rocky basalt breakwater with concrete cap blocks & wooden inner pier pilings
 * - Striped lighthouse / channel beacon with lantern gallery railing at the breakwater tip
 * - Offshore sea stacks & reef outcrops
 * - Layered coastal headland cliffs with jagged strata, silhouetted pines & distant wooden jetty
 * - Animated circling seabirds (gulls) & monochrome lineup buoy
 */
export class CoastalEnvironment {
  constructor(waveField, settings) {
    this.waveField = waveField;
    this.settings = settings;
    this.group = new THREE.Group();
    this.worldRoot = new THREE.Group();
    this.group.add(this.worldRoot);

    this.rockColliders = [];
    this.lineupBuoy = null;
    this._birds = [];

    this._buildSkyAndLights();
    this.rebuildGeometry();

    if (this.settings) {
      this.settings.onChange(() => this.rebuildGeometry());
    }
  }

  _buildSkyAndLights() {
    // Overexposed 16mm B&W halftone sky dome with sketchy drifting clouds & film grain
    const skyGeo = new THREE.SphereGeometry(360, 28, 18);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        u_time: inkSharedUniforms.u_time,
        u_sun_dir: inkSharedUniforms.u_sun_dir,
      },
      vertexShader: /* glsl */ `
        varying vec3 v_dir;
        void main() {
          v_dir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float u_time;
        uniform vec3 u_sun_dir;
        varying vec3 v_dir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          vec3 d = normalize(v_dir);
          // Overexposed bright paper-white horizon graduating to soft halftone zenith
          float sky_lum = mix(0.98, 0.72, pow(clamp(d.y, 0.0, 1.0), 0.65));

          // Sketched cloud bands drifting slowly across the sky
          vec2 cloud_uv = d.xz / (max(d.y, 0.08) + 0.18) * 1.4 + vec2(u_time * 0.012, 0.0);
          float c1 = vnoise(cloud_uv);
          float c2 = vnoise(cloud_uv * 2.4 + vec2(4.1, 1.7));
          float cloud = smoothstep(0.46, 0.72, c1 * 0.65 + c2 * 0.35) * smoothstep(0.03, 0.22, d.y);
          float cloud_edge = smoothstep(0.42, 0.49, c1 * 0.65 + c2 * 0.35) * (1.0 - smoothstep(0.49, 0.56, c1 * 0.65 + c2 * 0.35)) * smoothstep(0.04, 0.22, d.y);

          sky_lum = mix(sky_lum, 0.99, cloud * 0.85);
          sky_lum -= cloud_edge * 0.32; // Pencil-drawn cloud undersides

          // Overexposed blown-out 16mm sun bloom
          float sun_dot = max(dot(d, normalize(u_sun_dir)), 0.0);
          float sun_bloom = pow(sun_dot, 16.0) * 0.35 + pow(sun_dot, 110.0) * 0.85;
          sky_lum = clamp(sky_lum + sun_bloom, 0.0, 1.0);

          // Subtle halftone dot sky texture in upper zenith
          vec2 sc = gl_FragCoord.xy / 6.0;
          vec2 cell = fract(sc) - 0.5;
          float dot_r = (1.0 - sky_lum) * 0.55;
          float dot_ink = 1.0 - smoothstep(dot_r - 0.12, dot_r + 0.12, length(cell));
          float paper = mix(0.98, 0.14, dot_ink * 0.52);
          paper = mix(paper, 0.99, smoothstep(0.90, 0.99, sky_lum));

          // Crisp pencil horizon line
          float horiz_line = (1.0 - smoothstep(0.0, 0.008, abs(d.y))) * 0.45;
          paper -= horiz_line;

          // 18fps 16mm film grain + faint vertical celluloid flicker
          float frame = floor(u_time * 18.0);
          float grain = (hash21(floor(gl_FragCoord.xy * 0.5) + frame * 13.7) - 0.5) * 0.12;

          float bw = clamp(paper + grain, 0.05, 1.0);
          gl_FragColor = vec4(bw, bw * 0.995, bw * 0.98, 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    const hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1.0);
    this.group.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(45, 72, 52);
    this.group.add(sun);
  }

  rebuildGeometry() {
    while (this.worldRoot.children.length > 0) {
      this.worldRoot.remove(this.worldRoot.children[0]);
    }
    this.rockColliders = [];
    this._birds = [];

    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    const rng = mulberry32(4207);

    // High-contrast 16mm monochrome materials
    const rockDark = createInkMaterial({ tone: 0.34, contrast: 1.38, dotScale: 4.8, outline: 0.98, hatch: 0.80 });
    const rockMid = createInkMaterial({ tone: 0.56, contrast: 1.32, dotScale: 5.0, outline: 0.95, hatch: 0.65 });
    const rockWet = createInkMaterial({ tone: 0.18, contrast: 1.45, dotScale: 4.5, outline: 1.0, hatch: 0.90 });
    const concreteMat = createInkMaterial({ tone: 0.84, contrast: 1.25, dotScale: 5.4, outline: 0.95, hatch: 0.45 });
    const woodMat = createInkMaterial({ tone: 0.40, contrast: 1.35, dotScale: 4.6, outline: 0.96, hatch: 0.78 });
    const cliffMat = createInkMaterial({ tone: 0.52, contrast: 1.30, dotScale: 5.2, outline: 0.92, hatch: 0.72 });
    const grassMat = createInkMaterial({ tone: 0.74, contrast: 1.26, dotScale: 5.5, outline: 0.85, hatch: 0.40 });
    const pineMat = createInkMaterial({ tone: 0.16, contrast: 1.45, dotScale: 4.6, outline: 1.0, hatch: 0.85 });
    const sandMat = createInkMaterial({ tone: 0.92, contrast: 1.22, dotScale: 6.0, outline: 0.55, hatch: 0.25 });
    const stripeDark = createInkMaterial({ tone: 0.10, contrast: 1.5, dotScale: 4.5, outline: 1.0, hatch: 0.90 });
    const stripeLight = createInkMaterial({ tone: 0.96, contrast: 1.3, dotScale: 5.5, outline: 0.95, hatch: 0.20 });

    const rockGeo = new THREE.DodecahedronGeometry(1.0, 1);
    const cragGeo = new THREE.DodecahedronGeometry(1.0, 0);

    // --- 1. Detailed Multi-Tiered Rocky Breakwater Spine ---
    const numSpine = 28;
    for (let i = 0; i < numSpine; i++) {
      const t = i / (numSpine - 1);
      const wz = -14.5 + (112.0 + 14.5) * t;
      const wxCenter = (26.5 + Math.sin(t * 2.5) * 1.4 + t * 4.0) * bdir;

      // Wet dark armor foundation boulder
      const baseR = 4.4 + (6.4 - 4.4) * t;
      const baseRock = new THREE.Mesh(rockGeo, rockWet);
      baseRock.scale.set(baseR * 1.18, 2.3 + 1.4 * t, baseR * 1.28);
      baseRock.position.set(wxCenter, -0.35, wz);
      baseRock.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
      this.worldRoot.add(baseRock);

      this.rockColliders.push({ x: wxCenter, z: wz, r: baseR * 1.15 });

      // Jagged stacked armor boulders (3 per segment for rich silhouette)
      for (let j = 0; j < 3; j++) {
        const boulder = new THREE.Mesh(cragGeo, (i + j) % 2 === 0 ? rockDark : rockMid);
        const sx = 1.9 + rng() * 2.2;
        const sy = 1.5 + rng() * 1.9;
        const sz = 2.0 + rng() * 2.2;
        boulder.scale.set(sx, sy, sz);
        const ox = (rng() * 5.8 - 2.9) * bdir;
        const oz = rng() * 4.8 - 2.4;
        boulder.position.set(wxCenter + ox, sy * 0.42 + 0.35 + rng() * 1.1, wz + oz);
        boulder.rotation.set((rng() - 0.5) * 0.7, rng() * Math.PI * 2, (rng() - 0.5) * 0.7);
        this.worldRoot.add(boulder);
      }

      // Weathered concrete cap walkway blocks along top spine
      if (i >= 1 && i % 2 === 0) {
        const capBlock = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.9, 5.2), concreteMat);
        capBlock.position.set(wxCenter, 2.6 + t * 0.8, wz);
        capBlock.rotation.y = (rng() - 0.5) * 0.14;
        this.worldRoot.add(capBlock);
      }

      // Inner sheltered-channel weathered wooden pilings & mooring posts
      if (i > 4 && i % 3 === 0) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 5.2, 7), woodMat);
        piling.position.set(wxCenter + 6.4 * bdir, 1.4, wz);
        piling.rotation.z = (rng() - 0.5) * 0.08;
        this.worldRoot.add(piling);
      }
    }

    // --- 2. Detailed Striped Lighthouse / Channel Marker Beacon at Breakwater Tip ---
    const beacon = new THREE.Group();
    beacon.position.set(26.5 * bdir, 2.6, -13.8);
    this.worldRoot.add(beacon);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.85, 1.4, 8), concreteMat);
    plinth.position.y = 0.7;
    beacon.add(plinth);

    const tier1 = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.25, 2.2, 12), stripeLight);
    tier1.position.y = 2.4;
    beacon.add(tier1);

    const tier2 = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.05, 1.6, 12), stripeDark);
    tier2.position.y = 4.3;
    beacon.add(tier2);

    const tier3 = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.92, 1.1, 12), stripeLight);
    tier3.position.y = 5.65;
    beacon.add(tier3);

    // Lantern gallery deck & dark roof dome
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.12, 0.25, 12), stripeDark);
    gallery.position.y = 6.3;
    beacon.add(gallery);

    const lamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.56, 0.56, 0.95, 10),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    lamp.position.y = 6.9;
    beacon.add(lamp);

    const dome = new THREE.Mesh(new THREE.ConeGeometry(0.82, 0.9, 10), stripeDark);
    dome.position.y = 7.8;
    beacon.add(dome);

    // --- 3. Offshore Sea Stacks & Point Reef Outcrops ---
    const seaStacks = [
      { x: 42 * bdir, z: -26, sx: 4.5, sy: 6.5, sz: 4.2 },
      { x: 48 * bdir, z: -18, sx: 3.2, sy: 3.8, sz: 3.4 },
      { x: -96 * bdir, z: 76, sx: 6.2, sy: 9.0, sz: 5.5 },
    ];
    for (const st of seaStacks) {
      const m = new THREE.Mesh(cragGeo, rockDark);
      m.position.set(st.x, st.sy * 0.25, st.z);
      m.scale.set(st.sx, st.sy, st.sz);
      m.rotation.set(0.1, rng() * 6.0, -0.1);
      this.worldRoot.add(m);
    }

    // --- 4. Layered Coastal Headland Cliffs, Silhouetted Pines & Sandy Bay ---
    const headlands = [
      { p: [66 * bdir, 10.0, 126], s: [42, 22, 28] },
      { p: [24 * bdir, 7.0, 144], s: [36, 14, 24] },
      { p: [-26 * bdir, 6.5, 150], s: [48, 12.5, 26] },
      { p: [-84 * bdir, 12.0, 138], s: [48, 20, 30] },
      { p: [-142 * bdir, 16.5, 114], s: [46, 28, 36] },
    ];
    const pineGeo = new THREE.ConeGeometry(1.6, 5.2, 6);
    for (const h of headlands) {
      const cliff = new THREE.Mesh(cragGeo, cliffMat);
      cliff.position.set(h.p[0], h.p[1], h.p[2]);
      cliff.scale.set(h.s[0], h.s[1], h.s[2]);
      this.worldRoot.add(cliff);

      const cap = new THREE.Mesh(rockGeo, grassMat);
      cap.position.set(h.p[0], h.p[1] + h.s[1] * 0.42, h.p[2] + 2.0);
      cap.scale.set(h.s[0] * 0.90, h.s[1] * 0.48, h.s[2] * 0.86);
      this.worldRoot.add(cap);

      // Silhouetted coastal pines / cypress trees along cliff ridges
      for (let tIdx = 0; tIdx < 5; tIdx++) {
        const tree = new THREE.Mesh(pineGeo, pineMat);
        const tx = h.p[0] + (rng() - 0.5) * h.s[0] * 0.85;
        const tz = h.p[2] + (rng() - 0.5) * h.s[2] * 0.5;
        const sc = 0.8 + rng() * 0.9;
        tree.scale.set(sc, sc * (1.0 + rng() * 0.4), sc);
        tree.position.set(tx, h.p[1] + h.s[1] * 0.72, tz);
        this.worldRoot.add(tree);
      }
    }

    const beach = new THREE.Mesh(new THREE.BoxGeometry(270, 2.2, 28), sandMat);
    beach.position.set(-25 * bdir, -0.3, 122);
    this.worldRoot.add(beach);

    // Distant wooden bay jetty pier for extra depth cues
    const jetty = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.5, 22), woodMat);
    jetty.position.set(-38 * bdir, 1.3, 108);
    this.worldRoot.add(jetty);

    // --- 5. High-Contrast Monochrome Lineup Reference Buoy ---
    this.lineupBuoy = new THREE.Group();
    this.lineupBuoy.position.set(16.5 * bdir, 0, -15.0);
    this.worldRoot.add(this.lineupBuoy);

    const buoyBase = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.46, 0.85, 10), stripeDark);
    buoyBase.position.y = 0.25;
    this.lineupBuoy.add(buoyBase);

    const buoyBand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.45, 10), stripeLight);
    buoyBand.position.y = 0.85;
    this.lineupBuoy.add(buoyBand);

    const buoyTop = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), stripeDark);
    buoyTop.position.y = 1.25;
    this.lineupBuoy.add(buoyTop);

    // --- 6. Animated Sketched Seabirds Circling Above the Breakwater Point ---
    const wingGeo = new THREE.BoxGeometry(1.1, 0.06, 0.26);
    for (let b = 0; b < 6; b++) {
      const bird = new THREE.Group();
      const leftW = new THREE.Mesh(wingGeo, stripeDark);
      leftW.position.x = -0.5;
      const rightW = new THREE.Mesh(wingGeo, stripeDark);
      rightW.position.x = 0.5;
      bird.add(leftW, rightW);
      this.worldRoot.add(bird);
      this._birds.push({
        group: bird,
        leftW,
        rightW,
        centerX: (18 + b * 4) * bdir,
        centerZ: -8 + b * 12,
        radius: 14 + b * 4.5,
        altitude: 14 + (b % 3) * 4.5,
        speed: 0.28 + (b % 3) * 0.08,
        phase: b * 1.2,
      });
    }
  }

  update(timeSec = 0) {
    if (this.lineupBuoy && this.waveField) {
      const sample = this.waveField.sampleFull(this.lineupBuoy.position.x, this.lineupBuoy.position.z);
      this.lineupBuoy.position.y = sample.height;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), sample.normal);
      this.lineupBuoy.quaternion.copy(q);
    }

    for (const b of this._birds) {
      const ang = timeSec * b.speed + b.phase;
      const x = b.centerX + Math.cos(ang) * b.radius;
      const z = b.centerZ + Math.sin(ang) * b.radius;
      const y = b.altitude + Math.sin(timeSec * 1.4 + b.phase) * 0.9;
      b.group.position.set(x, y, z);
      b.group.rotation.y = -ang;
      const flap = Math.sin(timeSec * 5.2 + b.phase * 2.0) * 0.34;
      b.leftW.rotation.z = flap;
      b.rightW.rotation.z = -flap;
    }
  }
}
