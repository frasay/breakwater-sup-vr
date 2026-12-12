import * as THREE from 'three';

const OCEAN_VERTEX_SHADER = /* glsl */ `
uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform float u_wave_speed;
uniform float u_set_period;
uniform float u_wave_spacing;
uniform float u_z_spawn;
uniform float u_z_fade_out;
uniform vec2 u_reef_origin;
uniform float u_reef_slope;
uniform vec2 u_swell_amps;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

float breakwater_exposure(float world_x, float world_z) {
  float bx = world_x * u_break_dir;
  float behind_tip = smoothstep(-16.0, 4.0, world_z);
  float inside_wall = smoothstep(19.0, 31.0, bx);
  return 1.0 - 0.84 * behind_tip * inside_wall;
}

vec3 evaluate_ocean(float world_x, float world_z, float t) {
  float bx = world_x * u_break_dir;
  float exposure = breakwater_exposure(world_x, world_z);

  float ph1 = world_z * 0.145 + bx * 0.025 - t * 1.15;
  float ph2 = world_z * 0.24 - bx * 0.095 - t * 1.62;
  float h = (sin(ph1) * u_swell_amps.x + sin(ph2) * u_swell_amps.y) * (0.35 + 0.65 * exposure);

  float foam = 0.0;
  float face_energy = 0.0;

  for (int i = 0; i < 4; i++) {
    float age = mod(t - float(i) * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;

    float wrap_offset = clamp((bx - u_reef_origin.x) * 0.08, -2.5, 4.0);
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    if (u < -34.0 || u > 22.0) {
      continue;
    }

    float entry_env = smoothstep(u_z_spawn + 4.0, u_z_spawn + 22.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 24.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) {
      continue;
    }

    float bx_peel = u_reef_origin.x - (z_crest - u_reef_origin.y) / u_reef_slope;
    float shoal = smoothstep(-26.0, 2.0, z_crest - u_reef_origin.y);

    float p = bx - bx_peel;
    float broken = smoothstep(-2.0, 5.5, p) * shoal;
    float pocket = exp(-pow((p + 3.5) / 10.5, 2.0)) * shoal;
    float shoulder_env = smoothstep(-72.0, -14.0, p);

    float line_amp = mix(0.42, 1.0, shoulder_env);
    line_amp += 0.16 * pocket;
    line_amp = mix(line_amp, 0.56, broken);
    float wave_amp = u_base_height * mix(0.50, 1.0, shoal) * line_amp * life_env * exposure;

    float w_front = mix(7.6, 5.0, shoal);
    w_front = mix(w_front, 4.4, pocket * 0.75);
    w_front = mix(w_front, 6.4, broken);
    float w_back = 12.2;
    float width = mix(w_back, w_front, smoothstep(-3.0, 3.0, u));

    float crest_bell = exp(-pow(u / width, 2.0));
    float trough = -0.22 * shoal * (1.0 - 0.55 * broken) * exp(-pow((u - 1.48 * w_front) / (0.95 * w_front), 2.0));
    float sharp_boost = 0.14 * pocket * exp(-pow((u - 0.35) / 2.2, 2.0));

    h += wave_amp * (crest_bell + trough + sharp_boost);

    float lip_band = exp(-pow((u - 0.45) / 2.4, 2.0));
    float bore_band = exp(-pow((u - 1.6) / 4.8, 2.0));
    float lip_foam = smoothstep(-4.8, 0.8, p) * (1.0 - smoothstep(4.5, 16.0, p)) * lip_band * shoal;
    float bore_foam = broken * bore_band * 0.92;
    foam = max(foam, (lip_foam * 1.15 + bore_foam) * life_env * exposure);

    float on_front_face = smoothstep(-1.0, 1.8, u) * (1.0 - smoothstep(w_front * 1.15, w_front * 1.95, u));
    float clean_face = (1.0 - broken * 0.65) * on_front_face * shoal * life_env * exposure * line_amp;
    face_energy = max(face_energy, clean_face);
  }

  float rock_edge = exp(-pow((bx - 24.5) / 3.2, 2.0)) * smoothstep(-18.0, -6.0, world_z);
  foam = clamp(max(foam, rock_edge * (0.45 + 0.25 * sin(t * 2.1 + world_z * 0.2))), 0.0, 1.0);

  return vec3(h, foam, clamp(face_energy, 0.0, 1.0));
}

void main() {
  vec4 world_pos = modelMatrix * vec4(position, 1.0);
  vec3 eval = evaluate_ocean(world_pos.x, world_pos.z, u_time);

  const float eps = 0.35;
  float hxp = evaluate_ocean(world_pos.x + eps, world_pos.z, u_time).x;
  float hxm = evaluate_ocean(world_pos.x - eps, world_pos.z, u_time).x;
  float hzp = evaluate_ocean(world_pos.x, world_pos.z + eps, u_time).x;
  float hzm = evaluate_ocean(world_pos.x, world_pos.z - eps, u_time).x;

  v_world_normal = normalize(vec3(-(hxp - hxm) / (2.0 * eps), 1.0, -(hzp - hzm) / (2.0 * eps)));

  world_pos.y = eval.x;
  v_world_pos = world_pos.xyz;
  v_foam = eval.y;
  v_face_energy = eval.z;
  v_wave_height = eval.x;

  gl_Position = projectionMatrix * viewMatrix * world_pos;
}
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float u_time;
uniform float u_break_dir;
uniform vec3 u_sun_dir;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float value_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  vec3 N = normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  vec2 uv1 = v_world_pos.xz * 0.24 + vec2(0.0, -u_time * 0.55);
  vec2 uv2 = v_world_pos.xz * 0.52 + vec2(u_time * 0.22 * u_break_dir, -u_time * 0.35);
  float n1 = value_noise(uv1);
  float n2 = value_noise(uv2);
  float ripple = n1 * 0.65 + n2 * 0.35;

  // Crisp stylized coastal palette
  vec3 deep_col = vec3(0.03, 0.24, 0.38);
  vec3 mid_col = vec3(0.05, 0.50, 0.58);
  vec3 face_col = vec3(0.11, 0.76, 0.72);
  vec3 foam_col = vec3(0.96, 0.99, 1.0);

  float height_grad = clamp((v_wave_height + 0.45) / 2.6, 0.0, 1.0);
  vec3 water_col = mix(deep_col, mid_col, smoothstep(0.08, 0.72, height_grad));

  // Sunlit turquoise translucency on clean steep wave face
  float sss = v_face_energy * smoothstep(0.22, 0.95, height_grad);
  water_col = mix(water_col, face_col, clamp(sss * 0.85, 0.0, 0.85));

  // Stylized surface bands for clear speed & slope readability in VR
  float band = smoothstep(0.58, 0.74, ripple) * (0.06 + 0.06 * v_face_energy);
  water_col += vec3(0.08, 0.18, 0.20) * band;

  // Crisp diffuse + Fresnel sky reflection + sun sparkle
  float ndotl = clamp(dot(N, L), 0.0, 1.0);
  float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.2);
  float spec = pow(clamp(dot(N, H), 0.0, 1.0), 48.0) * 0.55;

  vec3 lit_water = water_col * (0.58 + 0.52 * ndotl);
  lit_water = mix(lit_water, vec3(0.62, 0.84, 0.95), fresnel * 0.32);
  lit_water += vec3(1.0, 0.97, 0.88) * spec;

  // Stylized crisp foam cutout along peeling lip, bore, and breakwater rocks
  float foam_pat = n1 * 0.55 + n2 * 0.45;
  float foam_mask = smoothstep(0.32, 0.56, v_foam + (foam_pat - 0.5) * 0.34);
  float lace = smoothstep(0.68, 0.82, foam_pat) * smoothstep(0.18, 0.45, v_foam) * 0.55;
  foam_mask = clamp(max(foam_mask, lace), 0.0, 1.0);

  vec3 lit_foam = foam_col * (0.78 + 0.22 * ndotl);
  vec3 final_col = mix(lit_water, lit_foam, foam_mask);

  // Horizon blend
  float dist = length(v_world_pos.xz - cameraPosition.xz);
  float fog = smoothstep(125.0, 235.0, dist);
  final_col = mix(final_col, vec3(0.66, 0.85, 0.95), fog * 0.82);

  gl_FragColor = vec4(final_col, 1.0);
}
`;

