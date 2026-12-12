class_name SupPaddle
extends Node3D
## Two-handed VR stand-up paddle with real-time wave-surface hydrodynamics.
##
## VR mode:
##   - Tracks Left & Right Quest 2 Touch controllers.
##   - Automatically assigns the higher hand to the top T-grip and lower hand to the shaft
##     (with hysteresis so switching paddle sides left <-> right is effortless).
##   - Samples blade immersion against WaveField and computes unified thrust + rudder/carve torque
##     via cross-product lever arms, driving Quest controller haptics & splash VFX.
##
## Desktop mode:
##   - Animates realistic alternating strokes (W/S) and left/right rudder dips (Q/E)
##     so full wave-catching and steering can be tested without a headset.

signal blade_water_entered(world_pos: Vector3, intensity: float)

@export var shaft_length: float = 1.88
@export var blade_length: float = 0.44
@export var blade_width: float = 0.21
@export var blade_drag_gain: float = 210.0
@export var rudder_lift_gain: float = 145.0

var wave_field: WaveField
var sup_board: SupBoard
var left_controller: XRController3D
var right_controller: XRController3D

var _paddle_mesh_root: Node3D
var _blade_tip_marker: Marker3D
var _splash_particles: GPUParticles3D

var _prev_blade_world: Vector3 = Vector3.ZERO
var _has_prev_blade: bool = false
var _was_in_water: bool = false
var _top_is_right: bool = true

# Desktop fallback animation state
var _desktop_stroke_phase: float = 0.0
var _desktop_side: float = 1.0  # +1 right side, -1 left side
var _desktop_stroke_active: float = 0.0


func _ready() -> void:
	_build_paddle_visual()
	_build_splash_particles()


func setup(wf: WaveField, board: SupBoard, left_ctrl: XRController3D, right_ctrl: XRController3D) -> void:
	wave_field = wf
	sup_board = board
	left_controller = left_ctrl
	right_controller = right_ctrl
	_has_prev_blade = false


func _physics_process(delta: float) -> void:
	if not wave_field or not sup_board:
		return

	var vr_tracked := _is_vr_controllers_active()
	if vr_tracked:
		_update_pose_from_vr()
	else:
		_update_pose_from_desktop(delta)

	_evaluate_blade_hydrodynamics(delta, vr_tracked)


func _is_vr_controllers_active() -> bool:
	if not GameSettings or not GameSettings.is_vr_active:
		return false
	if not left_controller or not right_controller:
		return false
	return left_controller.get_is_active() and right_controller.get_is_active()


func _update_pose_from_vr() -> void:
	var l_pos := left_controller.global_position
	var r_pos := right_controller.global_position

	# Hysteresis on which hand holds the top T-grip so flat transitions don't snap
	var height_diff := r_pos.y - l_pos.y
	if height_diff > 0.10:
		_top_is_right = true
	elif height_diff < -0.10:
		_top_is_right = false

	var top_pos := r_pos if _top_is_right else l_pos
	var bot_pos := l_pos if _top_is_right else r_pos
	var bot_ctrl := left_controller if _top_is_right else right_controller

	var shaft_vec := bot_pos - top_pos
	if shaft_vec.length_squared() < 0.0025:
		shaft_vec = Vector3.DOWN

	var shaft_dir := shaft_vec.normalized()  # Points from T-grip down toward blade tip

	# Orient blade face using lower-hand controller twist (lets player feather/angle rudder!)
	var ctrl_fwd := -bot_ctrl.global_transform.basis.z
	var blade_face := ctrl_fwd.slide(shaft_dir)
	if blade_face.length_squared() < 0.01:
		blade_face = sup_board.get_forward_xz().slide(shaft_dir)
	if blade_face.length_squared() < 0.01:
		blade_face = Vector3.FORWARD.slide(shaft_dir)
	blade_face = blade_face.normalized()

	var blade_side := shaft_dir.cross(blade_face).normalized()
	# Re-orthogonalize blade_face so basis is strictly orthonormal right-handed
	blade_face = blade_side.cross(shaft_dir).normalized()

	# Local paddle coordinates: -Y points along shaft toward blade tip, +Z is blade face normal
	var up_axis := -shaft_dir
	var basis := Basis(blade_side, up_axis, blade_face)

	# Anchor T-grip at top_pos
	global_transform = Transform3D(basis, top_pos)


