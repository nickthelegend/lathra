"""A stack of school chairs on the stage of the demos: blender -b --factory-startup -P chairs.py -- <out.png> <samples> <percent>"""
import bpy, math, sys, random
from mathutils import Vector
out, samples, pct = (sys.argv[sys.argv.index("--") + 1:] + ["64", "50"])[:3]
random.seed(7)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def mat(name, **k):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    for key, v in k.items(): b.inputs[key].default_value = v
    return m
PINK = (1.0, 0.018, 0.27, 1)
chrome = mat("chrome", **{"Base Color": (0.72, 0.66, 0.74, 1), "Metallic": 1.0, "Roughness": 0.12})
black = mat("black glass", **{"Base Color": (0.008, 0.005, 0.01, 1), "Roughness": 0.09, "Specular IOR Level": 0.6})
floor_m = mat("floor", **{"Base Color": (0.006, 0.003, 0.009, 1), "Roughness": 0.16, "Specular IOR Level": 0.5})
shell_m = mat("shell", **{"Base Color": (0.80, 0.006, 0.19, 1), "Roughness": 0.27, "Coat Weight": 0.35, "Coat Roughness": 0.08, "Specular IOR Level": 0.35, "Emission Color": PINK, "Emission Strength": 0.10})
cloth = mat("cloth", **{"Base Color": (0.022, 0.008, 0.026, 1), "Roughness": 0.7, "Sheen Weight": 0.25, "Sheen Roughness": 0.4, "Sheen Tint": (0.8, 0.3, 0.6, 1)})
glow = bpy.data.materials.new("glow"); glow.use_nodes = True
n = glow.node_tree; n.nodes.clear(); e = n.nodes.new("ShaderNodeEmission"); o = n.nodes.new("ShaderNodeOutputMaterial")
e.inputs[0].default_value = PINK; e.inputs[1].default_value = 9; n.links.new(e.outputs[0], o.inputs[0])

def mesh(name, verts, faces, m, smooth=True):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.update()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob); me.materials.append(m)
    if smooth: me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    return ob

def spline(pts, t):
    """Catmull-Rom through pts, t in 0..1"""
    x = t * (len(pts) - 1); i = min(int(x), len(pts) - 2); f = x - i
    p = [Vector(pts[max(0, min(len(pts) - 1, i + k))]) for k in (-1, 0, 1, 2)]
    return 0.5 * ((2 * p[1]) + (p[2] - p[0]) * f + (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3]) * f * f + (3 * p[1] - p[0] - 3 * p[2] + p[3]) * f ** 3)

# one shell: seat and back in one piece. (y, z) from the front lip to the top of the back
PROFILE = [(-0.235, 0.425), (-0.20, 0.448), (-0.08, 0.444), (0.06, 0.436), (0.16, 0.446), (0.212, 0.492), (0.235, 0.57), (0.256, 0.68), (0.285, 0.80), (0.305, 0.845)]
def half(t):
    w = 0.215 if t < 0.42 else 0.215 - 0.028 * math.sin(math.pi * min(1, (t - 0.42) / 0.3)) if t < 0.72 else 0.215 - 0.012 * (t - 0.72) / 0.28
    end = min(t / 0.10, (1 - t) / 0.13, 1)        # round corners at both ends
    return w * (0.80 + 0.20 * math.sqrt(max(0, 1 - (1 - end) ** 2)))
U, V = 28, 90
verts, faces = [], []
for j in range(V + 1):
    t = j / V; p = spline([Vector((0, y, z)) for y, z in PROFILE], t); q = spline([Vector((0, y, z)) for y, z in PROFILE], min(1, t + 0.01)) if t < 0.99 else None
    d = (q - p).normalized() if q else d
    nrm = Vector((0, -d.z, d.y))
    for i in range(U + 1):
        u = 2 * i / U - 1
        lift = 0.022 * u * u * (1 if t < 0.5 else 1.5)
        verts.append(p + Vector((half(t) * u, 0, 0)) + nrm * lift)
for j in range(V):
    for i in range(U):
        a = j * (U + 1) + i
        # the handle: a slot near the top of the back
        t, u = (j + 0.5) / V, 2 * (i + 0.5) / U - 1
        if 0.885 < t < 0.925 and abs(u) < 0.36: continue
        faces.append((a, a + 1, a + U + 2, a + U + 1))
proto = mesh("shell", verts, faces, shell_m)
s = proto.modifiers.new("s", "SOLIDIFY"); s.thickness = 0.011; s.offset = 0
b = proto.modifiers.new("b", "BEVEL"); b.width = 0.003; b.segments = 2; b.limit_method = "ANGLE"
sub = proto.modifiers.new("sub", "SUBSURF"); sub.levels = 1; sub.render_levels = 2

def tube(name, pts, r=0.0115):
    c = bpy.data.curves.new(name, "CURVE"); c.dimensions = "3D"; c.bevel_depth = r; c.bevel_resolution = 8; c.use_fill_caps = True
    sp = c.splines.new("POLY"); N = 60; sp.points.add(N)
    for i in range(N + 1): sp.points[i].co = (*spline(pts, i / N), 1)
    ob = bpy.data.objects.new(name, c); sc.collection.objects.link(ob); c.materials.append(chrome); return ob
def leg(side):
    # an upside-down U of steel: front leg, along under the seat, back leg
    x = 0.198 * side; X = 0.235 * side
    return tube("leg", [Vector(v) for v in [(X, -0.255, 0.0), (x + 0.018 * side, -0.232, 0.21), (x, -0.205, 0.395), (x, -0.17, 0.425), (x, 0.0, 0.423), (x, 0.13, 0.423), (x, 0.172, 0.40), (x + 0.012 * side, 0.215, 0.21), (X, 0.27, 0.0)]])
