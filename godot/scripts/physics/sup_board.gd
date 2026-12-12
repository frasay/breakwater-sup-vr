class_name SupBoard
extends Node3D
## Stand-up paddleboard surf physics & procedural stylized 9'6" surf-SUP visual.
## Uses multi-point WaveField buoyancy, gravity wave-face drop-in, rail carving,
## fin directional grip, and unified paddle force/torque integration.

signal wiped_out
signal wave_caught
signal board_reset

# --- Board Physical Dimensions ---
@export var board_length: float = 2.90
@export var board_width: float = 0.78
@export var board_mass: float = 82.0  # Rider + SUP combined mass (kg)

# --- Surf Tuning Parameters ---
@export var gravity_slope_gain: float = 19.5
@export var planing_boost_gain: float = 12.5
@export var forward_drag_coeff: float = 0.22
@export var fin_lateral_grip: float = 6.2
@export var carve_turn_gain: float = 0.42
@export var yaw_damping: float = 3.0
@export var max_surf_speed: float = 13.5

var wave_field: WaveField
var coastal_env: CoastalEnvironment

# Kinematic state (horizontal XZ velocity + heading yaw + smoothed visual pitch/roll)
var velocity: Vector3 = Vector3.ZERO
var yaw: float = PI - 0.25
var yaw_rate: float = 0.0
var visual_pitch: float = 0.0
var visual_roll: float = 0.0
var deck_height_y: float = 0.0

# Inputs set each physics frame by XRSupRig and SupPaddle
var lean_lateral: float = 0.0   # -1 (left rail) .. +1 (right rail)
var lean_fore_aft: float = 0.0  # -1 (tail stall) .. +1 (nose forward trim)
var assist_yaw_input: float = 0.0

# Accumulated paddle impulses cleared each physics tick
var _paddle_force_world: Vector3 = Vector3.ZERO
var _paddle_torque_y: float = 0.0
var _paddle_immersion_recent: float = 0.0

# Ride & balance state
var is_riding_wave: bool = false
var is_wiped_out: bool = false
var _wipeout_timer: float = 0.0
var _balance: float = 1.0
var _ride_start_pos: Vector3 = Vector3.ZERO
var _last_frame_pos: Vector3 = Vector3.ZERO

var _visual_root: Node3D
var _rail_spray: GPUParticles3D


func _ready() -> void:
	_build_sup_visual()
	_build_wake_particles()
	if GameSettings:
		GameSettings.lineup_reset_requested.connect(reset_to_lineup)
		GameSettings.settings_changed.connect(_on_settings_changed)


func setup(wf: WaveField, env: CoastalEnvironment) -> void:
	wave_field = wf
	coastal_env = env
	reset_to_lineup()


func _on_settings_changed() -> void:
	# Mirror board side cleanly when switching right-hander <-> left-hander
	reset_to_lineup()


func reset_to_lineup() -> void:
	var bdir := GameSettings.break_direction if GameSettings else 1.0
	if wave_field:
		var spawn := wave_field.get_lineup_spawn_position()
		global_position = spawn
		deck_height_y = spawn.y
	else:
		global_position = Vector3(10.5 * bdir, 0.0, -15.0)
		deck_height_y = 0.0

	# Face shoreward (+Z) angled slightly toward the open peeling wall (-X for right-hander)
	yaw = PI - 0.25 * bdir
	yaw_rate = 0.0
	velocity = Vector3.ZERO
	visual_pitch = 0.0
	visual_roll = 0.0
	is_riding_wave = false
	is_wiped_out = false
	_wipeout_timer = 0.0
	_balance = 1.0
	_last_frame_pos = global_position
	_apply_visual_transform()

	if GameSettings:
		GameSettings.record_ride_finished()
		GameSettings.ride_state = "LINEUP"
		GameSettings.balance_stability = 1.0

	board_reset.emit()


## Called by SupPaddle during physics tick with hydrodynamic world force and yaw torque.
func apply_paddle_hydro_force(force_world: Vector3, torque_y: float, immersion: float) -> void:
	_paddle_force_world += force_world
	_paddle_torque_y += torque_y
	_paddle_immersion_recent = maxf(_paddle_immersion_recent, immersion)


func get_forward_xz() -> Vector3:
	return Vector3(-sin(yaw), 0.0, -cos(yaw)).normalized()


func get_right_xz() -> Vector3:
	return Vector3(cos(yaw), 0.0, -sin(yaw)).normalized()