func _update_pose_from_desktop(delta: float) -> void:
	var fwd_in := Input.get_action_strength("paddle_forward") - Input.get_action_strength("paddle_back")
	var dip_left := Input.is_action_pressed("paddle_left_dip")
	var dip_right := Input.is_action_pressed("paddle_right_dip")

	if dip_left:
		_desktop_side = -1.0
	elif dip_right:
		_desktop_side = 1.0

	var board_basis := Basis(Vector3.UP, sup_board.yaw)
	var board_pos := sup_board.global_position

	var top_local := Vector3(-_desktop_side * 0.14, 1.48, -0.18)
	var bot_local := Vector3(_desktop_side * 0.42, 0.88, -0.25)

	if absf(fwd_in) > 0.1:
		_desktop_stroke_active = lerpf(_desktop_stroke_active, 1.0, clampf(delta * 10.0, 0.0, 1.0))
		_desktop_stroke_phase += delta * 5.2 * signf(fwd_in)
		# Alternate side smoothly every couple of strokes when neither Q nor E is held
		if not dip_left and not dip_right and _desktop_stroke_phase > TAU * 2.0:
			_desktop_stroke_phase -= TAU * 2.0
			_desktop_side = -_desktop_side

		var sweep_z := -cos(_desktop_stroke_phase) * 0.62
		var lift_y := maxf(sin(_desktop_stroke_phase), -0.35) * 0.34
		top_local = Vector3(-_desktop_side * 0.10, 1.50 - lift_y * 0.2, sweep_z * 0.35 - 0.12)
		bot_local = Vector3(_desktop_side * 0.48, 0.62 + lift_y, sweep_z - 0.15)
	elif dip_left or dip_right:
		# Rudder / carve brace dip directly in the water beside the tail/mid-rail
		top_local = Vector3(-_desktop_side * 0.12, 1.38, 0.10)
		bot_local = Vector3(_desktop_side * 0.56, 0.48, 0.38)
	else:
		# Relaxed carry pose across chest ready to drop in
		top_local = Vector3(-0.34, 1.24, -0.38)
		bot_local = Vector3(0.46, 0.96, -0.44)

	var top_world := board_pos + board_basis * top_local
	var bot_world := board_pos + board_basis * bot_local
	var shaft_dir := (bot_world - top_world).normalized()
	var up_axis := -shaft_dir
	var blade_face := sup_board.get_forward_xz().slide(shaft_dir).normalized()
	var blade_side := shaft_dir.cross(blade_face).normalized()
	blade_face = blade_side.cross(shaft_dir).normalized()
	global_transform = Transform3D(Basis(blade_side, up_axis, blade_face), top_world)


