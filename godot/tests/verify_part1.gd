extends Node
## Headless automated verification of Part 1 wave geometry, board surf physics,
## paddle hydrodynamics, headset lean carving, and horizon-locked VR rig.

var _failed: bool = false


func _check(cond: bool, msg: String) -> void:
	if not cond:
		push_error("[FAIL] " + msg)
		print("[FAIL] " + msg)
		_failed = true


func _ready() -> void:
	var main_packed: PackedScene = load("res://scenes/main.tscn")
	_check(main_packed != null, "Failed to load res://scenes/main.tscn")
	if _failed:
		get_tree().quit(1)
		return

	var main_node := main_packed.instantiate()
	add_child(main_node)

	await get_tree().process_frame

	var wf: WaveField = main_node.get_node("WaveField")
	var board: SupBoard = main_node.get_node("SupBoard")
	var xr_rig: XRSupRig = main_node.get_node("XRSupRig")

	# 1. Verify right-hander peel geometry & breakwater shelter
	var pts_t0 := wf.get_active_peel_points(14.0)
	var pts_t1 := wf.get_active_peel_points(16.0)
	_check(pts_t0.size() > 0 and pts_t1.size() > 0, "Expected active peel points during wave set")
	if pts_t0.size() > 0 and pts_t1.size() > 0:
		var dx_peel := pts_t1[0].x - pts_t0[0].x
		var dz_peel := pts_t1[0].z - pts_t0[0].z
		_check(dx_peel < -5.0, "Right-hander peel point must move toward -X (got dx=%.2f)" % dx_peel)
		_check(dz_peel > 5.0, "Wave crest must advance shoreward toward +Z (got dz=%.2f)" % dz_peel)
		var exp_open := wf.breakwater_exposure(-10.0, 20.0)
		var exp_lee := wf.breakwater_exposure(35.0, 20.0)
		_check(exp_open > 0.95 and exp_lee < 0.25, "Breakwater lee should shelter +X channel (open=%.2f, lee=%.2f)" % [exp_open, exp_lee])
		print("[PASS] Right-hander peel geometry: dx=%.2fm, dz=%.2fm, lee_exposure=%.2f" % [dx_peel, dz_peel, exp_lee])

	# 2. Verify paddle propulsion + wave drop-in acceleration + carving across right-hander wall
	# Position wave 0 ~8m behind the takeoff spot (z_crest = -16.5 at t=11.4, lineup at z=-9.5)
	wf.sim_time = 11.4
	board.reset_to_lineup()
	var start_pos := board.global_position
	var max_speed := 0.0
	var caught := false
	for step in range(280):
		if step < 120:
			var fwd := board.get_forward_xz()
			board.apply_paddle_hydro_force(fwd * 260.0, 0.0, 0.85)
		else:
			# Carve right down the right-hander open wall once on the face
			board.lean_lateral = 0.45
		await get_tree().physics_frame
		max_speed = maxf(max_speed, board.velocity.length())
		if board.is_riding_wave:
			caught = true

	var travel := board.global_position.distance_to(start_pos)
	_check(max_speed > 5.5, "Board should accelerate on wave drop-in (max_speed=%.2f m/s)" % max_speed)
	_check(travel > 12.0, "Board should travel down the wave face (travel=%.2f m)" % travel)
	_check(caught, "Board should enter RIDING state on the wave face")
	print("[PASS] Wave catch & ride physics: max_speed=%.2f m/s, travel=%.2f m, riding=%s, end=%s" % [max_speed, travel, str(caught), str(board.global_position)])

	# 3. Verify right lean turns nose right (negative yaw_rate) & horizon stays locked at 0 pitch/roll
	board.reset_to_lineup()
	board.velocity = board.get_forward_xz() * 6.0
	var yaw_before := board.yaw
	for _i in range(25):
		board.lean_lateral = 0.85
		await get_tree().physics_frame
	var dyaw := wrapf(board.yaw - yaw_before, -PI, PI)
	_check(dyaw < -0.10, "Leaning right must carve right (dyaw=%.3f rad)" % dyaw)
	_check(absf(xr_rig.xr_origin.rotation.x) < 0.001 and absf(xr_rig.xr_origin.rotation.z) < 0.001,
		"Horizon-locked VR rig must remain level by default")
	print("[PASS] Headset lean right carve (dyaw=%.3f rad) + Horizon-locked VR rig verified" % dyaw)

	# 4. Verify right-side paddle rudder torque turns right when moving forward
	board.reset_to_lineup()
	board.lean_lateral = 0.0
	board.velocity = board.get_forward_xz() * 6.5
	var yaw_r0 := board.yaw
	for _i in range(20):
		board.apply_paddle_hydro_force(-board.get_forward_xz() * 140.0, -95.0, 0.75)
		await get_tree().physics_frame
	var dyaw_r := wrapf(board.yaw - yaw_r0, -PI, PI)
	_check(dyaw_r < -0.08, "Right-side rudder drag must turn board right (dyaw=%.3f rad)" % dyaw_r)
	print("[PASS] Paddle rudder steering verified (dyaw=%.3f rad)" % dyaw_r)

	if _failed:
		print("=== VERIFICATION FAILED ===")
		get_tree().quit(1)
	else:
		print("=== ALL PART 1 HEADLESS VERIFICATION TESTS PASSED ===")
		get_tree().quit(0)
