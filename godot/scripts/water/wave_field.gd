class_name WaveField
extends Node
## Analytical peeling point-break ocean simulation.
## Mirror of shaders/ocean.gdshader so CPU physics (board buoyancy, wave drop-in,
## paddle immersion) and GPU water rendering stay 100% synchronized.
##
## World convention (Right-Hander, break_direction = +1.0):
##   -Z = Open ocean (swell approaches from -Z toward +Z)
##   +Z = Shore / bay
##   +X = Breakwater side (breakwater tip near x=+24, z=-14)
##   -X = Peeling open wall (surfer riding toward +Z carves to their RIGHT = -X)

const NUM_SET_WAVES: int = 4

# --- Point-Break Wave Train Parameters ---
@export var base_wave_height: float = 2.25
@export var wave_speed: float = 5.4
@export var set_period: float = 42.0
@export var wave_spacing: float = 8.5
@export var z_spawn: float = -78.0
@export var z_fade_out: float = 95.0

# Reef shoaling line: z_reef(bx) = reef_origin_z + (reef_origin_x - bx) * reef_slope
@export var reef_origin_x: float = 18.0
@export var reef_origin_z: float = -10.0
@export var reef_slope: float = 0.90

# Background ocean swell (always alive during lulls)
@export var swell_amp_1: float = 0.20
@export var swell_amp_2: float = 0.11

# Start clock so the first set wave arrives at the takeoff spot ~5s after launch
var sim_time: float = 7.2
var break_direction: float = 1.0
var height_scale: float = 1.0

var _ocean_material: ShaderMaterial = null


func _ready() -> void:
	_sync_from_settings()
	if GameSettings:
		GameSettings.settings_changed.connect(_sync_from_settings)


func _sync_from_settings() -> void:
	if not GameSettings:
		return
	break_direction = GameSettings.break_direction
	height_scale = GameSettings.get_wave_height_scale()
	push_shader_uniforms()


func bind_ocean_material(mat: ShaderMaterial) -> void:
	_ocean_material = mat
	push_shader_uniforms()


func _physics_process(delta: float) -> void:
	sim_time += delta
	if _ocean_material:
		_ocean_material.set_shader_parameter("u_time", sim_time)
	if GameSettings:
		GameSettings.next_wave_eta = get_next_wave_eta_at_lineup()


func push_shader_uniforms() -> void:
	if not _ocean_material:
		return
	_ocean_material.set_shader_parameter("u_time", sim_time)
	_ocean_material.set_shader_parameter("u_break_dir", break_direction)
	_ocean_material.set_shader_parameter("u_base_height", base_wave_height * height_scale)
	_ocean_material.set_shader_parameter("u_wave_speed", wave_speed)
	_ocean_material.set_shader_parameter("u_set_period", set_period)
	_ocean_material.set_shader_parameter("u_wave_spacing", wave_spacing)
	_ocean_material.set_shader_parameter("u_z_spawn", z_spawn)
	_ocean_material.set_shader_parameter("u_z_fade_out", z_fade_out)
	_ocean_material.set_shader_parameter("u_reef_origin", Vector2(reef_origin_x, reef_origin_z))
	_ocean_material.set_shader_parameter("u_reef_slope", reef_slope)
	_ocean_material.set_shader_parameter("u_swell_amps", Vector2(swell_amp_1, swell_amp_2))


static func _smoothstep(edge0: float, edge1: float, x: float) -> float:
	if edge1 == edge0:
		return 0.0 if x < edge0 else 1.0
	var t := clampf((x - edge0) / (edge1 - edge0), 0.0, 1.0)
	return t * t * (3.0 - 2.0 * t)


## Breakwater shelter attenuation: calm lee behind the rocky breakwater (+X side).
func breakwater_exposure(world_x: float, world_z: float) -> float:
	var bx := world_x * break_direction
	var behind_tip := _smoothstep(-16.0, 4.0, world_z)
	var inside_wall := _smoothstep(19.0, 31.0, bx)
	return 1.0 - 0.84 * behind_tip * inside_wall


