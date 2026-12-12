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
 * High-detail 16mm overexposed halftone coastal world with accurate coastal colors:
 * - Overexposed 16mm film sky with sketched clouds, sun bloom & grain
 * - Detailed red-and-white coastal lighthouse with stone plinth, door, portholes, gallery railing, amber Fresnel lantern & copper-verdigris dome
 * - Multi-layered accurately colored breakwater rocks (wet slate, mossy intertidal olive, warm granite/ochre boulders, weathered concrete cap & braced wooden pier pilings)
 * - Offshore sea stacks, golden sandstone headland cliffs, coastal emerald grass, dark pines & wooden bay jetty
 * - Articulated 10-bird flock of coastal seagulls (sculpted body, fanned tail, 2-segment wings with charcoal tips, yellow beak)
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
    this._beaconBeam = null;

    this._buildSkyAndLights();
    this.rebuildGeometry();

    if (this.settings) {
      this.settings.onChange(() => this.rebuildGeometry());
    }
  }

  _buildSkyAndLights() {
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
          float sky_lum = mix(0.98, 0.74, pow(clamp(d.y, 0.0, 1.0), 0.65));

          vec2 cloud_uv = d.xz / (max(d.y, 0.08) + 0.18) * 1.4 + vec2(u_time * 0.012, 0.0);
          float c1 = vnoise(cloud_uv);
          float c2 = vnoise(cloud_uv * 2.4 + vec2(4.1, 1.7));
          float cloud = smoothstep(0.46, 0.72, c1 * 0.65 + c2 * 0.35) * smoothstep(0.03, 0.22, d.y);
          float cloud_edge = smoothstep(0.42, 0.49, c1 * 0.65 + c2 * 0.35) *
            (1.0 - smoothstep(0.49, 0.56, c1 * 0.65 + c2 * 0.35)) * smoothstep(0.04, 0.22, d.y);

          sky_lum = mix(sky_lum, 0.99, cloud * 0.85);
          sky_lum -= cloud_edge * 0.28;

          float sun_dot = max(dot(d, normalize(u_sun_dir)), 0.0);
          float sun_bloom = pow(sun_dot, 16.0) * 0.35 + pow(sun_dot, 110.0) * 0.85;
          sky_lum = clamp(sky_lum + sun_bloom, 0.0, 1.0);

          vec2 sc = gl_FragCoord.xy / 6.0;
          vec2 cell = fract(sc) - 0.5;
          float dot_r = (1.0 - sky_lum) * 0.52;
          float dot_ink = 1.0 - smoothstep(dot_r - 0.12, dot_r + 0.12, length(cell));

          // Subtle bleached coastal sky paper with delicate slate-blue halftone dots
          vec3 paper = vec3(0.97, 0.975, 0.955);
          vec3 sky_dot_ink = vec3(0.18, 0.34, 0.42);
          vec3 col = mix(paper, sky_dot_ink, dot_ink * 0.38);
          col = mix(col, vec3(0.99, 0.99, 0.97), smoothstep(0.90, 0.99, sky_lum));

          float horiz_line = (1.0 - smoothstep(0.0, 0.007, abs(d.y))) * 0.35;
          col -= vec3(horiz_line);

          float frame = floor(u_time * 18.0);
          float grain = (hash21(floor(gl_FragCoord.xy * 0.5) + frame * 13.7) - 0.5) * 0.11;
          col = clamp(col + vec3(grain), 0.05, 1.0);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    this.group.add(new THREE.HemisphereLight(0xffffff, 0x22333b, 1.0));
    const sun = new THREE.DirectionalLight(0xfff8eb, 1.4);
    sun.position.set(45, 72, 52);
    this.group.add(sun);
  }

  rebuildGeometry() {
    while (this.worldRoot.children.length > 0) {
      this.worldRoot.remove(this.worldRoot.children[0]);
    }
    this.rockColliders = [];
    this._birds = [];
    this._beaconBeam = null;

    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    const rng = mulberry32(4207);

    // Accurately colored 16mm halftone coastal materials
    const rockWetSlate = createInkMaterial({ lightColor: 0x5c6b73, inkColor: 0x162026, tone: 0.40, dotScale: 4.5, outline: 0.98, hatch: 0.85 });
    const rockMossy = createInkMaterial({ lightColor: 0x6f8f6b, inkColor: 0x1d3826, tone: 0.55, dotScale: 4.7, outline: 0.95, hatch: 0.72 });
    const rockGranite = createInkMaterial({ lightColor: 0xb8b2a6, inkColor: 0x3b3d40, tone: 0.68, dotScale: 4.8, outline: 0.96, hatch: 0.65 });
    const rockOchre = createInkMaterial({ lightColor: 0xc9b08c, inkColor: 0x4f3f2c, tone: 0.72, dotScale: 4.9, outline: 0.94, hatch: 0.62 });
    const concreteMat = createInkMaterial({ lightColor: 0xe6e2d5, inkColor: 0x4a4d4e, tone: 0.82, dotScale: 5.2, outline: 0.95, hatch: 0.45 });
    const timberMat = createInkMaterial({ lightColor: 0x9c7b59, inkColor: 0x382819, tone: 0.58, dotScale: 4.6, outline: 0.96, hatch: 0.78 });

    // Lighthouse accurate materials
    const lhStone = createInkMaterial({ lightColor: 0xd1cab8, inkColor: 0x3b3730, tone: 0.72, dotScale: 4.6, outline: 0.98, hatch: 0.65 });
    const lhRed = createInkMaterial({ lightColor: 0xd9483b, inkColor: 0x6e1410, tone: 0.68, dotScale: 4.5, outline: 0.98, hatch: 0.62 });
    const lhWhite = createInkMaterial({ lightColor: 0xf7f6f0, inkColor: 0x32373d, tone: 0.92, dotScale: 5.4, outline: 0.95, hatch: 0.22 });
    const lhIron = createInkMaterial({ lightColor: 0x485057, inkColor: 0x121518, tone: 0.34, dotScale: 4.2, outline: 1.0, hatch: 0.85 });
    const lhCopper = createInkMaterial({ lightColor: 0x6ea894, inkColor: 0x1b473a, tone: 0.66, dotScale: 4.6, outline: 0.96, hatch: 0.58 });

    // Headlands & bay materials
    const cliffSandstone = createInkMaterial({ lightColor: 0xcfb284, inkColor: 0x59422a, tone: 0.70, dotScale: 5.0, outline: 0.92, hatch: 0.68 });
    const grassCoastal = createInkMaterial({ lightColor: 0x7ca665, inkColor: 0x204728, tone: 0.74, dotScale: 5.2, outline: 0.85, hatch: 0.45 });
    const pineMat = createInkMaterial({ lightColor: 0x3d6b47, inkColor: 0x10291a, tone: 0.46, dotScale: 4.6, outline: 0.96, hatch: 0.80 });
    const sandMat = createInkMaterial({ lightColor: 0xf0e1bc, inkColor: 0x856d47, tone: 0.88, dotScale: 5.8, outline: 0.50, hatch: 0.22 });

    const rockGeo = new THREE.DodecahedronGeometry(1.0, 1);
    const cragGeo = new THREE.DodecahedronGeometry(1.0, 0);

    // --- 1. Multi-Layered Accurately Colored Rocky Breakwater ---
    const numSpine = 30;
    for (let i = 0; i < numSpine; i++) {
      const t = i / (numSpine - 1);
      const wz = -14.5 + (112.0 + 14.5) * t;
      const wxCenter = (26.5 + Math.sin(t * 2.5) * 1.4 + t * 4.0) * bdir;

      // Wet charcoal-slate tidal foundation
      const baseR = 4.5 + (6.4 - 4.5) * t;
      const baseRock = new THREE.Mesh(rockGeo, rockWetSlate);
      baseRock.scale.set(baseR * 1.18, 2.2 + 1.4 * t, baseR * 1.28);
      baseRock.position.set(wxCenter, -0.45, wz);
      baseRock.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
      this.worldRoot.add(baseRock);

      this.rockColliders.push({ x: wxCenter, z: wz, r: baseR * 1.15 });

      // Intertidal mossy sea-ledge rocks flanking the wave side
      const mossRock = new THREE.Mesh(cragGeo, rockMossy);
      mossRock.scale.set(2.4 + rng() * 1.4, 1.3 + rng() * 0.7, 2.6 + rng() * 1.5);
      mossRock.position.set(wxCenter - (3.2 + rng() * 1.6) * bdir, 0.35, wz + (rng() - 0.5) * 2.2);
      mossRock.rotation.set((rng() - 0.5) * 0.4, rng() * 6.28, (rng() - 0.5) * 0.4);
      this.worldRoot.add(mossRock);

      // Upper granite & warm ochre coastal armor boulders (3 per segment)
      for (let j = 0; j < 3; j++) {
        const boulder = new THREE.Mesh(cragGeo, (i + j) % 2 === 0 ? rockGranite : rockOchre);
        const sx = 1.8 + rng() * 2.1;
        const sy = 1.4 + rng() * 1.8;
        const sz = 1.9 + rng() * 2.1;
        boulder.scale.set(sx, sy, sz);
        const ox = (rng() * 5.6 - 2.8) * bdir;
        const oz = rng() * 4.6 - 2.3;
        boulder.position.set(wxCenter + ox, sy * 0.42 + 0.55 + rng() * 1.0, wz + oz);
        boulder.rotation.set((rng() - 0.5) * 0.65, rng() * Math.PI * 2, (rng() - 0.5) * 0.65);
        this.worldRoot.add(boulder);
      }

      // Weathered stone/concrete walkway blocks & iron bollards along breakwater crest
      if (i >= 1 && i % 2 === 0) {
        const capBlock = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.85, 5.1), concreteMat);
        capBlock.position.set(wxCenter, 2.75 + t * 0.75, wz);
        capBlock.rotation.y = (rng() - 0.5) * 0.10;
        this.worldRoot.add(capBlock);

        if (i % 4 === 0) {
          const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.24, 0.65, 8), lhIron);
          bollard.position.set(wxCenter - 1.0 * bdir, 3.45 + t * 0.75, wz);
          this.worldRoot.add(bollard);
        }
      }

      // Inner sheltered channel braced wooden pier pilings
      if (i > 3 && i % 3 === 0) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 5.4, 8), timberMat);
        piling.position.set(wxCenter + 6.5 * bdir, 1.4, wz);
        piling.rotation.z = (rng() - 0.5) * 0.06;
        this.worldRoot.add(piling);
      }
    }

    // --- 2. Detailed Red-and-White Coastal Lighthouse at Breakwater Tip ---
    this._buildDetailedLighthouse(bdir, lhStone, lhRed, lhWhite, lhIron, lhCopper, timberMat);

    // --- 3. Offshore Sea Stacks & Reef Outcrops ---
    const seaStacks = [
      { x: 42 * bdir, z: -26, sx: 4.8, sy: 7.2, sz: 4.4 },
      { x: 49 * bdir, z: -18, sx: 3.4, sy: 4.2, sz: 3.5 },
      { x: -96 * bdir, z: 76, sx: 6.4, sy: 9.8, sz: 5.6 },
    ];
    for (const st of seaStacks) {
      const m = new THREE.Mesh(cragGeo, rockGranite);
      m.position.set(st.x, st.sy * 0.26, st.z);
      m.scale.set(st.sx, st.sy, st.sz);
      m.rotation.set(0.1, rng() * 6.0, -0.1);
      this.worldRoot.add(m);

      const base = new THREE.Mesh(rockGeo, rockWetSlate);
      base.position.set(st.x, -0.2, st.z);
      base.scale.set(st.sx * 1.2, 1.5, st.sz * 1.2);
      this.worldRoot.add(base);
    }

    // --- 4. Layered Golden Sandstone Headland Cliffs, Coastal Pines & Bay Jetty ---
    const headlands = [
      { p: [66 * bdir, 10.5, 126], s: [44, 23, 28] },
      { p: [24 * bdir, 7.2, 144], s: [38, 15, 24] },
      { p: [-26 * bdir, 6.8, 150], s: [48, 13, 26] },
      { p: [-84 * bdir, 12.5, 138], s: [48, 21, 30] },
      { p: [-142 * bdir, 17.0, 114], s: [46, 29, 36] },
    ];
    const pineCone = new THREE.ConeGeometry(1.7, 5.4, 7);
    const trunkCyl = new THREE.CylinderGeometry(0.28, 0.36, 2.2, 6);
    for (const h of headlands) {
      const cliff = new THREE.Mesh(cragGeo, cliffSandstone);
      cliff.position.set(h.p[0], h.p[1], h.p[2]);
      cliff.scale.set(h.s[0], h.s[1], h.s[2]);
      this.worldRoot.add(cliff);

      const cap = new THREE.Mesh(rockGeo, grassCoastal);
      cap.position.set(h.p[0], h.p[1] + h.s[1] * 0.42, h.p[2] + 2.0);
      cap.scale.set(h.s[0] * 0.90, h.s[1] * 0.48, h.s[2] * 0.86);
      this.worldRoot.add(cap);

      for (let tIdx = 0; tIdx < 6; tIdx++) {
        const tx = h.p[0] + (rng() - 0.5) * h.s[0] * 0.85;
        const tz = h.p[2] + (rng() - 0.5) * h.s[2] * 0.48;
        const ty = h.p[1] + h.s[1] * 0.68;
        const sc = 0.85 + rng() * 0.95;

        const trunk = new THREE.Mesh(trunkCyl, timberMat);
        trunk.position.set(tx, ty - 1.2 * sc, tz);
        trunk.scale.setScalar(sc);
        this.worldRoot.add(trunk);

        const foliage = new THREE.Mesh(pineCone, pineMat);
        foliage.position.set(tx, ty + 1.4 * sc, tz);
        foliage.scale.set(sc, sc * (1.0 + rng() * 0.35), sc);
        this.worldRoot.add(foliage);
      }
    }

    const beach = new THREE.Mesh(new THREE.BoxGeometry(270, 2.2, 28), sandMat);
    beach.position.set(-25 * bdir, -0.3, 122);
    this.worldRoot.add(beach);

    // Weathered timber bay jetty & small coastal surf shack
    const jetty = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.45, 24), timberMat);
    jetty.position.set(-38 * bdir, 1.35, 108);
    this.worldRoot.add(jetty);

    const shack = new THREE.Mesh(new THREE.BoxGeometry(6.0, 3.6, 4.5), lhWhite);
    shack.position.set(-38 * bdir, 2.6, 124);
    this.worldRoot.add(shack);
    const shackRoof = new THREE.Mesh(new THREE.ConeGeometry(4.8, 2.2, 4), lhRed);
    shackRoof.position.set(-38 * bdir, 5.4, 124);
    shackRoof.rotation.y = Math.PI * 0.25;
    this.worldRoot.add(shackRoof);

    // --- 5. Accurately Colored Lineup Channel Buoy ---
    this.lineupBuoy = new THREE.Group();
    this.lineupBuoy.position.set(16.5 * bdir, 0, -15.0);
    this.worldRoot.add(this.lineupBuoy);

    const buoyBase = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.48, 0.85, 10), lhRed);
    buoyBase.position.y = 0.25;
    this.lineupBuoy.add(buoyBase);

    const buoyBand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.45, 10), lhWhite);
    buoyBand.position.y = 0.85;
    this.lineupBuoy.add(buoyBand);

    const buoyCage = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.42, 6), lhIron);
    buoyCage.position.y = 1.25;
    this.lineupBuoy.add(buoyCage);

    // --- 6. Detailed Articulated Coastal Seagulls (10-Bird Soaring Flock) ---
    this._buildDetailedSeagulls(bdir, lhWhite, lhIron);
  }

  _buildDetailedLighthouse(bdir, lhStone, lhRed, lhWhite, lhIron, lhCopper, timberMat) {
    const lh = new THREE.Group();
    lh.position.set(26.5 * bdir, 2.4, -13.8);
    this.worldRoot.add(lh);

    // Stepped granite stone masonry foundation + 4 corner buttresses
    const plinth1 = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.65, 1.5, 10), lhStone);
    plinth1.position.y = 0.75;
    lh.add(plinth1);

    const plinth2 = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 2.15, 1.0, 10), lhStone);
    plinth2.position.y = 1.95;
    lh.add(plinth2);

    // Heavy timber arched entrance door facing shore/channel
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.65, 0.35), lhStone);
    doorFrame.position.set(-1.65 * bdir, 2.15, 0.4);
    doorFrame.rotation.y = 0.3 * bdir;
    lh.add(doorFrame);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.70, 1.42, 0.42), timberMat);
    door.position.set(-1.65 * bdir, 2.10, 0.4);
    door.rotation.y = 0.3 * bdir;
    lh.add(door);

    // Alternating crimson-red & crisp-white tapered lighthouse tower bands
    const bands = [
      { y: 3.55, h: 2.2, rTop: 1.48, rBot: 1.68, mat: lhWhite },
      { y: 5.55, h: 1.85, rTop: 1.32, rBot: 1.48, mat: lhRed },
      { y: 7.40, h: 1.90, rTop: 1.18, rBot: 1.32, mat: lhWhite },
      { y: 9.05, h: 1.45, rTop: 1.08, rBot: 1.18, mat: lhRed },
    ];
    for (const b of bands) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(b.rTop, b.rBot, b.h, 14), b.mat);
      m.position.y = b.y;
      lh.add(m);
    }

    // Inset dark-framed porthole windows climbing the tower
    const windowHeights = [4.0, 6.2, 8.1];
    for (let w = 0; w < windowHeights.length; w++) {
      const ang = (w * 1.1 + 0.6) * bdir;
      const rad = 1.48 - w * 0.14;
      const win = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 10), lhIron);
      win.position.set(Math.cos(ang) * rad, windowHeights[w], Math.sin(ang) * rad);
      win.rotation.z = Math.PI * 0.5;
      win.rotation.y = -ang;
      lh.add(win);
    }

    // Black-iron cantilevered lantern gallery deck + vertical railing posts + handrail
    const galleryDeck = new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.25, 0.34, 14), lhIron);
    galleryDeck.position.y = 9.95;
    lh.add(galleryDeck);

    const railRing = new THREE.Mesh(new THREE.TorusGeometry(1.52, 0.055, 6, 18), lhIron);
    railRing.rotation.x = Math.PI * 0.5;
    railRing.position.y = 10.75;
    lh.add(railRing);

    const postGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.78, 6);
    for (let p = 0; p < 10; p++) {
      const a = (p / 10) * Math.PI * 2;
      const post = new THREE.Mesh(postGeo, lhIron);
      post.position.set(Math.cos(a) * 1.52, 10.36, Math.sin(a) * 1.52);
      lh.add(post);
    }

    // Warm amber glowing Fresnel lantern glass room + vertical mullions
    const lanternGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.86, 0.86, 1.35, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe8a3 })
    );
    lanternGlass.position.y = 10.78;
    lh.add(lanternGlass);

    for (let m = 0; m < 6; m++) {
      const a = (m / 6) * Math.PI * 2;
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.38, 0.07), lhIron);
      mullion.position.set(Math.cos(a) * 0.88, 10.78, Math.sin(a) * 0.88);
      lh.add(mullion);
    }

    // Subtle rotating warm lighthouse beam cone
    const beamGroup = new THREE.Group();
    beamGroup.position.y = 10.8;
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamCone = new THREE.Mesh(new THREE.ConeGeometry(2.8, 22, 12, 1, true), beamMat);
    beamCone.rotation.z = Math.PI * 0.5;
    beamCone.position.x = 11.0;
    beamGroup.add(beamCone);
    lh.add(beamGroup);
    this._beaconBeam = beamGroup;

    // Weathered verdigris-copper conical lantern roof + finial lightning rod
    const dome = new THREE.Mesh(new THREE.ConeGeometry(1.12, 1.25, 12), lhCopper);
    dome.position.y = 12.05;
    lh.add(dome);

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.95, 6), lhIron);
    spire.position.y = 13.0;
    lh.add(spire);
  }

  _buildDetailedSeagulls(bdir, whiteMat, darkMat) {
    const beakMat = createInkMaterial({ lightColor: 0xf7c948, inkColor: 0x7d4e08, tone: 0.88, dotScale: 4.2, outline: 0.9, hatch: 0.2 });
    const greyWingMat = createInkMaterial({ lightColor: 0xd9dee3, inkColor: 0x3b4854, tone: 0.78, dotScale: 4.6, outline: 0.94, hatch: 0.4 });

    for (let b = 0; b < 10; b++) {
      const bird = new THREE.Group();

      // Tapered gull body (torso + breast)
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), whiteMat);
      body.scale.set(0.75, 0.65, 2.35);
      bird.add(body);

      // Sculpted head + bright golden-yellow beak
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), whiteMat);
      head.position.set(0, 0.06, -0.52);
      bird.add(head);

      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.22, 6), beakMat);
      beak.rotation.x = -Math.PI * 0.5;
      beak.position.set(0, 0.04, -0.70);
      bird.add(beak);

      // Fanned white tail feathers with dark terminal band
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.34), whiteMat);
      tail.position.set(0, 0.02, 0.54);
      bird.add(tail);

      // Left articulated 2-segment wing (inner grey-white + angled outer with black primary tip)
      const leftInnerPivot = new THREE.Group();
      leftInnerPivot.position.set(-0.14, 0.04, -0.04);
      const lInner = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.045, 0.28), greyWingMat);
      lInner.position.x = -0.34;
      leftInnerPivot.add(lInner);

      const leftOuterPivot = new THREE.Group();
      leftOuterPivot.position.set(-0.66, 0, 0);
      const lOuter = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.036, 0.22), greyWingMat);
      lOuter.position.set(-0.26, 0, 0.04);
      lOuter.rotation.y = 0.14;
      const lTip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.032, 0.17), darkMat);
      lTip.position.set(-0.60, 0, 0.08);
      lTip.rotation.y = 0.20;
      leftOuterPivot.add(lOuter, lTip);
      leftInnerPivot.add(leftOuterPivot);
      bird.add(leftInnerPivot);

      // Right articulated 2-segment wing
      const rightInnerPivot = new THREE.Group();
      rightInnerPivot.position.set(0.14, 0.04, -0.04);
      const rInner = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.045, 0.28), greyWingMat);
      rInner.position.x = 0.34;
      rightInnerPivot.add(rInner);

      const rightOuterPivot = new THREE.Group();
      rightOuterPivot.position.set(0.66, 0, 0);
      const rOuter = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.036, 0.22), greyWingMat);
      rOuter.position.set(0.26, 0, 0.04);
      rOuter.rotation.y = -0.14;
      const rTip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.032, 0.17), darkMat);
      rTip.position.set(0.60, 0, 0.08);
      rTip.rotation.y = -0.20;
      rightOuterPivot.add(rOuter, rTip);
      rightInnerPivot.add(rightOuterPivot);
      bird.add(rightInnerPivot);

      const scale = 0.85 + (b % 3) * 0.18;
      bird.scale.setScalar(scale);
      this.worldRoot.add(bird);

      this._birds.push({
        group: bird,
        leftInnerPivot,
        leftOuterPivot,
        rightInnerPivot,
        rightOuterPivot,
        centerX: (14 + (b - 4) * 5.5) * bdir,
        centerZ: -12 + b * 9.5,
        radius: 13 + (b % 4) * 5.5,
        altitude: 10.5 + (b % 4) * 3.8,
        speed: 0.25 + (b % 3) * 0.08,
        phase: b * 0.95,
        clockwise: b % 2 === 0 ? 1 : -1,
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

    if (this._beaconBeam) {
      this._beaconBeam.rotation.y = timeSec * 0.55;
    }

    for (const b of this._birds) {
      const ang = timeSec * b.speed * b.clockwise + b.phase;
      const x = b.centerX + Math.cos(ang) * b.radius;
      const z = b.centerZ + Math.sin(ang) * b.radius;
      const y = b.altitude + Math.sin(timeSec * 1.1 + b.phase) * 1.1;
      b.group.position.set(x, y, z);

      // Face tangent direction of flight and bank gracefully into the turn
      const dx = -Math.sin(ang) * b.clockwise;
      const dz = Math.cos(ang) * b.clockwise;
      b.group.rotation.order = 'YXZ';
      b.group.rotation.y = Math.atan2(-dx, -dz);
      b.group.rotation.z = -0.22 * b.clockwise;

      // Glide intermittently with realistic 2-segment phase-lagged wing flaps
      const glideCycle = Math.sin(timeSec * 0.55 + b.phase);
      const flapAmp = glideCycle > -0.15 ? 0.42 : 0.06;
      const innerFlap = Math.sin(timeSec * 4.8 + b.phase * 2.0) * flapAmp;
      const outerFlap = Math.sin(timeSec * 4.8 + b.phase * 2.0 - 0.85) * flapAmp * 1.15 - 0.14;

      b.leftInnerPivot.rotation.z = innerFlap;
      b.rightInnerPivot.rotation.z = -innerFlap;
      b.leftOuterPivot.rotation.z = outerFlap;
      b.rightOuterPivot.rotation.z = -outerFlap;
    }
  }
}