func _physics_process(delta: float) -> void:
	if not wave_field:
		return

	var fwd := get_forward_xz()
	var right := get_right_xz()

	# --- 1. Multi-point Wave Sampling (Nose, Tail, Left Rail, Right Rail, Center) ---
	var pos := global_position
	var half_l := board_length * 0.45
	var half_w := board_width * 0.48

	var s_center := wave_field.sample_full(pos.x, pos.z)
	var h_nose := wave_field.sample_height(pos.x + fwd.x * half_l, pos.z + fwd.z * half_l)
	var h_tail := wave_field.sample_height(pos.x - fwd.x * half_l, pos.z - fwd.z * half_l)
	var h_right := wave_field.sample_height(pos.x + right.x * half_w, pos.z + right.z * half_w)
	var h_left := wave_field.sample_height(pos.x - right.x * half_w, pos.z - right.z * half_w)

	var wave_h: float = s_center["height"]
	var wave_normal: Vector3 = s_center["normal"]
	var water_vel: Vector3 = s_center["water_velocity"]
	var foam: float = s_center["foam"]
	var face_energy: float = s_center["face_energy"]

	# Wipeout recovery timer (gentle slowdown, never flips VR camera)
	if is_wiped_out:
		_wipeout_timer -= delta
		velocity = velocity.lerp(water_vel * 0.35, clampf(delta * 3.5, 0.0, 1.0))
		yaw_rate = lerpf(yaw_rate, 0.0, clampf(delta * 4.0, 0.0, 1.0))
		if _wipeout_timer <= 0.0:
			is_wiped_out = false
			_balance = 0.85
		_finish_board_step(delta, wave_h, h_nose, h_tail, h_right, h_left, fwd, right, face_energy, foam)
		return

	# --- 2. Decompose Board Velocity Relative to Water ---
	var rel_vel := velocity - water_vel * 0.55
	var v_fwd := rel_vel.dot(fwd)
	var v_lat := rel_vel.dot(right)
	var speed_fwd := velocity.dot(fwd)

	# --- 3. Wave Gravity Drop-In & Planing Lift ---
	# Slope downward along nose (> 0 when nose points downhill on the wave front face)
	var pitch_slope := (h_tail - h_nose) / (2.0 * half_l)
	var roll_slope := (h_left - h_right) / (2.0 * half_w)

	var accel := Vector3.ZERO
	# Gravity pulls board downhill along the wave surface
	accel += fwd * (pitch_slope * gravity_slope_gain)
	accel += right * (roll_slope * gravity_slope_gain * 0.38)

	# Fore-aft headset trim modulates acceleration vs. tail stall on the wave face
	var trim_factor := 1.0 + lean_fore_aft * 0.30
	if face_energy > 0.16 and pitch_slope > 0.03:
		# Planing boost when dropping in / trimming across the pocket
		var catch_readiness := clampf((speed_fwd + 1.0) / 3.0, 0.35, 1.35)
		var catch_boost := face_energy * clampf(pitch_slope * 2.8, 0.15, 1.35) * planing_boost_gain * trim_factor * catch_readiness
		accel += fwd * catch_boost
		# Gentle down-the-line wave face push keeps the board locked into the pocket when carving
		accel += Vector3(0.0, 0.0, face_energy * 2.8)

	# Tail stall braking when leaning strongly back at high speed
	if lean_fore_aft < -0.25 and speed_fwd > 3.5:
		accel -= fwd * (absf(lean_fore_aft) * speed_fwd * 0.35)

	# Whitewater bore push if caught behind the peel line
	if foam > 0.55:
		accel += Vector3(0.0, 0.0, foam * 2.6)

	# --- 4. Fin Grip & Hydrodynamic Drag ---
	var drag_fwd := -fwd * (v_fwd * forward_drag_coeff + v_fwd * absf(v_fwd) * 0.022)
	var fin_force := -right * (v_lat * fin_lateral_grip)
	accel += drag_fwd + fin_force

	# --- 5. Paddle Hydrodynamic Force & Torque ---
	accel += _paddle_force_world / board_mass

	# --- 6. Rail Carving Yaw (Headset Lean + Paddle Torque + Optional Thumbstick Assist) ---
	var lean_sens := GameSettings.lean_sensitivity if GameSettings else 1.0
	var eff_lean := clampf(lean_lateral * lean_sens, -1.35, 1.35)

	# Carving turns right (negative yaw_rate) when leaning right (+eff_lean) with forward speed!
	var speed_for_carve := clampf(absf(speed_fwd), 0.0, 11.0)
	var tail_pivot_bonus := 1.0 + maxf(-lean_fore_aft, 0.0) * 0.45
	var carve_yaw_accel := -eff_lean * (0.65 + speed_for_carve * carve_turn_gain) * tail_pivot_bonus
	var paddle_yaw_accel := _paddle_torque_y / (board_mass * 0.28)
	var assist_yaw_accel := -assist_yaw_input * 1.45

	yaw_rate += (carve_yaw_accel + paddle_yaw_accel + assist_yaw_accel) * delta
	yaw_rate *= exp(-yaw_damping * delta)
	yaw_rate = clampf(yaw_rate, -2.4, 2.4)
	yaw = wrapf(yaw + yaw_rate * delta, -PI, PI)

	# Integrate horizontal velocity & cap speed
	velocity += accel * delta
	velocity.y = 0.0
	var horiz_speed := velocity.length()
	if horiz_speed > max_surf_speed:
		velocity = velocity * (max_surf_speed / horiz_speed)

	# --- 7. Breakwater Rock Soft Collision ---
	if coastal_env:
		for rock in coastal_env.rock_colliders:
			var r_pos := Vector2(rock.x, rock.z)
			var b_pos := Vector2(pos.x, pos.z)
			var diff := b_pos - r_pos
			var rad: float = rock.z + 1.65
			var dist := diff.length()
			if dist < rad and dist > 0.001:
				var push_dir := diff / dist
				global_position.x = r_pos.x + push_dir.x * rad
				global_position.z = r_pos.y + push_dir.y * rad
				var push3 := Vector3(push_dir.x, 0.0, push_dir.y)
				if velocity.dot(push3) < 0.0:
					velocity = velocity.slide(push3) * 0.55
				velocity += push3 * 2.2

	# --- 8. Balance & Gentle Wipeout Detection ---
	# Forgiving arcade-sim balance: only threatens wipeout on extreme nose-pearl or deep whitewater hit
	var stability_drain := 0.0
	if pitch_slope > 0.34 and lean_fore_aft > 0.65 and speed_fwd > 6.5:
		stability_drain += 0.55  # Pearling nose warning
	if foam > 0.88 and absf(eff_lean) > 0.95:
		stability_drain += 0.45  # Heavy whitewater while over-banked
	if _paddle_immersion_recent > 0.25:
		stability_drain *= 0.45  # Bracing with the paddle in water stabilizes you!

	if stability_drain > 0.0:
		_balance = maxf(0.0, _balance - stability_drain * delta)
	else:
		_balance = minf(1.0, _balance + 0.42 * delta)

	if _balance <= 0.02:
		_trigger_wipeout()

	# --- 9. Ride State Tracking & Telemetry ---
	var riding_now := (face_energy > 0.24 and speed_fwd > 4.2) or (is_riding_wave and speed_fwd > 3.2 and (face_energy > 0.12 or foam > 0.30))
	if riding_now and not is_riding_wave:
		is_riding_wave = true
		_ride_start_pos = global_position
		if GameSettings:
			GameSettings.waves_caught += 1
		wave_caught.emit()
	elif not riding_now and is_riding_wave:
		is_riding_wave = false
		if GameSettings:
			GameSettings.record_ride_finished()

	_finish_board_step(delta, wave_h, h_nose, h_tail, h_right, h_left, fwd, right, face_energy, foam)

	# Reset per-frame paddle accumulators
	_paddle_force_world = Vector3.ZERO
	_paddle_torque_y = 0.0
	_paddle_immersion_recent = 0.0


