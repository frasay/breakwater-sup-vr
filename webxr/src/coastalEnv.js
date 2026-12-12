import * as THREE from 'three';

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
 * Crisp stylized coastal world:
 * - Gradient sunlit sky dome & warm directional sunlight
 * - Rocky basalt breakwater running out to the red/white channel beacon tip
 * - Distant green-capped coastal headland cliffs & sandy bay shoreline
 * - Bobbing orange lineup reference buoy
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

    this._buildSkyAndLights();
    this.rebuildGeometry();

    if (this.settings) {
      this.settings.onChange(() => this.rebuildGeometry());
    }
  }

  _buildSkyAndLights() {
    // Stylized coastal gradient sky dome
    const skyGeo = new THREE.SphereGeometry(360, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        u_top: { value: new THREE.Color(0x2884d6) },
        u_horizon: { value: new THREE.Color(0xaddcf5) },
        u_bottom: { value: new THREE.Color(0x0c3d59) },
        u_sun_dir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
      },
      vertexShader: /* glsl */ `
        varying vec3 v_dir;
        void main() {
          v_dir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 u_top;
        uniform vec3 u_horizon;
        uniform vec3 u_bottom;
        uniform vec3 u_sun_dir;
        varying vec3 v_dir;
        void main() {
          vec3 d = normalize(v_dir);
          vec3 col = d.y >= 0.0
            ? mix(u_horizon, u_top, pow(clamp(d.y, 0.0, 1.0), 0.55))
            : mix(u_horizon, u_bottom, clamp(-d.y * 2.5, 0.0, 1.0));
          float sun = pow(max(dot(d, normalize(u_sun_dir)), 0.0), 120.0);
          col += vec3(1.0, 0.96, 0.80) * sun * 1.4;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    const hemi = new THREE.HemisphereLight(0xbde4ff, 0x164e63, 0.95);
    this.group.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff5e0, 1.55);
    sun.position.set(45, 72, 52);
    this.group.add(sun);
  }

  rebuildGeometry() {
    while (this.worldRoot.children.length > 0) {
      this.worldRoot.remove(this.worldRoot.children[0]);
    }
    this.rockColliders = [];

    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    const rng = mulberry32(4207);

    const rockDark = new THREE.MeshStandardMaterial({ color: 0x3d4247, roughness: 0.9, flatShading: true });
    const rockWarm = new THREE.MeshStandardMaterial({ color: 0x5c574f, roughness: 0.86, flatShading: true });
    const rockWet = new THREE.MeshStandardMaterial({ color: 0x242b30, roughness: 0.45, flatShading: true });
    const cliffMat = new THREE.MeshStandardMaterial({ color: 0x635b4d, roughness: 0.92, flatShading: true });
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x3e7a42, roughness: 0.88, flatShading: true });
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xd6c49c, roughness: 0.86 });
    const beaconRed = new THREE.MeshStandardMaterial({ color: 0xdb2e29, roughness: 0.4 });
    const beaconWhite = new THREE.MeshStandardMaterial({ color: 0xf2f5fa, roughness: 0.42 });

    const rockGeo = new THREE.DodecahedronGeometry(1.0, 0);

    // --- Rocky Breakwater Spine (shore z=+108 out to point tip z=-14) ---
    const numSpine = 24;
    for (let i = 0; i < numSpine; i++) {
      const t = i / (numSpine - 1);
      const wz = -14.0 + (108.0 + 14.0) * t;
      const wxCenter = (26.5 + Math.sin(t * 2.5) * 1.4 + t * 4.0) * bdir;

      const baseR = 4.4 + (6.2 - 4.4) * t;
      const baseRock = new THREE.Mesh(rockGeo, rockWet);
      baseRock.scale.set(baseR * 1.15, 2.3 + 1.3 * t, baseR * 1.25);
      baseRock.position.set(wxCenter, -0.4, wz);
      baseRock.rotation.set((rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
      this.worldRoot.add(baseRock);

      this.rockColliders.push({ x: wxCenter, z: wz, r: baseR * 1.15 });

      for (let j = 0; j < 2; j++) {
        const boulder = new THREE.Mesh(rockGeo, (i + j) % 2 === 0 ? rockDark : rockWarm);
        const sx = 2.2 + rng() * 1.9;
        const sy = 1.6 + rng() * 1.6;
        const sz = 2.4 + rng() * 2.0;
        boulder.scale.set(sx, sy, sz);
        const ox = (rng() * 5.2 - 2.6) * bdir;
        const oz = rng() * 4.8 - 2.4;
        boulder.position.set(wxCenter + ox, sy * 0.45 + 0.2 + rng() * 0.9, wz + oz);
        boulder.rotation.set((rng() - 0.5) * 0.6, rng() * Math.PI * 2, (rng() - 0.5) * 0.6);
        this.worldRoot.add(boulder);
      }
    }

    // --- Red & White Channel Marker Beacon at the Breakwater Tip ---
    const beacon = new THREE.Group();
    beacon.position.set(26.5 * bdir, 2.8, -13.5);
    this.worldRoot.add(beacon);

    const c1 = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.05, 3.2, 10), beaconWhite);
    c1.position.y = 1.6;
    beacon.add(c1);

    const c2 = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.85, 1.5, 10), beaconRed);
    c2.position.y = 3.9;
    beacon.add(c2);

    const lamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.38, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffeb70 })
    );
    lamp.position.y = 5.0;
    beacon.add(lamp);

    // --- Distant Coastal Headland Cliffs & Sandy Bay Shoreline ---
    const headlands = [
      { p: [62 * bdir, 8.0, 128], s: [38, 18, 26] },
      { p: [24 * bdir, 6.0, 142], s: [34, 12, 22] },
      { p: [-25 * bdir, 5.5, 148], s: [44, 10.5, 24] },
      { p: [-82 * bdir, 9.5, 140], s: [46, 16, 28] },
      { p: [-138 * bdir, 14.0, 118], s: [42, 22, 34] },
    ];
    for (const h of headlands) {
      const cliff = new THREE.Mesh(rockGeo, cliffMat);
      cliff.position.set(h.p[0], h.p[1], h.p[2]);
      cliff.scale.set(h.s[0], h.s[1], h.s[2]);
      this.worldRoot.add(cliff);

      const cap = new THREE.Mesh(rockGeo, grassMat);
      cap.position.set(h.p[0], h.p[1] + h.s[1] * 0.42, h.p[2] + 2.0);
      cap.scale.set(h.s[0] * 0.92, h.s[1] * 0.52, h.s[2] * 0.88);
      this.worldRoot.add(cap);
    }

    const beach = new THREE.Mesh(new THREE.BoxGeometry(260, 2.2, 26), sandMat);
    beach.position.set(-25 * bdir, -0.3, 122);
    this.worldRoot.add(beach);

    // --- Floating Orange Lineup Reference Buoy ---
    this.lineupBuoy = new THREE.Group();
    this.lineupBuoy.position.set(16.5 * bdir, 0, -15.0);
    this.worldRoot.add(this.lineupBuoy);

    const buoyBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.42, 1.15, 10),
      new THREE.MeshStandardMaterial({ color: 0xfa9e1e, roughness: 0.35 })
    );
    buoyBody.position.y = 0.35;
    this.lineupBuoy.add(buoyBody);

    const buoyTop = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xfff08a })
    );
    buoyTop.position.y = 1.05;
    this.lineupBuoy.add(buoyTop);
  }

  update() {
    if (!this.lineupBuoy || !this.waveField) return;
    const sample = this.waveField.sampleFull(this.lineupBuoy.position.x, this.lineupBuoy.position.z);
    this.lineupBuoy.position.y = sample.height;
    const up = sample.normal;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    this.lineupBuoy.quaternion.copy(q);
  }
}