## Core point-break wave evaluation returning Vector3(height, foam, face_energy).
## Must stay bit-for-bit aligned with evaluate_ocean() in shaders/ocean.gdshader.
func evaluate_raw(world_x: float, world_z: float, t: float = -1.0) -> Vector3:
	if t < 0.0:
		t = sim_time

	var bx := world_x * break_direction
	var exposure := breakwater_exposure(world_x, world_z)
	var eff_height := base_wave_height * height_scale

	# Gentle dual-component background swell
	var ph1 := world_z * 0.145 + bx * 0.025 - t * 1.15
	var ph2 := world_z * 0.24 - bx * 0.095 - t * 1.62
	var h := (sin(ph1) * swell_amp_1 + sin(ph2) * swell_amp_2) * (0.35 + 0.65 * exposure)

	var foam := 0.0
	var face_energy := 0.0

	for i in range(NUM_SET_WAVES):
		var age := fposmod(t - float(i) * wave_spacing, set_period)
		var z_crest := z_spawn + age * wave_speed

		# Slight natural swell wrap refraction around the breakwater tip
		var wrap_offset := clampf((bx - reef_origin_x) * 0.08, -2.5, 4.0)
		var local_z_crest := z_crest - wrap_offset
		var u := world_z - local_z_crest

		# Quick bounding window: waves only displace within [-34m, +22m] of crest
		if u < -34.0 or u > 22.0:
			continue

		# Fade in far offshore, fade out deep in the bay
		var entry_env := _smoothstep(z_spawn + 4.0, z_spawn + 22.0, z_crest)
		var exit_env := 1.0 - _smoothstep(z_fade_out - 24.0, z_fade_out, z_crest)
		var life_env := entry_env * exit_env
		if life_env <= 0.001:
			continue

		# Peel point x along the diagonal reef line
		var bx_peel := reef_origin_x - (z_crest - reef_origin_z) / reef_slope
		var shoal := _smoothstep(-26.0, 2.0, z_crest - reef_origin_z)

		# p > 0: already broken (whitewater bore); p ~ 0: steep peeling pocket; p < 0: open glassy face
		var p := bx - bx_peel
		var broken := _smoothstep(-2.0, 5.5, p) * shoal
		var pocket := exp(-pow((p + 3.5) / 10.5, 2.0)) * shoal
		var shoulder_env := _smoothstep(-72.0, -14.0, p)

		# Height profile across the wave line (strongest in pocket, mellow on shoulder, lower in whitewater)
		var line_amp := lerpf(0.42, 1.0, shoulder_env)
		line_amp += 0.16 * pocket
		line_amp = lerpf(line_amp, 0.56, broken)
		var wave_amp := eff_height * lerpf(0.50, 1.0, shoal) * line_amp * life_env * exposure

		# Asymmetric shoaling cross-section: steep concave front face (u > 0), gentle back (u < 0)
		var w_front := lerpf(7.6, 5.0, shoal)
		w_front = lerpf(w_front, 4.4, pocket * 0.75)
		w_front = lerpf(w_front, 6.4, broken)
		var w_back := 12.2
		var width := lerpf(w_back, w_front, _smoothstep(-3.0, 3.0, u))

		var crest_bell := exp(-pow(u / width, 2.0))
		var trough := -0.22 * shoal * (1.0 - 0.55 * broken) * exp(-pow((u - 1.48 * w_front) / (0.95 * w_front), 2.0))

		# Slight crest sharpening in the pocket
		var sharp_boost := 0.14 * pocket * exp(-pow((u - 0.35) / 2.2, 2.0))

		h += wave_amp * (crest_bell + trough + sharp_boost)

		# Peeling lip & whitewater foam factor
		var lip_band := exp(-pow((u - 0.45) / 2.4, 2.0))
		var bore_band := exp(-pow((u - 1.6) / 4.8, 2.0))
		var lip_foam := _smoothstep(-4.8, 0.8, p) * (1.0 - _smoothstep(4.5, 16.0, p)) * lip_band * shoal
		var bore_foam := broken * bore_band * 0.92
		foam = maxf(foam, (lip_foam * 1.15 + bore_foam) * life_env * exposure)

		# Rideable open-face energy metric (peaks on clean steep front face ahead of the curl)
		var on_front_face := _smoothstep(-1.0, 1.8, u) * (1.0 - _smoothstep(w_front * 1.15, w_front * 1.95, u))
		var clean_face := (1.0 - broken * 0.65) * on_front_face * shoal * life_env * exposure * line_amp
		face_energy = maxf(face_energy, clean_face)

	# Subtle reef / shoreline foam near breakwater rock edge (bx near +21..+27)
	var rock_edge := exp(-pow((bx - 24.5) / 3.2, 2.0)) * _smoothstep(-18.0, -6.0, world_z)
	foam = clampf(maxf(foam, rock_edge * (0.45 + 0.25 * sin(t * 2.1 + world_z * 0.2))), 0.0, 1.0)

	return Vector3(h, foam, clampf(face_energy, 0.0, 1.0))


