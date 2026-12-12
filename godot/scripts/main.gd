extends Node3D
## Root controller for Breakwater SUP VR (Part 1: Point-Break Wave & Riding Core).

@onready var wave_field: WaveField = $WaveField
@onready var coastal_env: CoastalEnvironment = $CoastalEnvironment
@onready var ocean_mesh: OceanMesh = $OceanMesh
@onready var sup_board: SupBoard = $SupBoard
@onready var xr_rig: XRSupRig = $XRSupRig
@onready var sup_paddle: SupPaddle = $SupPaddle
@onready var board_hud: BoardHud = $BoardHud
@onready var coastal_audio: CoastalAudio = $CoastalAudio


func _ready() -> void:
	coastal_env.setup(wave_field)
	sup_board.setup(wave_field, coastal_env)
	ocean_mesh.setup(wave_field, sup_board)
	board_hud.setup(sup_board)
	xr_rig.setup(sup_board, board_hud)
	sup_paddle.setup(wave_field, sup_board, xr_rig.left_controller, xr_rig.right_controller)
	coastal_audio.setup(wave_field, sup_board, sup_paddle)

	xr_rig.stance_calibrated.connect(func(): board_hud.show_toast("STANCE CALIBRATED", 1.8))
	board_hud.show_toast("RIGHT-HAND POINT BREAK — PADDLE TO CATCH!", 3.2)