export class OceanMesh {
  constructor(waveField) {
    this.waveField = waveField;
    this.group = new THREE.Group();
    this.gridSegments = 96;
    this.halfExtent = 240.0;
    this.snapStep = 2.0;

    this.uniforms = {
      u_time: { value: 0.0 },
      u_break_dir: { value: 1.0 },
      u_base_height: { value: 2.25 },
      u_wave_speed: { value: 5.4 },
      u_set_period: { value: 42.0 },
      u_wave_spacing: { value: 8.5 },
      u_z_spawn: { value: -78.0 },
      u_z_fade_out: { value: 95.0 },
      u_reef_origin: { value: new THREE.Vector2(18.0, -10.0) },
      u_reef_slope: { value: 0.90 },
      u_swell_amps: { value: new THREE.Vector2(0.20, 0.11) },
      u_sun_dir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
    };

    this._buildMesh();
    this._buildLipSpray();
    this.waveField.bindUniforms(this.uniforms);
  }

  _buildMesh() {
    const n = this.gridSegments;
    const count = (n + 1) * (n + 1);
    const positions = new Float32Array(count * 3);
    const indices = [];

    let ptr = 0;
    for (let iz = 0; iz <= n; iz++) {
      const tz = (iz / n) * 2.0 - 1.0;
      const z = Math.sign(tz) * Math.pow(Math.abs(tz), 1.85) * this.halfExtent;
      for (let ix = 0; ix <= n; ix++) {
        const tx = (ix / n) * 2.0 - 1.0;
        const x = Math.sign(tx) * Math.pow(Math.abs(tx), 1.85) * this.halfExtent;
        positions[ptr++] = x;
        positions[ptr++] = 0.0;
        positions[ptr++] = z;
      }
    }

    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const i00 = iz * (n + 1) + ix;
        const i10 = i00 + 1;
        const i01 = i00 + (n + 1);
        const i11 = i01 + 1;
        // Counter-clockwise upward-facing triangles
        indices.push(i00, i01, i11);
        indices.push(i00, i11, i10);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), this.halfExtent * 1.5);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  _buildLipSpray() {
    // Lightweight instanced spray puffs tracking active peeling lips
    this._sprayCount = 48;
    const geo = new THREE.IcosahedronGeometry(0.28, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf4fbff,
      transparent: true,
      opacity: 0.78,
    });
    this._sprayMesh = new THREE.InstancedMesh(geo, mat, this._sprayCount);
    this._sprayMesh.frustumCulled = false;
    this._sprayData = [];
    for (let i = 0; i < this._sprayCount; i++) {
      this._sprayData.push({
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        life: Math.random(),
      });
    }
    this._dummy = new THREE.Object3D();
    this.group.add(this._sprayMesh);
  }

  update(delta, followPos) {
    if (followPos) {
      const gx = Math.round(followPos.x / this.snapStep) * this.snapStep;
      const gz = Math.round(followPos.z / this.snapStep) * this.snapStep;
      this.mesh.position.set(gx, 0.0, gz);
    }

    const peelPts = this.waveField.getActivePeelPoints();
    for (let i = 0; i < this._sprayCount; i++) {
      const s = this._sprayData[i];
      s.life += delta * 1.25;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 3.0,
          pt.y + 0.15,
          pt.z + 0.4 + (Math.random() - 0.5) * 1.4
        );
        s.vel.set((Math.random() - 0.5) * 2.2, 2.2 + Math.random() * 2.4, 2.0 + Math.random() * 2.2);
        s.life = 0.0;
      } else {
        s.vel.y -= 7.5 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.35 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