func _trigger_wipeout() -> void:
	is_wiped_out = true
	_wipeout_timer = 1.65
	is_riding_wave = false
	velocity *= 0.35
	if GameSettings:
		GameSettings.record_ride_finished()
		GameSettings.ride_state = "WIPEOUT"
	wiped_out.emit()


func _finish_board_step(
	delta: float,
	wave_h: float,
	h_nose: float,
	h_tail: float,
	h_right: float,
	h_left: float,
	fwd: Vector3,
	_right: Vector3,
	face_energy: float,
	_foam: float
) -> void:
	# Move horizontally & smoothly track ocean elevation
	global_position.x += velocity.x * delta
	global_position.z += velocity.z * delta
	deck_height_y = lerpf(deck_height_y, wave_h + 0.06, clampf(delta * 14.0, 0.0, 1.0))
	global_position.y = deck_height_y

	# Keep inside generous coastal bounds
	global_position.x = clampf(global_position.x, -165.0, 165.0)
	global_position.z = clampf(global_position.z, -70.0, 108.0)

	# Board visual pitch & roll (follows wave face + dynamic rail banking when carving)
	var half_l := board_length * 0.45
	var half_w := board_width * 0.48
	var target_pitch := atan2(h_nose - h_tail, 2.0 * half_l) - lean_fore_aft * 0.08
	var target_roll_wave := atan2(h_left - h_right, 2.0 * half_w)
	var carve_bank := -lean_lateral * clampf(velocity.length() / 8.0, 0.15, 1.0) * 0.30
	var target_roll := clampf(target_roll_wave + carve_bank, -0.58, 0.58)
	target_pitch = clampf(target_pitch, -0.55, 0.55)

	visual_pitch = lerpf(visual_pitch, target_pitch, clampf(delta * 10.0, 0.0, 1.0))
	visual_roll = lerpf(visual_roll, target_roll, clampf(delta * 10.0, 0.0, 1.0))
	_apply_visual_transform()

	# Rail / wake spray intensity
	var speed := velocity.length()
	if _rail_spray:
		_rail_spray.emitting = speed > 3.2 and not is_wiped_out
		var pm := _rail_spray.process_material as ParticleProcessMaterial
		if pm:
			pm.initial_velocity_min = speed * 0.25
			pm.initial_velocity_max = speed * 0.55

	# Update GameSettings telemetry
	if GameSettings:
		GameSettings.board_speed_mps = speed
		GameSettings.balance_stability = _balance
		if speed > GameSettings.top_speed_mps:
			GameSettings.top_speed_mps = speed
		if is_wiped_out:
			GameSettings.ride_state = "WIPEOUT"
		elif is_riding_wave:
			GameSettings.ride_state = "RIDING"
			GameSettings.current_ride_time += delta
			GameSettings.current_ride_distance += global_position.distance_to(_last_frame_pos)
		elif face_energy > 0.18 and velocity.dot(fwd) > 2.0:
			GameSettings.ride_state = "CATCHING"
		elif speed > 1.0:
			GameSettings.ride_state = "PADDLING"
		else:
			GameSettings.ride_state = "LINEUP"

	_last_frame_pos = global_position


