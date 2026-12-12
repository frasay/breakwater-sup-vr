import * as THREE from 'three';

/**
 * Shared 16mm overexposed halftone dot-art + "Take on Me" ink-sketch shader factory.
 * Supports accurate coastal colors rendered as hand-tinted 16mm film / risograph halftone
 * over bright overexposed paper highlights with 18fps celluloid film grain.
 */

export const inkSharedUniforms = {
  u_time: { value: 0.0 },
  u_sun_dir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
};

const INK_VERT = /* glsl */ `
varying vec3 v_world_pos;
varying vec3 v_world_normal;

void main() {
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
uniform vec3 u_light_color;    // Bright sunlit / overexposed highlight color
uniform vec3 u_ink_color;      // Halftone dot, shadow hatch & contour ink color
uniform float u_base_tone;     // 0.0 (deep shadow) .. 1.0 (bright highlight)
uniform float u_contrast;      // Overexposure contrast boost
uniform float u_dot_scale;     // Halftone dot grid frequency
uniform float u_outline_str;   // Fresnel ink edge strength
uniform float u_hatch_str;     // Pencil hatch strength in dark shadows
uniform float u_grain_str;     // 16mm film grain intensity

varying vec3 v_world_pos;
varying vec3 v_world_normal;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 N = normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);

  float ndotl = dot(N, L) * 0.5 + 0.5;
  float rim = 1.0 - clamp(dot(N, V), 0.0, 1.0);

  // Subtle world-space organic sketch variation
  float sketch_var = sin(v_world_pos.x * 3.1 + v_world_pos.y * 5.3) * cos(v_world_pos.z * 3.5) * 0.05;
  float lum = u_base_tone * (0.26 + 0.94 * pow(ndotl, 0.85)) + sketch_var;

  // Overexposure curve: sunlit highlights blow cleanly toward bright film paper
  lum = clamp((lum - 0.13) * u_contrast + 0.15, 0.0, 1.0);

  // Screen-space 45-degree halftone dot matrix
  vec2 sc = gl_FragCoord.xy / u_dot_scale;
  float c45 = 0.7071;
  vec2 rot_sc = vec2(sc.x * c45 - sc.y * c45, sc.x * c45 + sc.y * c45);
  vec2 cell = fract(rot_sc) - 0.5;
  float dist_dot = length(cell);

  float dot_radius = (1.0 - lum) * 0.68;
  float dot_ink = 1.0 - smoothstep(dot_radius - 0.09, dot_radius + 0.09, dist_dot);

  // Diagonal pencil hatching inside darker shadows
  float hatch_coord = (gl_FragCoord.x * 0.75 + gl_FragCoord.y * 0.55) * 0.38;
  float hatch_line = smoothstep(0.56, 0.88, sin(hatch_coord + sin(gl_FragCoord.y * 0.06) * 2.0));
  float hatch_mask = (1.0 - smoothstep(0.10, 0.48, lum)) * hatch_line * u_hatch_str;

  // Bold Fresnel ink contour outline
  float outline = smoothstep(0.56, 0.76, rim) * u_outline_str;

  // Quantized 18fps 16mm celluloid film grain
  float film_frame = floor(u_time * 18.0);
  float grain = (hash12(floor(gl_FragCoord.xy * 0.5) + film_frame * 17.3) - 0.5) * u_grain_str;

  // Blend sunlit highlight tone -> colored halftone/hatch ink -> dark contour
  float ink_mix = clamp(max(dot_ink * 0.86, hatch_mask), 0.0, 1.0);
  vec3 col = mix(u_light_color, u_ink_color, ink_mix);

  // Pure overexposed 16mm sunlit highlight pop
  vec3 paper_white = vec3(0.98, 0.975, 0.955);
  col = mix(col, mix(u_light_color, paper_white, 0.55), smoothstep(0.82, 0.96, lum) * (1.0 - outline));

  // Crisp dark charcoal-tinted ink outline on silhouette edges
  vec3 contour_col = u_ink_color * 0.38;
  col = mix(col, contour_col, outline);

  // Distance overexposed atmospheric film wash
  float dist = length(v_world_pos - cameraPosition);
  float haze = smoothstep(105.0, 255.0, dist);
  col = mix(col, vec3(0.95, 0.96, 0.95), haze * 0.78);

  col = clamp(col + vec3(grain), 0.03, 1.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

export function createInkMaterial({
  lightColor = 0xf7f6f0,
  inkColor = 0x16181c,
  tone = 0.72,
  contrast = 1.28,
  dotScale = 5.0,
  outline = 0.90,
  hatch = 0.62,
  grain = 0.13,
  side = THREE.FrontSide,
} = {}) {
  return new THREE.ShaderMaterial({
    side,
    uniforms: {
      u_time: inkSharedUniforms.u_time,
      u_sun_dir: inkSharedUniforms.u_sun_dir,
      u_light_color: { value: new THREE.Color(lightColor) },
      u_ink_color: { value: new THREE.Color(inkColor) },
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
