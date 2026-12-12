class_name BoardHud
extends Node3D
## Lightweight diegetic board-nose telemetry display + toggleable Surf & Comfort Menu.
## Mounted in world space on the SUP board nose so players never experience face-locked HUD strain.

var sup_board: SupBoard
var menu_open: bool = false
var selected_index: int = 0

var _status_label: Label3D
var _menu_root: Node3D
var _menu_label: Label3D
var _toast_label: Label3D
var _toast_timer: float = 0.0

const MENU_ITEMS := 5


func _ready() -> void:
	_build_board_readout()
	_build_comfort_menu()
	if GameSettings:
		GameSettings.menu_toggle_requested.connect(toggle_menu)
		GameSettings.settings_changed.connect(_refresh_menu_text)


func setup(board: SupBoard) -> void:
	sup_board = board
	if sup_board:
		sup_board.wave_caught.connect(func(): show_toast("WAVE CAUGHT! CARVE RIGHT ->"))
		sup_board.wiped_out.connect(func(): show_toast("WIPEOUT — RECOVERING..."))
		sup_board.board_reset.connect(func(): show_toast("BACK IN LINEUP"))


func show_toast(msg: String, duration: float = 2.2) -> void:
	if _toast_label:
		_toast_label.text = msg
		_toast_label.visible = true
		_toast_timer = duration


func toggle_menu() -> void:
	menu_open = not menu_open
	if _menu_root:
		_menu_root.visible = menu_open
	_refresh_menu_text()


func move_selection(delta_idx: int) -> void:
	selected_index = posmod(selected_index + delta_idx, MENU_ITEMS)
	_refresh_menu_text()


func activate_selected_option() -> void:
	if not GameSettings:
		return
	match selected_index:
		0:
			GameSettings.cycle_wave_preset()
		1:
			GameSettings.toggle_break_direction()
		2:
			GameSettings.cycle_lean_sensitivity()
		3:
			GameSettings.cycle_horizon_tilt()
		4:
			toggle_menu()
	_refresh_menu_text()


func _process(delta: float) -> void:
	if not sup_board:
		return

	# Keep HUD anchored neatly above the nose of the board
	var yaw_basis := Basis(Vector3.UP, sup_board.yaw)
	global_position = sup_board.global_position + yaw_basis * Vector3(0.0, 0.24, -1.02)
	global_basis = yaw_basis

	if _toast_timer > 0.0:
		_toast_timer -= delta
		if _toast_timer <= 0.0 and _toast_label:
			_toast_label.visible = false

	_update_status_text()


func _update_status_text() -> void:
	if not _status_label or not GameSettings:
		return

	var kmh := GameSettings.board_speed_mps * 3.6
	var lean_arrow := "  |  "
	if sup_board.lean_lateral > 0.20:
		lean_arrow = "  |>>"
	elif sup_board.lean_lateral < -0.20:
		lean_arrow = "<<|  "

	var line1 := "%s   %.1f km/h   Lean [%s]" % [GameSettings.ride_state, kmh, lean_arrow]
	var line2 := "Next Set: %.1fs   Ride: %.1fs (Best %.1fs)" % [
		GameSettings.next_wave_eta,
		GameSettings.current_ride_time,
		GameSettings.best_ride_time,
	]
	var line3 := "A/X: Lineup   B/Y: Calibrate   Menu: Settings"
	_status_label.text = "%s\n%s\n%s" % [line1, line2, line3]


func _refresh_menu_text() -> void:
	if not _menu_label or not GameSettings:
		return

	var break_str := "Right-Hander" if GameSettings.break_direction > 0.0 else "Left-Hander"
	var lean_str := "Off (Paddle Only)" if GameSettings.lean_sensitivity < 0.05 else "%.0f%%" % (GameSettings.lean_sensitivity * 100.0)
	var tilt_str := "Locked 0%% (Comfort)" if GameSettings.horizon_tilt_factor < 0.05 else "%.0f%%" % (GameSettings.horizon_tilt_factor * 100.0)

	var rows := [
		"Wave Size:  %s" % GameSettings.get_wave_preset_name(),
		"Point Break:  %s" % break_str,
		"Headset Lean:  %s" % lean_str,
		"Horizon Tilt:  %s" % tilt_str,
		"Close Menu",
	]

	var out := "=== BREAKWATER SUP SETTINGS ===\n"
	for i in range(rows.size()):
		var prefix := "> " if i == selected_index else "  "
		out += "%s%s\n" % [prefix, rows[i]]
	out += "\nStick: Select / Change  |  A/X: Confirm"
	_menu_label.text = out


func _build_board_readout() -> void:
	var back := MeshInstance3D.new()
	var quad := QuadMesh.new()
	quad.size = Vector2(0.72, 0.24)
	back.mesh = quad
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.05, 0.12, 0.17, 0.72)
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	back.material_override = mat
	back.rotation_degrees = Vector3(-52.0, 0.0, 0.0)
	add_child(back)

	_status_label = Label3D.new()
	_status_label.name = "BoardStatusLabel"
	_status_label.pixel_size = 0.0022
	_status_label.font_size = 24
	_status_label.outline_size = 4
	_status_label.modulate = Color(0.95, 0.99, 1.0)
	_status_label.position = Vector3(0.0, 0.01, 0.01)
	_status_label.rotation_degrees = Vector3(-52.0, 0.0, 0.0)
	add_child(_status_label)

	_toast_label = Label3D.new()
	_toast_label.name = "ToastLabel"
	_toast_label.pixel_size = 0.0032
	_toast_label.font_size = 34
	_toast_label.outline_size = 6
	_toast_label.modulate = Color(1.0, 0.90, 0.36)
	_toast_label.position = Vector3(0.0, 0.85, -0.35)
	_toast_label.visible = false
	add_child(_toast_label)


func _build_comfort_menu() -> void:
	_menu_root = Node3D.new()
	_menu_root.name = "ComfortMenu"
	_menu_root.position = Vector3(0.0, 1.05, -0.55)
	_menu_root.visible = false
	add_child(_menu_root)

	var panel := MeshInstance3D.new()
	var quad := QuadMesh.new()
	quad.size = Vector2(1.05, 0.58)
	panel.mesh = quad
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.04, 0.11, 0.16, 0.88)
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	panel.material_override = mat
	_menu_root.add_child(panel)

	_menu_label = Label3D.new()
	_menu_label.pixel_size = 0.0026
	_menu_label.font_size = 26
	_menu_label.outline_size = 4
	_menu_label.modulate = Color(0.95, 0.99, 1.0)
	_menu_label.position = Vector3(0.0, 0.0, 0.015)
	_menu_root.add_child(_menu_label)

	_refresh_menu_text()
