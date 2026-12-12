class_name XRSupRig
extends Node3D
## Horizon-locked OpenXR rig for Meta Quest 2 with headset-lean rail carving,
## standing stance calibration, Touch controller bindings, and desktop fallback camera.

signal stance_calibrated

@export var lean_deadzone_m: float = 0.045
@export var lean_max_lateral_m: float = 0.26
@export var lean_max_fore_aft_m: float = 0.24

var sup_board: SupBoard
var board_hud: BoardHud

var xr_origin: XROrigin3D
var xr_camera: XRCamera3D
var left_controller: XRController3D
var right_controller: XRController3D
var desktop_camera: Camera3D

var _xr_interface: XRInterface
var _neutral_head_local: Vector3 = Vector3(0.0, 1.62, 0.0)
var _calibrated: bool = false
var _auto_calibrate_timer: float = 0.65

# Desktop look state
var _desktop_yaw_offset: float = 0.0
var _desktop_pitch: float = -0.14
var _menu_stick_cooldown: float = 0.0


func _ready() -> void:
	_build_rig_nodes()
	_initialize_xr()
	if GameSettings:
		GameSettings.stance_calibration_requested.connect(calibrate_stance)


func setup(board: SupBoard, hud: BoardHud) -> void:
	sup_board = board
	board_hud = hud
	if sup_board:
		sup_board.board_reset.connect(_on_board_reset)
		_sync_rig_to_board(1.0)


func _on_board_reset() -> void:
	_sync_rig_to_board(1.0)


func _build_rig_nodes() -> void:
	xr_origin = XROrigin3D.new()
	xr_origin.name = "XROrigin3D"
	add_child(xr_origin)

	xr_camera = XRCamera3D.new()
	xr_camera.name = "XRCamera3D"
	xr_camera.near = 0.05
	xr_camera.far = 420.0
	xr_origin.add_child(xr_camera)

	left_controller = XRController3D.new()
	left_controller.name = "LeftController"
	left_controller.tracker = &"left_hand"
	left_controller.pose = &"grip_pose"
	left_controller.button_pressed.connect(_on_controller_button.bind(true))
	xr_origin.add_child(left_controller)
	_attach_hand_marker(left_controller, Color(0.18, 0.56, 0.72))

	right_controller = XRController3D.new()
	right_controller.name = "RightController"
	right_controller.tracker = &"right_hand"
	right_controller.pose = &"grip_pose"
	right_controller.button_pressed.connect(_on_controller_button.bind(false))
	xr_origin.add_child(right_controller)
	_attach_hand_marker(right_controller, Color(0.18, 0.56, 0.72))

	# Desktop test camera (active only when OpenXR is not running)
	desktop_camera = Camera3D.new()
	desktop_camera.name = "DesktopCamera"
	desktop_camera.position = Vector3(0.0, 1.68, 0.15)
	desktop_camera.near = 0.05
	desktop_camera.far = 420.0
	desktop_camera.fov = 78.0
	xr_origin.add_child(desktop_camera)


func _attach_hand_marker(ctrl: XRController3D, col: Color) -> void:
	var glove := MeshInstance3D.new()
	var sph := SphereMesh.new()
	sph.radius = 0.048
	sph.height = 0.096
	sph.radial_segments = 10
	sph.rings = 6
	glove.mesh = sph
	var mat := StandardMaterial3D.new()
	mat.albedo_color = col
	mat.roughness = 0.55
	glove.material_override = mat
	ctrl.add_child(glove)


func _initialize_xr() -> void:
	_xr_interface = XRServer.find_interface("OpenXR")
	if _xr_interface and _xr_interface.is_initialized():
		_enable_vr_mode()
		return

	if _xr_interface and _xr_interface.initialize():
		_enable_vr_mode()
	else:
		# Graceful desktop fallback for non-VR testing
		if GameSettings:
			GameSettings.is_vr_active = false
		desktop_camera.current = true
		xr_camera.current = false


func _enable_vr_mode() -> void:
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
	get_viewport().use_xr = true
	xr_camera.current = true
	desktop_camera.current = false
	if GameSettings:
		GameSettings.is_vr_active = true


func calibrate_stance() -> void:
	if GameSettings and GameSettings.is_vr_active and xr_camera:
		_neutral_head_local = xr_camera.position
	else:
		_neutral_head_local = Vector3(0.0, 1.65, 0.0)
	_calibrated = true
	stance_calibrated.emit()


func _on_controller_button(btn_name: String, is_left: bool) -> void:
	if btn_name == "ax_button":
		if board_hud and board_hud.menu_open:
			board_hud.activate_selected_option()
		elif GameSettings:
			GameSettings.request_lineup_reset()
	elif btn_name == "by_button":
		if GameSettings:
			GameSettings.request_stance_calibration()
	elif btn_name == "menu_button" and is_left:
		if GameSettings:
			GameSettings.request_menu_toggle()