func sample_height(world_x: float, world_z: float, t: float = -1.0) -> float:
	return evaluate_raw(world_x, world_z, t).x


## Full physics sample at a world XZ coordinate:
## returns Dictionary with height, normal, water_velocity, foam, face_energy.
func sample_full(world_x: float, world_z: float, t: float = -1.0) -> Dictionary:
	if t < 0.0:
		t = sim_time
	var center := evaluate_raw(world_x, world_z, t)
	const EPS := 0.28
	var hx_p := evaluate_raw(world_x + EPS, world_z, t).x
	var hx_m := evaluate_raw(world_x - EPS, world_z, t).x
	var hz_p := evaluate_raw(world_x, world_z + EPS, t).x
	var hz_m := evaluate_raw(world_x, world_z - EPS, t).x

	var dh_dx := (hx_p - hx_m) / (2.0 * EPS)
	var dh_dz := (hz_p - hz_m) / (2.0 * EPS)
	var normal := Vector3(-dh_dx, 1.0, -dh_dz).normalized()

	# Approximate orbital + whitewater bore horizontal flow
	var shore_push := (center.y * 3.2 + center.z * 1.8 + maxf(center.x, 0.0) * 0.55)
	var lateral_peel_flow := -break_direction * center.z * 0.85
	var water_vel := Vector3(lateral_peel_flow, 0.0, shore_push)

	return {
		"height": center.x,
		"normal": normal,
		"water_velocity": water_vel,
		"foam": center.y,
		"face_energy": center.z,
	}


## Returns world positions of currently active peeling lip crests (for spray VFX & audio).
func get_active_peel_points(t: float = -1.0) -> Array[Vector3]:
	if t < 0.0:
		t = sim_time
	var pts: Array[Vector3] = []
	for i in range(NUM_SET_WAVES):
		var age := fposmod(t - float(i) * wave_spacing, set_period)
		var z_crest := z_spawn + age * wave_speed
		if z_crest < reef_origin_z - 6.0 or z_crest > z_fade_out - 10.0:
			continue
		var bx_peel := reef_origin_x - (z_crest - reef_origin_z) / reef_slope
		var wx := bx_peel * break_direction
		var wy := sample_height(wx, z_crest, t)
		pts.append(Vector3(wx, wy, z_crest))
	return pts


## Seconds until the next wave crest reaches the lineup takeoff zone (z = reef_origin_z).
func get_next_wave_eta_at_lineup() -> float:
	var best_eta := set_period
	var target_age := (reef_origin_z - z_spawn) / wave_speed
	for i in range(NUM_SET_WAVES):
		var age := fposmod(sim_time - float(i) * wave_spacing, set_period)
		var delta_age := fposmod(target_age - age, set_period)
		if delta_age < best_eta:
			best_eta = delta_age
	return best_eta


## Recommended lineup spawn point in the prime takeoff pocket beside the breakwater tip.
func get_lineup_spawn_position() -> Vector3:
	var wx := (reef_origin_x - 5.0) * break_direction
	var wz := reef_origin_z + 0.5
	var wy := sample_height(wx, wz, sim_time)
	return Vector3(wx, wy, wz)
