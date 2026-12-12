class_name OceanMesh
extends Node3D
## Player-centered variable-density stylized ocean mesh + peeling lip spray emitters.
## High mesh resolution near the rider (~0.75m cells) smoothly expanding to the horizon (~240m)
## to stay well within Meta Quest 2 72Hz GPU budgets (~20k triangles total).

@export var grid_segments: int = 104
@export var half_extent: float = 240.0
@export var snap_step: float = 2.0

var wave_field: WaveField
var follow_target: Node3D
var mesh_instance: MeshInstance3D
var shader_material: ShaderMaterial

var _lip_particles: Array[GPUParticles3D] = []


func _ready() -> void:
	_build_ocean_mesh()
	_build_peel_lip_emitters()


func setup(wf: WaveField, target: Node3D) -> void:
	wave_field = wf
	follow_target = target
	if wave_field and shader_material:
		wave_field.bind_ocean_material(shader_material)


func _build_ocean_mesh() -> void:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)

	var n := grid_segments
	var verts := PackedVector3Array()
	verts.resize((n + 1) * (n + 1))

	# Non-linear distribution: dense around (0, 0) for crisp wave faces, stretched toward horizon
	for iz in range(n + 1):
		var tz := (float(iz) / float(n)) * 2.0 - 1.0
		var z := signf(tz) * pow(absf(tz), 1.85) * half_extent
		for ix in range(n + 1):
			var tx := (float(ix) / float(n)) * 2.0 - 1.0
			var x := signf(tx) * pow(absf(tx), 1.85) * half_extent
			verts[iz * (n + 1) + ix] = Vector3(x, 0.0, z)

	for iz in range(n):
		for ix in range(n):
			var i00 := iz * (n + 1) + ix
			var i10 := i00 + 1
			var i01 := i00 + (n + 1)
			var i11 := i01 + 1

			# Counter-clockwise top-facing triangles
			st.set_normal(Vector3.UP)
			st.add_vertex(verts[i00])
			st.set_normal(Vector3.UP)
			st.add_vertex(verts[i10])
			st.set_normal(Vector3.UP)
			st.add_vertex(verts[i11])

			st.set_normal(Vector3.UP)
			st.add_vertex(verts[i00])
			st.set_normal(Vector3.UP)
			st.add_vertex(verts[i11])
			st.set_normal(Vector3.UP)
			st.add_vertex(verts[i01])

	var arr_mesh := st.commit()
	# Expand AABB vertically so vertex shader wave displacement never frustum-culls
	arr_mesh.custom_aabb = AABB(Vector3(-half_extent, -12.0, -half_extent), Vector3(half_extent * 2.0, 24.0, half_extent * 2.0))

	shader_material = ShaderMaterial.new()
	shader_material.shader = load("res://shaders/ocean.gdshader")

	mesh_instance = MeshInstance3D.new()
	mesh_instance.name = "OceanSurface"
	mesh_instance.mesh = arr_mesh
	mesh_instance.material_override = shader_material
	mesh_instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mesh_instance)


func _build_peel_lip_emitters() -> void:
	# Lightweight stylized spray plumes tracking active peeling lips
	var quad := QuadMesh.new()
	quad.size = Vector2(0.45, 0.45)

	var draw_mat := StandardMaterial3D.new()
	draw_mat.albedo_color = Color(0.95, 0.99, 1.0, 0.85)
	draw_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	draw_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	draw_mat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	quad.material = draw_mat

	for i in range(WaveField.NUM_SET_WAVES):
		var p := GPUParticles3D.new()
		p.name = "LipSpray_%d" % i
		p.amount = 28
		p.lifetime = 0.85
		p.preprocess = 0.0
		p.emitting = false
		p.draw_pass_1 = quad

		var pm := ParticleProcessMaterial.new()
		pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
		pm.emission_box_extents = Vector3(1.6, 0.3, 0.8)
		pm.direction = Vector3(0.0, 0.75, 0.65)
		pm.spread = 35.0
		pm.initial_velocity_min = 2.4
		pm.initial_velocity_max = 5.2
		pm.gravity = Vector3(0.0, -7.8, 0.0)
		pm.scale_min = 0.55
		pm.scale_max = 1.45
		p.process_material = pm

		add_child(p)
		_lip_particles.append(p)


func _process(_delta: float) -> void:
	if follow_target and mesh_instance:
		var gx := snappedf(follow_target.global_position.x, snap_step)
		var gz := snappedf(follow_target.global_position.z, snap_step)
		mesh_instance.global_position = Vector3(gx, 0.0, gz)

	if wave_field:
		var peel_pts := wave_field.get_active_peel_points()
		for i in range(_lip_particles.size()):
			var emitter := _lip_particles[i]
			if i < peel_pts.size():
				emitter.global_position = peel_pts[i] + Vector3(0.0, 0.15, 0.5)
				emitter.emitting = true
			else:
				emitter.emitting = false