func _unhandled_input(event: InputEvent) -> void:
	if GameSettings and GameSettings.is_vr_active:
		return

	if event is InputEventMouseMotion and Input.is_mouse_button_pressed(MOUSE_BUTTON_RIGHT):
		_desktop_yaw_offset = clampf(_desktop_yaw_offset - event.relative.x * 0.004, -1.55, 1.55)
		_desktop_pitch = clampf(_desktop_pitch - event.relative.y * 0.004, -0.75, 0.55)

	if event.is_action_pressed("reset_lineup") and GameSettings:
		GameSettings.request_lineup_reset()
	elif event.is_action_pressed("calibrate_stance") and GameSettings:
		GameSettings.request_stance_calibration()
	elif event.is_action_pressed("toggle_menu") and GameSettings:
		GameSettings.request_menu_toggle()

	# Quick desktop shortcuts for surf settings when menu is open or anytime
	if event is InputEventKey and event.pressed and not event.echo and GameSettings:
		match event.keycode:
			KEY_1:
				GameSettings.cycle_wave_preset()
			KEY_2:
				GameSettings.toggle_break_direction()
			KEY_3:
				GameSettings.cycle_lean_sensitivity()
			KEY_4:
				GameSettings.cycle_horizon_tilt()


func _physics_process(delta: float) -> void:
	if not sup_board:
		return

	_sync_rig_to_board(delta)

	if GameSettings and GameSettings.is_vr_active:
		_process_vr_lean_and_sticks(delta)
	else:
		_process_desktop_controls(delta)


func _sync_rig_to_board(delta: float) -> void:
	# Place XROrigin3D centered on the SUP deck.
	# Horizon-locked by default (horizon_tilt_factor = 0.0) so the board pitches/rolls
	# visibly beneath your feet while your horizon remains stable and comfortable!
	var deck_offset := Vector3(0.0, 0.075, 0.0)
	xr_origin.global_position = sup_board.global_position + deck_offset

	var tilt_k := GameSettings.horizon_tilt_factor if GameSettings else 0.0
	var target_pitch := sup_board.visual_pitch * tilt_k
	var target_roll := sup_board.visual_roll * tilt_k
	var smooth := clampf(delta * 18.0, 0.0, 1.0)
	xr_origin.rotation = Vector3(
		lerpf(xr_origin.rotation.x, target_pitch, smooth),
		sup_board.yaw,
		lerpf(xr_origin.rotation.z, target_roll, smooth)
	)


func _process_vr_lean_and_sticks(delta: float) -> void:
	if not _calibrated:
		_auto_calibrate_timer -= delta
		if _auto_calibrate_timer <= 0.0:
			calibrate_stance()

	# Compute headset offset relative to calibrated neutral standing center
	var head_local := xr_camera.position
	var raw_dx := head_local.x - _neutral_head_local.x
	var raw_dz := -(head_local.z - _neutral_head_local.z)  # +dz = leaning forward toward nose (-Z)

	var lat := _apply_deadzone_norm(raw_dx, lean_deadzone_m, lean_max_lateral_m)
	var fore := _apply_deadzone_norm(raw_dz, lean_deadzone_m, lean_max_fore_aft_m)

	sup_board.lean_lateral = lerpf(sup_board.lean_lateral, lat, clampf(delta * 12.0, 0.0, 1.0))
	sup_board.lean_fore_aft = lerpf(sup_board.lean_fore_aft, fore, clampf(delta * 10.0, 0.0, 1.0))

	# Thumbstick: navigates menu when open, or acts as gentle seated assist when closed
	var r_stick := right_controller.get_vector2("primary") if right_controller else Vector2.ZERO
	var l_stick := left_controller.get_vector2("primary") if left_controller else Vector2.ZERO

	if board_hud and board_hud.menu_open:
		_menu_stick_cooldown = maxf(0.0, _menu_stick_cooldown - delta)
		if _menu_stick_cooldown <= 0.0:
			if r_stick.y > 0.55 or l_stick.y > 0.55:
				board_hud.move_selection(-1)
				_menu_stick_cooldown = 0.24
			elif r_stick.y < -0.55 or l_stick.y < -0.55:
				board_hud.move_selection(1)
				_menu_stick_cooldown = 0.24
			elif absf(r_stick.x) > 0.65 or absf(l_stick.x) > 0.65:
				board_hud.activate_selected_option()
				_menu_stick_cooldown = 0.28
		sup_board.assist_yaw_input = 0.0
	else:
		var stick_x := r_stick.x if absf(r_stick.x) > absf(l_stick.x) else l_stick.x
		sup_board.assist_yaw_input = stick_x if absf(stick_x) > 0.18 else 0.0


func _process_desktop_controls(delta: float) -> void:
	var target_lat := Input.get_action_strength("lean_right") - Input.get_action_strength("lean_left")
	var target_fore := (Input.get_action_strength("paddle_forward") - Input.get_action_strength("paddle_back")) * 0.45

	sup_board.lean_lateral = lerpf(sup_board.lean_lateral, target_lat, clampf(delta * 9.0, 0.0, 1.0))
	sup_board.lean_fore_aft = lerpf(sup_board.lean_fore_aft, target_fore, clampf(delta * 8.0, 0.0, 1.0))
	sup_board.assist_yaw_input = 0.0

	if desktop_camera:
		desktop_camera.rotation = Vector3(_desktop_pitch, _desktop_yaw_offset, 0.0)


static func _apply_deadzone_norm(val: float, deadzone: float, max_val: float) -> float:
	var mag := absf(val)
	if mag <= deadzone:
		return 0.0
	var norm := (mag - deadzone) / maxf(max_val - deadzone, 0.01)
	return clampf(norm, 0.0, 1.0) * signf(val)