func _apply_visual_transform() -> void:
	# Node3D root carries yaw + XZ/Y; child _visual_root tilts with pitch & roll
	rotation = Vector3(0.0, yaw, 0.0)
	if _visual_root:
		_visual_root.rotation = Vector3(visual_pitch, 0.0, visual_roll)


func _build_sup_visual() -> void:
	_visual_root = Node3D.new()
	_visual_root.name = "BoardVisual"
	add_child(_visual_root)

	# --- Sculpted Procedural 9'6" Surf-SUP Hull Mesh ---
	var hull_mesh := _create_surf_sup_mesh()
	var hull_mat := StandardMaterial3D.new()
	hull_mat.albedo_color = Color(0.96, 0.94, 0.88)  # Warm cream surfboard fiberglass
	hull_mat.roughness = 0.22
	hull_mat.metallic = 0.0

	var hull_inst := MeshInstance3D.new()
	hull_inst.name = "Hull"
	hull_inst.mesh = hull_mesh
	hull_inst.material_override = hull_mat
	_visual_root.add_child(hull_inst)

	# Coastal turquoise rail accent stripe along the nose deck
	var stripe := MeshInstance3D.new()
	var s_box := BoxMesh.new()
	s_box.size = Vector3(0.14, 0.015, 2.45)
	stripe.mesh = s_box
	var stripe_mat := StandardMaterial3D.new()
	stripe_mat.albedo_color = Color(0.06, 0.62, 0.66)
	stripe_mat.roughness = 0.25
	stripe.material_override = stripe_mat
	stripe.position = Vector3(0.0, 0.062, -0.04)
	_visual_root.add_child(stripe)

	# Grippy charcoal EVA traction pad (gives clear visual footing anchor in VR!)
	var pad := MeshInstance3D.new()
	var p_box := BoxMesh.new()
	p_box.size = Vector3(0.58, 0.018, 1.55)
	pad.mesh = p_box
	var pad_mat := StandardMaterial3D.new()
	pad_mat.albedo_color = Color(0.16, 0.19, 0.22)
	pad_mat.roughness = 0.92
	pad.material_override = pad_mat
	pad.position = Vector3(0.0, 0.068, 0.14)
	_visual_root.add_child(pad)

	# Coral-orange nose chevron so rider immediately reads board heading
	var nose_marker := MeshInstance3D.new()
	var nm := PrismMesh.new()
	nm.size = Vector3(0.24, 0.02, 0.26)
	nose_marker.mesh = nm
	var nm_mat := StandardMaterial3D.new()
	nm_mat.albedo_color = Color(0.95, 0.42, 0.22)
	nm_mat.roughness = 0.35
	nose_marker.material_override = nm_mat
	nose_marker.position = Vector3(0.0, 0.072, -0.96)
	nose_marker.rotation_degrees = Vector3(-90.0, 0.0, 0.0)
	_visual_root.add_child(nose_marker)

	# Center surf fin underneath the tail
	var fin := MeshInstance3D.new()
	var f_box := BoxMesh.new()
	f_box.size = Vector3(0.02, 0.24, 0.26)
	fin.mesh = f_box
	fin.material_override = pad_mat
	fin.position = Vector3(0.0, -0.14, 1.05)
	_visual_root.add_child(fin)


