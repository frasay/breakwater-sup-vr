class_name CoastalAudio
extends Node
## Lightweight procedural ocean surf & paddle splash audio (zero external asset files).
## Generates filtered pink-noise coastal surf rush modulated by wave energy, board speed,
## and paddle water entry splashes.

var sup_board: SupBoard
var wave_field: WaveField

var _player: AudioStreamPlayer
var _playback: AudioStreamGeneratorPlayback
var _rng := RandomNumberGenerator.new()

# Pink noise / low-pass filter state
var _b0: float = 0.0
var _b1: float = 0.0
var _b2: float = 0.0
var _lp_state: float = 0.0
var _splash_env: float = 0.0
var _phase_lfo: float = 0.0


func _ready() -> void:
	_rng.seed = 9001
	var gen := AudioStreamGenerator.new()
	gen.mix_rate = 22050.0
	gen.buffer_length = 0.12

	_player = AudioStreamPlayer.new()
	_player.name = "OceanAudioPlayer"
	_player.stream = gen
	_player.volume_db = -8.0
	add_child(_player)
	_player.play()
	_playback = _player.get_stream_playback() as AudioStreamGeneratorPlayback


func setup(wf: WaveField, board: SupBoard, paddle: SupPaddle) -> void:
	wave_field = wf
	sup_board = board
	if paddle:
		paddle.blade_water_entered.connect(_on_paddle_splash)


func _on_paddle_splash(_pos: Vector3, intensity: float) -> void:
	_splash_env = maxf(_splash_env, clampf(intensity, 0.25, 1.0))


func _process(delta: float) -> void:
	if not _playback:
		return

	_phase_lfo += delta * 0.45
	var frames_avail := _playback.get_frames_available()
	if frames_avail <= 0:
		return

	var speed := sup_board.velocity.length() if sup_board else 0.0
	var ride_boost := 1.0 if (sup_board and sup_board.is_riding_wave) else 0.0
	var surf_gain := 0.16 + 0.05 * sin(_phase_lfo) + clampf(speed / 12.0, 0.0, 1.0) * 0.24 + ride_boost * 0.14
	var cutoff := clampf(0.08 + speed * 0.022 + _splash_env * 0.28, 0.06, 0.55)

	var frames := PackedVector2Array()
	frames.resize(frames_avail)

	for i in range(frames_avail):
		var white := _rng.randf_range(-1.0, 1.0)
		_b0 = 0.997 * _b0 + white * 0.029
		_b1 = 0.985 * _b1 + white * 0.032
		_b2 = 0.950 * _b2 + white * 0.048
		var pink := (_b0 + _b1 + _b2 + white * 0.12) * 0.55

		_lp_state += cutoff * (pink - _lp_state)
		var splash_sample := white * _splash_env * 0.22
		var sample := clampf(_lp_state * surf_gain + splash_sample, -0.85, 0.85)
		frames[i] = Vector2(sample, sample)
		_splash_env *= 0.9992

	_playback.push_buffer(frames)
