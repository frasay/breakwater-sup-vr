shader_type spatial;
render_mode cull_back, depth_draw_opaque, diffuse_burley, specular_schlick_ggx;

// Crisp stylized coastal point-break ocean shader.
// Mirrors scripts/water/wave_field.gd for exact CPU/GPU wave parity on Meta Quest 2.

uniform float u_time = 0.0;
uniform float u_break_dir = 1.0;
uniform float u_base_height = 2.25;
uniform float u_wave_speed = 5.4;
uniform float u_set_period = 42.0;
uniform float u_wave_spacing = 8.5;
uniform float u_z_spawn = -78.0;
uniform float u_z_fade_out = 95.0;
uniform vec2 u_reef_origin = vec2(18.0, -10.0);
uniform float u_reef_slope = 0.90;
uniform vec2 u_swell_amps = vec2(0.20, 0.11);

// Crisp stylized coastal palette
uniform vec3 u_deep_color : source_color = vec3(0.03, 0.24, 0.36);
uniform vec3 u_mid_color : source_color = vec3(0.05, 0.48, 0.56);
uniform vec3 u_shallow_face_color : source_color = vec3(0.11, 0.72, 0.70);
uniform vec3 u_foam_color : source_color = vec3(0.95, 0.98, 1.0);
uniform vec3 u_sun_dir = vec3(-0.45, 0.65, -0.61);

varying vec3 v_world_pos;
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

void vertex() {
	vec3 wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	vec3 eval = evaluate_ocean(wp.x, wp.z, u_time);

	// Finite-difference surface normal for crisp stylized wave lighting
	const float eps = 0.35;
	float hx_p = evaluate_ocean(wp.x + eps, wp.z, u_time).x;
	float hx_m = evaluate_ocean(wp.x - eps, wp.z, u_time).x;
	float hz_p = evaluate_ocean(wp.x, wp.z + eps, u_time).x;
	float hz_m = evaluate_ocean(wp.x, wp.z - eps, u_time).x;

	vec3 world_normal = normalize(vec3(-(hx_p - hx_m) / (2.0 * eps), 1.0, -(hz_p - hz_m) / (2.0 * eps)));

	VERTEX.y = eval.x;
	NORMAL = normalize((inverse(MODEL_MATRIX) * vec4(world_normal, 0.0)).xyz);

	v_world_pos = vec3(wp.x, eval.x, wp.z);
	v_foam = eval.y;
	v_face_energy = eval.z;
	v_wave_height = eval.x;
}

void fragment() {
	// Lightweight animated stylized surface ripples (2 cheap noise octaves for Quest 2 72Hz)
	vec2 uv1 = v_world_pos.xz * 0.24 + vec2(0.0, -u_time * 0.55);
	vec2 uv2 = v_world_pos.xz * 0.52 + vec2(u_time * 0.22 * u_break_dir, -u_time * 0.35);
	float n1 = value_noise(uv1);
	float n2 = value_noise(uv2);
	float ripple = n1 * 0.65 + n2 * 0.35;

	// Height + translucent turquoise glow on the sunlit upper wave face
	float height_grad = clamp((v_wave_height + 0.45) / 2.6, 0.0, 1.0);
	vec3 water_col = mix(u_deep_color, u_mid_color, smoothstep(0.08, 0.72, height_grad));

	// Stylized subsurface turquoise shine on clean steep wave faces
	float sss_glow = v_face_energy * smoothstep(0.25, 0.95, height_grad);
	water_col = mix(water_col, u_shallow_face_color, clamp(sss_glow * 0.85, 0.0, 0.85));

	// Subtle crisp stylized surface bands so speed & slope read effortlessly in VR
	float band = smoothstep(0.58, 0.74, ripple) * (0.06 + 0.06 * v_face_energy);
	water_col += vec3(0.08, 0.18, 0.20) * band;

	// Crisp stylized foam cutout along peeling lip, whitewater bore, and rock surge
	float foam_pattern = n1 * 0.55 + n2 * 0.45;
	float foam_mask = smoothstep(0.32, 0.56, v_foam + (foam_pattern - 0.5) * 0.34);
	// Trailing foam lace streaks down the clean face
	float lace = smoothstep(0.68, 0.82, foam_pattern) * smoothstep(0.18, 0.45, v_foam) * 0.55;
	foam_mask = clamp(max(foam_mask, lace), 0.0, 1.0);

	// Distance horizon fade for clean stylized sea-to-sky transition
	float dist = length(v_world_pos.xz);
	float horizon_fade = smoothstep(130.0, 235.0, dist);
	vec3 horizon_tint = vec3(0.34, 0.62, 0.78);

	vec3 final_albedo = mix(water_col, u_foam_color, foam_mask);
	final_albedo = mix(final_albedo, horizon_tint, horizon_fade * 0.55);

	ALBEDO = final_albedo;
	ROUGHNESS = mix(0.14 + 0.08 * ripple, 0.82, foam_mask);
	SPECULAR = mix(0.68, 0.12, foam_mask);
	METALLIC = 0.0;
}