func _create_surf_sup_mesh() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)

	# Cross-sectional stations from nose (z = -1.45) to tail (z = +1.45)
	var z_vals := [-1.45, -1.28, -0.95, -0.45, 0.10, 0.65, 1.08, 1.34, 1.45]
	var w_vals := [0.06, 0.24, 0.36, 0.39, 0.39, 0.35, 0.27, 0.17, 0.09]
	var rocker := [0.11, 0.055, 0.015, 0.0, 0.0, 0.005, 0.02, 0.045, 0.065]
	var thick := [0.03, 0.065, 0.095, 0.115, 0.115, 0.10, 0.08, 0.055, 0.035]

	var ring_pts := 10
	var rings: Array[PackedVector3Array] = []

	for i in range(z_vals.size()):
		var ring := PackedVector3Array()
		var z: float = z_vals[i]
		var hw: float = w_vals[i]
		var rk: float = rocker[i]
		var ht: float = thick[i] * 0.5
		for j in range(ring_pts):
			var ang := (float(j) / float(ring_pts)) * TAU
			var x := cos(ang) * hw
			var y := sin(ang) * ht + rk
			# Flatten top deck slightly for standing stability
			if y > rk:
				y = lerpf(y, rk + ht * 0.85, 0.35)
			ring.append(Vector3(x, y, z))
		rings.append(ring)

	for i in range(rings.size() - 1):
		var r0 := rings[i]
		var r1 := rings[i + 1]
		for j in range(ring_pts):
			var jn := (j + 1) % ring_pts
			st.add_vertex(r0[j])
			st.add_vertex(r1[j])
			st.add_vertex(r1[jn])

			st.add_vertex(r0[j])
			st.add_vertex(r1[jn])
			st.add_vertex(r0[jn])

	# Cap nose & tail cleanly
	var nose_c := Vector3(0.0, rocker[0], z_vals[0] - 0.03)
	for j in range(ring_pts):
		var jn := (j + 1) % ring_pts
		st.add_vertex(nose_c)
		st.add_vertex(rings[0][jn])
		st.add_vertex(rings[0][j])

	var last := rings.size() - 1
	var tail_c := Vector3(0.0, rocker[last], z_vals[last] + 0.02)
	for j in range(ring_pts):
		var jn := (j + 1) % ring_pts
		st.add_vertex(tail_c)
		st.add_vertex(rings[last][j])
		st.add_vertex(rings[last][jn])

	st.generate_normals()
	return st.commit()


func _build_wake_particles() -> void:
	_rail_spray = GPUParticles3D.new()
	_rail_spray.name = "WakeSpray"
	_rail_spray.position = Vector3(0.0, 0.02, 1.25)
	_rail_spray.amount = 24
	_rail_spray.lifetime = 0.55
	_rail_spray.emitting = false

	var quad := QuadMesh.new()
	quad.size = Vector2(0.24, 0.24)
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.95, 0.99, 1.0, 0.78)
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	quad.material = mat
	_rail_spray.draw_pass_1 = quad

	var pm := ParticleProcessMaterial.new()
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	pm.emission_box_extents = Vector3(0.32, 0.05, 0.15)
	pm.direction = Vector3(0.0, 0.45, 1.0)
	pm.spread = 32.0
	pm.initial_velocity_min = 1.2
	pm.initial_velocity_max = 2.6
	pm.gravity = Vector3(0.0, -7.0, 0.0)
	pm.scale_min = 0.4
	pm.scale_max = 1.15
	_rail_spray.process_material = pm

	_visual_root.add_child(_rail_spray)