func _evaluate_blade_hydrodynamics(delta: float, vr_tracked: bool) -> void:
	var blade_pos := _blade_tip_marker.global_position
	if not _has_prev_blade:
		_prev_blade_world = blade_pos
		_has_prev_blade = true
		return

	var blade_vel := (blade_pos - _prev_blade_world) / maxf(delta, 0.001)
	_prev_blade_world = blade_pos

	var sample := wave_field.sample_full(blade_pos.x, blade_pos.z)
	var wave_h: float = sample["height"]
	var water_vel: Vector3 = sample["water_velocity"]

	var submerge_depth := wave_h - blade_pos.y
	var immersion := clampf((submerge_depth + blade_length * 0.35) / blade_length, 0.0, 1.0)
	var in_water := submerge_depth > -0.06

	if in_water and not _was_in_water:
		blade_water_entered.emit(Vector3(blade_pos.x, wave_h, blade_pos.z), clampf(blade_vel.length() / 4.0, 0.25, 1.0))
		if vr_tracked:
			_pulse_haptics(0.28, 0.05)
	_was_in_water = in_water

	if _splash_particles:
		_splash_particles.global_position = Vector3(blade_pos.x, wave_h + 0.04, blade_pos.z)
		_splash_particles.emitting = immersion > 0.12 and (blade_vel - water_vel).length() > 1.2

	if immersion <= 0.02:
		return

	# Relative velocity of blade through local water (horizontal + vertical)
	var v_rel := blade_vel - water_vel
	var v_rel_horiz := Vector3(v_rel.x, 0.0, v_rel.z)
	var rel_speed := v_rel_horiz.length()
	if rel_speed < 0.05:
		return

	# Blade face normal projected horizontally
	var face_n := global_transform.basis.z
	var face_horiz := Vector3(face_n.x, 0.0, face_n.z)
	if face_horiz.length_squared() < 0.01:
		face_horiz = sup_board.get_forward_xz()
	else:
		face_horiz = face_horiz.normalized()

	# Hydrodynamic force exerted BY water ON the paddle -> transferred to board:
	# 1) Normal face drag (strong when pulling blade flat against water)
	var v_dot_n := v_rel_horiz.dot(face_horiz)
	var force_normal := -face_horiz * (v_dot_n * absf(v_dot_n) * 0.35 + v_dot_n * 0.85) * blade_drag_gain * immersion

	# 2) Tangential / rudder drag (gives reliable side-rudder steering even if blade is angled)
	var force_rudder := -v_rel_horiz * clampf(rel_speed, 0.0, 8.0) * 0.24 * rudder_lift_gain * immersion

	var total_force := force_normal + force_rudder
	# Clamp peak force so erratic controller swings never launch the board unrealistically
	if total_force.length() > 820.0:
		total_force = total_force.normalized() * 820.0

	# Unified lever-arm yaw torque: (r x F).y = rz * Fx - rx * Fz in board-local space!
	var lever_world := blade_pos - sup_board.global_position
	var fwd := sup_board.get_forward_xz()
	var right := sup_board.get_right_xz()
	var rx := lever_world.dot(right)
	var rz := -lever_world.dot(fwd)  # Local +Z is aft (tail)
	var fx := total_force.dot(right)
	var fz := -total_force.dot(fwd)

	# Slightly tame forward-stroke yaw so paddling straight feels natural & fun in VR,
	# while keeping rudder steering crisp at wave speeds.
	var torque_y := (rz * fx - rx * fz) * 0.72

	sup_board.apply_paddle_hydro_force(total_force, torque_y, immersion)

	# Continuous tactile Quest haptic rumble proportional to paddle bite in the water
	if vr_tracked:
		var bite := clampf(total_force.length() / 420.0, 0.0, 1.0) * immersion
		if bite > 0.06:
			_pulse_haptics(bite * 0.55, 0.04)


func _pulse_haptics(amplitude: float, duration: float) -> void:
	if not GameSettings or not GameSettings.haptics_enabled:
		return
	var bot_ctrl := left_controller if _top_is_right else right_controller
	var top_ctrl := right_controller if _top_is_right else left_controller
	if bot_ctrl and bot_ctrl.get_is_active():
		bot_ctrl.trigger_haptic_pulse("haptic", 110.0, clampf(amplitude, 0.0, 1.0), duration, 0.0)
	if top_ctrl and top_ctrl.get_is_active():
		top_ctrl.trigger_haptic_pulse("haptic", 85.0, clampf(amplitude * 0.45, 0.0, 1.0), duration, 0.0)


