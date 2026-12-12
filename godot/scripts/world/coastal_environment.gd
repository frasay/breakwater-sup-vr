class_name CoastalEnvironment
extends Node3D
## Crisp stylized coastal world for Breakwater SUP VR:
## - Sunlit coastal sky & directional sun
## - Rocky breakwater running out to the point-break takeoff tip (+X for right-hander)
## - Red/white channel marker beacon at the breakwater tip
## - Distant stylized headland cliffs & bay shoreline for clear VR horizon anchoring
## - Lineup floating reference buoy

var _world_root: Node3D
var _lineup_buoy: Node3D
var _wave_field: WaveField

## Collision circles (Vector3(x, z, radius)) along the breakwater rocks for gentle board deflection.
var rock_colliders: Array[Vector3] = []


func _ready() -> void:
	_build_sky_and_sun()
	_world_root = Node3D.new()
	_world_root.name = "CoastalGeometry"
	add_child(_world_root)
	_rebuild_geometry()

	if GameSettings:
		GameSettings.settings_changed.connect(_on_settings_changed)


func setup(wf: WaveField) -> void:
	_wave_field = wf


func _on_settings_changed() -> void:
	_rebuild_geometry()


func _build_sky_and_sun() -> void:
	var env := Environment.new()
	env.background_mode = Environment.BG_SKY

	var sky_mat := ProceduralSkyMaterial.new()
	sky_mat.sky_top_color = Color(0.16, 0.52, 0.84)
	sky_mat.sky_horizon_color = Color(0.68, 0.86, 0.96)
	sky_mat.ground_bottom_color = Color(0.05, 0.24, 0.35)
	sky_mat.ground_horizon_color = Color(0.45, 0.72, 0.84)
	sky_mat.sun_angle_max = 18.0
	sky_mat.sun_curve = 0.12

	var sky := Sky.new()
	sky.sky_material = sky_mat
	env.sky = sky

	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = 0.55
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	env.fog_enabled = true
	env.fog_light_color = Color(0.68, 0.85, 0.94)
	env.fog_density = 0.0022
	env.fog_sky_affect = 0.45

	var we := WorldEnvironment.new()
	we.name = "CoastalWorldEnvironment"
	we.environment = env
	add_child(we)

	var sun := DirectionalLight3D.new()
	sun.name = "SunLight"
	sun.light_color = Color(1.0, 0.96, 0.88)
	sun.light_energy = 1.65
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 85.0
	sun.rotation_degrees = Vector3(-42.0, -34.0, 0.0)
	add_child(sun)


