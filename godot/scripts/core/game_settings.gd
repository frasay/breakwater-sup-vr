extends Node
## Global settings and live surf session telemetry for Breakwater SUP VR.

signal settings_changed
signal lineup_reset_requested
signal stance_calibration_requested
signal menu_toggle_requested

enum WavePreset {
	MELLOW = 0,
	CLEAN_POINT = 1,
	OVERHEAD = 2,
}

# --- User / Comfort Settings ---
var wave_preset: int = WavePreset.CLEAN_POINT
## +1.0 = Right-hander (peels to surfer's right, -X when facing shore +Z).
## -1.0 = Left-hander (mirrored).
var break_direction: float = 1.0
## Multiplier for headset lean steering/carving (0.0 = paddle-only, 1.0 = balanced, 1.6 = responsive).
var lean_sensitivity: float = 1.0
## 0.0 = fully horizon-locked (highest VR comfort), up to 0.35 = subtle wave tilt.
var horizon_tilt_factor: float = 0.0
var haptics_enabled: bool = true
var show_hud: bool = true

# --- Live Session Telemetry ---
var ride_state: String = "LINEUP"
var board_speed_mps: float = 0.0
var current_ride_time: float = 0.0
var best_ride_time: float = 0.0
var current_ride_distance: float = 0.0
var best_ride_distance: float = 0.0
var top_speed_mps: float = 0.0
var waves_caught: int = 0
var balance_stability: float = 1.0
var next_wave_eta: float = 0.0
var is_vr_active: bool = false


func get_wave_height_scale() -> float:
	match wave_preset:
		WavePreset.MELLOW:
			return 0.72
		WavePreset.OVERHEAD:
			return 1.32
		_:
			return 1.0


func get_wave_preset_name() -> String:
	match wave_preset:
		WavePreset.MELLOW:
			return "Mellow (1.6m)"
		WavePreset.OVERHEAD:
			return "Overhead (2.9m)"
		_:
			return "Clean Point (2.2m)"


func cycle_wave_preset() -> void:
	wave_preset = (wave_preset + 1) % 3
	settings_changed.emit()


func toggle_break_direction() -> void:
	break_direction = -break_direction
	settings_changed.emit()


func cycle_lean_sensitivity() -> void:
	if lean_sensitivity < 0.1:
		lean_sensitivity = 0.65
	elif lean_sensitivity < 0.9:
		lean_sensitivity = 1.0
	elif lean_sensitivity < 1.35:
		lean_sensitivity = 1.45
	else:
		lean_sensitivity = 0.0
	settings_changed.emit()


func cycle_horizon_tilt() -> void:
	if horizon_tilt_factor < 0.05:
		horizon_tilt_factor = 0.15
	elif horizon_tilt_factor < 0.25:
		horizon_tilt_factor = 0.30
	else:
		horizon_tilt_factor = 0.0
	settings_changed.emit()


func request_lineup_reset() -> void:
	lineup_reset_requested.emit()


func request_stance_calibration() -> void:
	stance_calibration_requested.emit()


func request_menu_toggle() -> void:
	menu_toggle_requested.emit()


func record_ride_finished() -> void:
	if current_ride_time > best_ride_time:
		best_ride_time = current_ride_time
	if current_ride_distance > best_ride_distance:
		best_ride_distance = current_ride_distance
	current_ride_time = 0.0
	current_ride_distance = 0.0