func _build_paddle_visual() -> void:
	_paddle_mesh_root = Node3D.new()
	_paddle_mesh_root.name = "PaddleVisual"
	add_child(_paddle_mesh_root)

	var carbon_mat := StandardMaterial3D.new()
	carbon_mat.albedo_color = Color(0.14, 0.16, 0.19)
	carbon_mat.roughness = 0.35

	var wood_mat := StandardMaterial3D.new()
	wood_mat.albedo_color = Color(0.76, 0.52, 0.28)
	wood_mat.roughness = 0.32

	var coral_mat := StandardMaterial3D.new()
	coral_mat.albedo_color = Color(0.96, 0.40, 0.22)
	coral_mat.roughness = 0.28

	# Ergonomic T-Grip handle centered at local origin (0, 0, 0)
	var t_grip := MeshInstance3D.new()
	var tg_cyl := CylinderMesh.new()
	tg_cyl.top_radius = 0.017
	tg_cyl.bottom_radius = 0.017
	tg_cyl.height = 0.11
	tg_cyl.radial_segments = 10
	t_grip.mesh = tg_cyl
	t_grip.material_override = carbon_mat
	t_grip.rotation_degrees = Vector3(0.0, 0.0, 90.0)
	_paddle_mesh_root.add_child(t_grip)

	# Shaft extending down along -Y
	var shaft := MeshInstance3D.new()
	var s_cyl := CylinderMesh.new()
	s_cyl.top_radius = 0.014
	s_cyl.bottom_radius = 0.014
	s_cyl.height = shaft_length - blade_length * 0.7
	s_cyl.radial_segments = 10
	shaft.mesh = s_cyl
	shaft.material_override = carbon_mat
	shaft.position = Vector3(0.0, -(shaft_length - blade_length * 0.7) * 0.5, 0.0)
	_paddle_mesh_root.add_child(shaft)

	# Stylized Teardrop SUP Blade (slightly canted 8 deg forward like a real SUP paddle!)
	var blade_holder := Node3D.new()
	blade_holder.position = Vector3(0.0, -(shaft_length - blade_length * 0.5), 0.0)
	blade_holder.rotation_degrees = Vector3(-8.0, 0.0, 0.0)
	_paddle_mesh_root.add_child(blade_holder)

	var blade := MeshInstance3D.new()
	var b_box := BoxMesh.new()
	b_box.size = Vector3(blade_width, blade_length, 0.018)
	blade.mesh = b_box
	blade.material_override = wood_mat
	blade_holder.add_child(blade)

	# High-visibility coral tip stripe so blade depth in water reads clearly in VR
	var tip_stripe := MeshInstance3D.new()
	var ts_box := BoxMesh.new()
	ts_box.size = Vector3(blade_width + 0.004, 0.11, 0.022)
	tip_stripe.mesh = ts_box
	tip_stripe.material_override = coral_mat
	tip_stripe.position = Vector3(0.0, -blade_length * 0.34, 0.0)
	blade_holder.add_child(tip_stripe)

	_blade_tip_marker = Marker3D.new()
	_blade_tip_marker.name = "BladeTip"
	_blade_tip_marker.position = Vector3(0.0, -blade_length * 0.35, 0.0)
	blade_holder.add_child(_blade_tip_marker)


func _build_splash_particles() -> void:
	_splash_particles = GPUParticles3D.new()
	_splash_particles.name = "PaddleSplash"
	_splash_particles.top_level = true
	_splash_particles.amount = 18
	_splash_particles.lifetime = 0.45
	_splash_particles.emitting = false

	var quad := QuadMesh.new()
	quad.size = Vector2(0.18, 0.18)
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.96, 0.99, 1.0, 0.85)
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	quad.material = mat
	_splash_particles.draw_pass_1 = quad

	var pm := ParticleProcessMaterial.new()
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	pm.emission_sphere_radius = 0.16
	pm.direction = Vector3(0.0, 1.0, 0.0)
	pm.spread = 48.0
	pm.initial_velocity_min = 1.4
	pm.initial_velocity_max = 3.2
	pm.gravity = Vector3(0.0, -8.5, 0.0)
	pm.scale_min = 0.4
	pm.scale_max = 1.05
	_splash_particles.process_material = pm

	add_child(_splash_particles)