func _rebuild_geometry() -> void:
	for c in _world_root.get_children():
		c.queue_free()
	rock_colliders.clear()

	var bdir := GameSettings.break_direction if GameSettings else 1.0

	var rock_dark := _make_stylized_mat(Color(0.24, 0.26, 0.28), 0.90)
	var rock_warm := _make_stylized_mat(Color(0.36, 0.34, 0.31), 0.86)
	var rock_wet := _make_stylized_mat(Color(0.14, 0.17, 0.19), 0.45)
	var cliff_mat := _make_stylized_mat(Color(0.38, 0.35, 0.30), 0.92)
	var grass_mat := _make_stylized_mat(Color(0.24, 0.48, 0.26), 0.88)
	var sand_mat := _make_stylized_mat(Color(0.84, 0.77, 0.61), 0.85)
	var beacon_red := _make_stylized_mat(Color(0.86, 0.18, 0.16), 0.42)
	var beacon_white := _make_stylized_mat(Color(0.95, 0.96, 0.98), 0.45)

	# --- Rocky Breakwater Spine (extends from shore z=+105 out to point tip z=-14) ---
	var rng := RandomNumberGenerator.new()
	rng.seed = 4207

	var rock_mesh := SphereMesh.new()
	rock_mesh.radial_segments = 7
	rock_mesh.rings = 4
	rock_mesh.radius = 1.0
	rock_mesh.height = 1.7

	var num_spine := 24
	for i in range(num_spine):
		var t := float(i) / float(num_spine - 1)
		var wz := lerpf(-14.0, 108.0, t)
		var wx_center := (26.5 + sin(t * 2.5) * 1.4 + t * 4.0) * bdir

		# Core wet base boulder
		var base_rock := MeshInstance3D.new()
		base_rock.mesh = rock_mesh
		base_rock.material_override = rock_wet
		var base_r := lerpf(4.4, 6.2, t)
		base_rock.scale = Vector3(base_r * 1.15, lerpf(2.3, 3.6, t), base_r * 1.25)
		base_rock.position = Vector3(wx_center, -0.4, wz)
		base_rock.rotation = Vector3(rng.randf_range(-0.15, 0.15), rng.randf_range(0.0, TAU), rng.randf_range(-0.15, 0.15))
		_world_root.add_child(base_rock)

		rock_colliders.append(Vector3(wx_center, wz, base_r * 1.15))

		# Upper stacked basalt armor rocks for crisp coastal silhouette
		for j in range(2):
			var boulder := MeshInstance3D.new()
			boulder.mesh = rock_mesh
			boulder.material_override = rock_dark if (i + j) % 2 == 0 else rock_warm
			var sx := rng.randf_range(2.2, 4.1)
			var sy := rng.randf_range(1.6, 3.2)
			var sz := rng.randf_range(2.4, 4.4)
			boulder.scale = Vector3(sx, sy, sz)
			var ox := rng.randf_range(-2.6, 2.6) * bdir
			var oz := rng.randf_range(-2.4, 2.4)
			boulder.position = Vector3(wx_center + ox, sy * 0.45 + rng.randf_range(0.2, 1.1), wz + oz)
			boulder.rotation = Vector3(rng.randf_range(-0.3, 0.3), rng.randf_range(0.0, TAU), rng.randf_range(-0.3, 0.3))
			_world_root.add_child(boulder)

	# --- Channel Marker Beacon at the Breakwater Tip ---
	var beacon_root := Node3D.new()
	beacon_root.name = "BreakwaterTipBeacon"
	beacon_root.position = Vector3(26.5 * bdir, 3.0, -13.5)
	_world_root.add_child(beacon_root)

	var base_cyl := MeshInstance3D.new()
	var c1 := CylinderMesh.new()
	c1.top_radius = 0.85
	c1.bottom_radius = 1.05
	c1.height = 3.2
	c1.radial_segments = 10
	base_cyl.mesh = c1
	base_cyl.material_override = beacon_white
	base_cyl.position = Vector3(0.0, 1.6, 0.0)
	beacon_root.add_child(base_cyl)

	var top_cyl := MeshInstance3D.new()
	var c2 := CylinderMesh.new()
	c2.top_radius = 0.72
	c2.bottom_radius = 0.85
	c2.height = 1.5
	c2.radial_segments = 10
	top_cyl.mesh = c2
	top_cyl.material_override = beacon_red
	top_cyl.position = Vector3(0.0, 3.9, 0.0)
	beacon_root.add_child(top_cyl)

	var lamp := MeshInstance3D.new()
	var lm := SphereMesh.new()
	lm.radius = 0.38
	lm.height = 0.76
	lm.radial_segments = 8
	lm.rings = 4
	lamp.mesh = lm
	var lamp_mat := StandardMaterial3D.new()
	lamp_mat.albedo_color = Color(1.0, 0.92, 0.45)
	lamp_mat.emission_enabled = true
	lamp_mat.emission = Color(1.0, 0.85, 0.25)
	lamp_mat.emission_energy_multiplier = 2.0
	lamp.material_override = lamp_mat
	lamp.position = Vector3(0.0, 5.0, 0.0)
	beacon_root.add_child(lamp)

	# --- Distant Stylized Coastal Headland & Sandy Bay Shoreline ---
	var headland_positions := [
		Vector3(62.0 * bdir, 8.0, 128.0),
		Vector3(24.0 * bdir, 6.0, 142.0),
		Vector3(-25.0 * bdir, 5.5, 148.0),
		Vector3(-82.0 * bdir, 9.5, 140.0),
		Vector3(-138.0 * bdir, 14.0, 118.0),
	]
	var headland_scales := [
		Vector3(38.0, 18.0, 26.0),
		Vector3(34.0, 12.0, 22.0),
		Vector3(44.0, 10.5, 24.0),
		Vector3(46.0, 16.0, 28.0),
		Vector3(42.0, 22.0, 34.0),
	]
	for k in range(headland_positions.size()):
		var cliff := MeshInstance3D.new()
		cliff.mesh = rock_mesh
		cliff.material_override = cliff_mat
		cliff.position = headland_positions[k]
		cliff.scale = headland_scales[k]
		cliff.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_world_root.add_child(cliff)

		var cap := MeshInstance3D.new()
		cap.mesh = rock_mesh
		cap.material_override = grass_mat
		cap.position = headland_positions[k] + Vector3(0.0, headland_scales[k].y * 0.45, 2.0)
		cap.scale = headland_scales[k] * Vector3(0.92, 0.55, 0.88)
		cap.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_world_root.add_child(cap)

	var beach := MeshInstance3D.new()
	var beach_box := BoxMesh.new()
	beach_box.size = Vector3(260.0, 2.2, 26.0)
	beach.mesh = beach_box
	beach.material_override = sand_mat
	beach.position = Vector3(-25.0 * bdir, -0.3, 122.0)
	beach.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_world_root.add_child(beach)

	# --- Floating Lineup Reference Buoy (marks the sweet-spot takeoff zone) ---
	_lineup_buoy = Node3D.new()
	_lineup_buoy.name = "LineupBuoy"
	var buoy_x := 16.5 * bdir
	var buoy_z := -15.0
	_lineup_buoy.position = Vector3(buoy_x, 0.0, buoy_z)
	_world_root.add_child(_lineup_buoy)

	var b_body := MeshInstance3D.new()
	var b_cyl := CylinderMesh.new()
	b_cyl.top_radius = 0.28
	b_cyl.bottom_radius = 0.42
	b_cyl.height = 1.15
	b_cyl.radial_segments = 10
	b_body.mesh = b_cyl
	b_body.material_override = _make_stylized_mat(Color(0.98, 0.62, 0.12), 0.35)
	b_body.position = Vector3(0.0, 0.35, 0.0)
	_lineup_buoy.add_child(b_body)


func _process(_delta: float) -> void:
	if _lineup_buoy and _wave_field:
		var sample := _wave_field.sample_full(_lineup_buoy.global_position.x, _lineup_buoy.global_position.z)
		_lineup_buoy.global_position.y = sample["height"]
		var up: Vector3 = sample["normal"]
		var forward := Vector3.FORWARD.slide(up).normalized()
		if forward.length_squared() > 0.01:
			var right := up.cross(forward).normalized()
			_lineup_buoy.basis = Basis(right, up, -forward)


static func _make_stylized_mat(col: Color, rough: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = col
	m.roughness = rough
	m.metallic = 0.0
	return m