parts = [proto, leg(1), leg(-1), tube("bar", [Vector((-0.198, -0.12, 0.421)), Vector((0, -0.12, 0.419)), Vector((0.198, -0.12, 0.421))], 0.009), tube("bar2", [Vector((-0.198, 0.1, 0.421)), Vector((0, 0.1, 0.419)), Vector((0.198, 0.1, 0.421))], 0.009)]
for sx in (1, -1):
    for y in (-0.255, 0.27):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.0165, depth=0.03, location=(0.235 * sx, y, 0.012)); f = bpy.context.object; f.data.materials.append(black); parts.append(f)

root = bpy.data.objects.new("stack", None); sc.collection.objects.link(root)
TOP = 0.30; COUNT = 7
for k in range(COUNT):
    e0 = bpy.data.objects.new(f"chair{k}", None); sc.collection.objects.link(e0); e0.parent = root
    e0.location = (0, -0.022 * k, 0.082 * k); e0.rotation_euler = (0, 0, math.radians(random.uniform(-0.7, 0.7)))
    for q in parts:
        c = q.copy(); sc.collection.objects.link(c); c.parent = e0
for q in parts: q.hide_render = True
root.scale = (1.72,) * 3; root.location = (0.0, 0.05, TOP); root.rotation_euler = (0, 0, math.radians(-38))

def disc(r, h, z, m, bevel=0.03):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=h, location=(0, 0, z + h / 2), vertices=160); ob = bpy.context.object
    ob.data.materials.append(m); w = ob.modifiers.new("b", "BEVEL"); w.width = bevel; w.segments = 5; w.limit_method = "ANGLE"; ob.data.polygons.foreach_set("use_smooth", [True] * len(ob.data.polygons)); return ob
def ring(r, z, t=0.008):
    bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=t, location=(0, 0, z), major_segments=200, minor_segments=10); bpy.context.object.data.materials.append(glow)
disc(1.32, 0.17, 0, black); ring(1.325, 0.03); disc(0.98, 0.13, 0.17, black); ring(0.985, 0.185, 0.007)

# the floor and the curtain behind it
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0)); bpy.context.object.data.materials.append(floor_m)
W, H = 900, 24; verts, faces = [], []
phase = [random.uniform(0, 6.28) for _ in range(5)]
def fold(x):
    a = x * 11.5 + 1.1 * math.sin(x * 1.3 + phase[0]) + 0.7 * math.sin(x * 2.9 + phase[1])
    return 0.115 * math.copysign(abs(math.sin(a)) ** 0.8, math.sin(a)) + 0.03 * math.sin(2 * a + phase[2]) + 0.05 * math.sin(x * 0.9 + phase[3])
for j in range(H + 1):
    for i in range(W + 1):
        x = -8 + 16 * i / W; z = 7 * j / H
        verts.append((x, 2.5 + fold(x) * (1 - 0.25 * j / H), 0.012 + z))
for j in range(H):
    for i in range(W): a = j * (W + 1) + i; faces.append((a, a + 1, a + W + 2, a + W + 1))
mesh("curtain", verts, faces, cloth)

subject = bpy.data.collections.new("subject"); sc.collection.children.link(subject)
for ob in [o for o in sc.collection.objects if o.type in ("MESH", "CURVE") and o.name.split(".")[0] not in ("curtain", "Plane")]: subject.objects.link(ob)
def area(loc, to, size, energy, color, sy=None, only=True):
    l = bpy.data.lights.new("a", "AREA"); l.energy = energy; l.color = color[:3]; l.size = size
    if sy: l.shape = "RECTANGLE"; l.size_y = sy
    ob = bpy.data.objects.new("a", l); sc.collection.objects.link(ob); ob.location = loc
    ob.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat("-Z", "Y").to_euler(); ob.visible_camera = False
    if only: ob.light_linking.receiver_collection = subject
    return ob
area((0, 1.95, 0.05), (0, 2.75, 2.2), 3.6, 40, (1, 0.02, 0.36), 0.10, False)      # the pink along the hem
area((-3.0, -1.6, 4.2), (0, 0, 1.4), 1.1, 75, (0.80, 0.66, 1.0))           # soft key from the left
area((3.4, -0.6, 2.8), (0, 0, 1.3), 0.35, 110, (1, 0.6, 0.85), 3.0)          # a strip on the right for the chrome
area((-2.4, 1.2, 2.4), (0, 0, 1.4), 0.3, 60, (1, 0.05, 0.42), 2.6)          # pink rim from behind
area((2.2, 1.5, 3.2), (0, 0, 1.4), 0.3, 90, (0.8, 0.66, 1.0), 2.2)
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (0.012, 0.006, 0.018, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 0.35

cam = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", cam); sc.collection.objects.link(co); sc.camera = co
co.location = (0, -8.2, 1.75); co.rotation_euler = (Vector((0, 0, 1.22)) - co.location).to_track_quat("-Z", "Y").to_euler(); cam.lens = 52
cam.dof.use_dof = True; cam.dof.focus_distance = 8.1; cam.dof.aperture_fstop = 2.2

r = sc.render; r.engine = "CYCLES"; r.resolution_x, r.resolution_y, r.resolution_percentage = 1536, 1024, int(pct); r.filepath = out; r.image_settings.file_format = "PNG"
c = sc.cycles; c.samples = int(samples); c.use_denoising = True; c.max_bounces = 10
try:
    pr = bpy.context.preferences.addons["cycles"].preferences; pr.compute_device_type = "METAL"; pr.get_devices()
    for d in pr.devices: d.use = d.type == "METAL"
    c.device = "GPU"
except Exception as x: print("cpu:", x)
sc.view_settings.view_transform = "Standard"; sc.view_settings.exposure = 0.1
bpy.ops.render.render(write_still=True)
