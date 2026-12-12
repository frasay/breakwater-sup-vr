import * as THREE from 'three';

/**
 * Shared 16mm overexposed black-and-white halftone dot-art + "Take on Me" ink-sketch
 * shader material factory for Breakwater SUP WebXR.
 *
 * Uses zero extra post-processing passes so Meta Quest 2 WebXR stays silky smooth
 * while rendering the entire world with:
 *  - High-contrast overexposed B&W luminance
 *  - Screen-space halftone dot matrix shading
 *  - Hand-sketched cross-hatch strokes in deep shadows
 *  - Fresnel ink contour outlines
 *  - 18fps animated 16mm celluloid film grain
 */

export const inkSharedUniforms = {
  u_time: { value: 0.0 },
  u_sun_dir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
};

const INK_VERT = /* glsl */ `
varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying vec3 v_local_pos;

void main() {
  v_local_pos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  v_world_pos = wp.xyz;
  v_world_normal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const INK_FRAG = /* glsl */ `
precision highp float;

uniform float u_time;
uniform vec3 u_sun_dir;
uniform float u_base_tone;     // 0.0 (black ink) .. 1.0 (bright paper white)
uniform float u_contrast;      // Overexposure contrast boost
uniform float u_dot_scale;     // Halftone dot grid frequency
uniform float u_outline_str;   // Fresnel ink edge strength
uniform float u_hatch_str;     // Pencil hatch strength in dark shadows
uniform float u_grain_str;     // 16mm film grain intensity

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying vec3 v_local_pos;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 N = normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);

  // Overexposed 16mm key + sky fill luminance
  float ndotl = dot(N, L) * 0.5 + 0.5;
  float rim = 1.0 - clamp(dot(N, V), 0.0, 1.0);

  // Subtle world-space pencil wobble for organic hand-drawn feel
  float sketch_var = sin(v_world_pos.x * 3.2 + v_world_pos.y * 5.1) * cos(v_world_pos.z * 3.7) * 0.05;
  float lum = u_base_tone * (0.28 + 0.92 * pow(ndotl, 0.85)) + sketch_var;

  // Overexposure push: bright highlights blow cleanly to paper white
  lum = clamp((lum - 0.14) * u_contrast + 0.16, 0.0, 1.0);

  // Screen-space rotated 45-deg halftone dot grid (classic dot-art / print stipple)
  vec2 sc = gl_FragCoord.xy / u_dot_scale;
  float c45 = 0.7071;
  vec2 rot_sc = vec2(sc.x * c45 - sc.y * c45, sc.x * c45 + sc.y * c45);
  vec2 cell = fract(rot_sc) - 0.5;
  float dist_dot = length(cell);

  // Darker tones produce larger ink dots; overexposed highlights stay pure paper white
  float dot_radius = (1.0 - lum) * 0.68;
  float dot_ink = 1.0 - smoothstep(dot_radius - 0.09, dot_radius + 0.09, dist_dot);

  // Hand-drawn diagonal pencil hatching in deep shadows ("Take on Me" sketch feel)
  float hatch_coord = (gl_FragCoord.x * 0.75 + gl_FragCoord.y * 0.55) * 0.38;
  float hatch_line = smoothstep(0.55, 0.88, sin(hatch_coord + sin(gl_FragCoord.y * 0.06) * 2.0));
  float hatch_mask = (1.0 - smoothstep(0.12, 0.48, lum)) * hatch_line * u_hatch_str;

  // Bold ink contour outline at grazing angles
  float outline = smoothstep(0.56, 0.76, rim) * u_outline_str;

  // Quantized 18fps 16mm celluloid film grain
  float film_frame = floor(u_time * 18.0);
  float grain = (hash12(floor(gl_FragCoord.xy * 0.5) + film_frame * 17.3) - 0.5) * u_grain_str;

  // Combine paper white + halftone dots + shadow hatch + ink contour
  float paper = mix(0.97, 0.07, clamp(max(max(dot_ink * 0.86, hatch_mask), outline), 0.0, 1.0));
  // Preserve pure blown-out white on brightest sunlit faces
  paper = mix(paper, 0.99, smoothstep(0.84, 0.96, lum) * (1.0 - outline));

  // Distance overexposed atmospheric wash (fades distant cliffs into bright white film haze)
  float dist = length(v_world_pos - cameraPosition);
  float haze = smoothstep(95.0, 245.0, dist);
  paper = mix(paper, 0.95, haze * 0.78);

  float final_bw = clamp(paper + grain, 0.04, 1.0);
  // Very subtle warm-silver 16mm film tint
  vec3 col = vec3(final_bw, final_bw * 0.995, final_bw * 0.98);
  gl_FragColor = vec4(col, 1.0);
}
`;

export function createInkMaterial({
  tone = 0.72,
  contrast = 1.28,
  dotScale = 5.2,
  outline = 0.92,
  hatch = 0.65,
  grain = 0.14,
  side = THREE.FrontSide,
} = {}) {
  return new THREE.ShaderMaterial({
    side,
    uniforms: {
      u_time: inkSharedUniforms.u_time,
      u_sun_dir: inkSharedUniforms.u_sun_dir,
      u_base_tone: { value: tone },
      u_contrast: { value: contrast },
      u_dot_scale: { value: dotScale },
      u_outline_str: { value: outline },
      u_hatch_str: { value: hatch },
      u_grain_str: { value: grain },
    },
    vertexShader: INK_VERT,
    fragmentShader: INK_FRAG,
  });
}
