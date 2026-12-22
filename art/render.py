"""Orrery's glossy icons, modelled in code and rendered with Blender's Python module.

See art/README.md. Every model is original: curves, extruded profiles, bevelled
solids and spheres, lit by soft area lights, on a transparent background.
"""

import sys
from math import cos, pi, sin
from math import radians as rad
from pathlib import Path

import bpy
from mathutils import Vector
from PIL import Image, ImageEnhance

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "web/src/assets/3d"
PREVIEW = "--proof" in sys.argv
OUT = Path(__file__).resolve().parent / ".proofs" if PREVIEW else TARGET
OUT.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
S.render.engine = "CYCLES"
S.cycles.samples = 10 if PREVIEW else 64
S.cycles.use_denoising = True
S.cycles.max_bounces = 6
S.cycles.transparent_max_bounces = 5
S.cycles.diffuse_bounces = 2
S.cycles.glossy_bounces = 4
S.cycles.seed = 27
S.render.threads_mode = "FIXED"
S.render.threads = 2
S.render.film_transparent = True
S.render.image_settings.file_format = "PNG"
S.render.image_settings.color_mode = "RGBA"
S.render.resolution_percentage = 100
S.view_settings.view_transform = "AgX"
S.view_settings.look = "AgX - Medium High Contrast"
S.view_settings.exposure = 0.2
world = bpy.data.worlds.new("Sky")
S.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs[0].default_value = (0.5, 0.64, 1, 1)
bg.inputs[1].default_value = 0.46


def color(h):
    v = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((n + 0.055) / 1.055) ** 2.4 if n > 0.04045 else n / 12.92 for n in v)


def material(name, h, metal=0.2, rough=0.22, coat=0.55, glow=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    node = m.node_tree.nodes["Principled BSDF"]
    for k, v in [
        ("Base Color", (*color(h), 1)),
        ("Metallic", metal),
        ("Roughness", rough),
        ("Coat Weight", coat),
        ("Coat Roughness", 0.1),
        ("IOR", 1.49),
    ]:
        node.inputs[k].default_value = v
    if glow:
        node.inputs["Emission Color"].default_value = (*color(h), 1)
        node.inputs["Emission Strength"].default_value = glow
    return m


# Lumen's blues first, then the accents the site already uses for states.
cobalt = material("Cobalt enamel", "1A5BFF", 0.3, 0.2, 0.75)
azure = material("Azure", "3D8BFF", 0.32, 0.2, 0.7)
sky = material("Sky", "5CC3FF", 0.25, 0.2, 0.75)
navy = material("Navy anodized", "0A1A66", 0.5, 0.26, 0.55)
deep = material("Deep interior", "07104A", 0.25, 0.38, 0.2)
indigo = material("Indigo", "5B5FF0", 0.32, 0.22, 0.75)
periwinkle = material("Periwinkle", "9AA8FF", 0.2, 0.24, 0.6)
ice = material("Ice", "D6E6FF", 0.12, 0.3, 0.35)
milk = material("Frosted white", "F7F9FF", 0.12, 0.27, 0.55)
paper = material("Paper", "FDFCF6", 0.02, 0.4, 0.1)
silver = material("Silver", "DCE8FF", 0.88, 0.18, 0.45)
steel = material("Steel", "9FB2D8", 0.85, 0.22, 0.4)
gold = material("Gold", "FFB61A", 0.65, 0.18, 0.7)
amber = material("Amber", "FF8A1A", 0.3, 0.22, 0.6)
mint = material("Mint enamel", "12D27A", 0.28, 0.2, 0.62)
pine = material("Pine", "008A55", 0.25, 0.24, 0.55)
red = material("Signal red", "FF3B30", 0.3, 0.19, 0.68)
ruby = material("Ruby edge", "A3141C", 0.3, 0.26, 0.5)
eye = material("Eye glow", "8FE3FF", 0.0, 0.2, 0.4, glow=2.2)


def group(name, loc=(0, 0, 0), rot=(0, 0, 0), root=None, scale=1.0):
    obj = bpy.data.objects.new(name, None)
    S.collection.objects.link(obj)
    obj.parent = root
    obj.location = loc
    obj.rotation_euler = tuple(rad(n) for n in rot)
    obj.scale = (scale,) * 3
    return obj


def finish(obj, mat, pos, bevel=0, root=None, rot=(0, 0, 0), smooth=False):
    obj.parent = root
    obj.location = pos
    obj.rotation_euler = tuple(rad(n) for n in rot)
    obj.data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new("Moulded edge", "BEVEL")
        mod.width = bevel
        mod.segments = 5 if PREVIEW else 10
        mod.limit_method = "ANGLE"
        mod.angle_limit = 0.33
        mod.harden_normals = True
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    if bevel:
        mod = obj.modifiers.new("Weighted highlights", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
        mod.weight = 71
    return obj


def box(pos, size, mat, bevel=0.05, root=None, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1)
    obj = bpy.context.object
    for v in obj.data.vertices:
        for axis, n in enumerate(size):
            v.co[axis] *= n
    return finish(obj, mat, pos, bevel, root, rot, True)


def path(points, mat, radius, root=None, loop=False):
    data = bpy.data.curves.new("Contour", "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = radius
    data.bevel_resolution = 6
    data.resolution_u = 24
    data.use_fill_caps = True
    curve = data.splines.new("POLY")
    curve.points.add(len(points) - 1)
    curve.use_cyclic_u = loop
    for point, xyz in zip(curve.points, points):
        point.co = (*xyz, 1)
    obj = bpy.data.objects.new("Line", data)
    S.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.parent = root
    return obj


def extrusion(points, pos, depth, mat, bevel=0, root=None, rot=(0, 0, 0), smooth=False):
    """A flat profile in the XZ plane, extruded along Y (toward the camera is -Y)."""
    n = len(points)
    if sum(x * points[(i + 1) % n][1] - z * points[(i + 1) % n][0] for i, (x, z) in enumerate(points)) < 0:
        points = points[::-1]
    verts = [(x, y, z) for y in (-depth / 2, depth / 2) for x, z in points]
    faces = [list(range(n)), list(reversed(range(n, n * 2)))]
    faces.extend((i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n))
    mesh = bpy.data.meshes.new("Profile")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new("Shell", mesh)
    S.collection.objects.link(obj)
    return finish(obj, mat, pos, bevel, root, rot, smooth)


def arc(x, z, r, a, b, steps=22):
    return [(x + r * cos(rad(a + i * (b - a) / steps)), z + r * sin(rad(a + i * (b - a) / steps))) for i in range(steps + 1)]


def tile(pos, w, h, depth, r, mat, bevel=0.018, root=None, rot=(0, 0, 0)):
    xx = w / 2 - r
    zz = h / 2 - r
    p = arc(xx, zz, r, 0, 90) + arc(-xx, zz, r, 90, 180) + arc(-xx, -zz, r, 180, 270) + arc(xx, -zz, r, 270, 360)
    return extrusion(p, pos, depth, mat, bevel, root, rot, True)


def disc(pos, radius, depth, mat, bevel=0.025, root=None, rot=(90, 0, 0), vertices=96):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth)
    return finish(bpy.context.object, mat, pos, bevel, root, rot, True)


def torus(pos, r, t, mat, root=None, rot=(90, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=t, major_segments=128, minor_segments=24)
    return finish(bpy.context.object, mat, pos, 0, root, rot, True)


def orb(pos, r, mat, root=None, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=r)
    o = finish(bpy.context.object, mat, pos, 0, root, smooth=True)
    o.scale = scale
    return o


def lathe(profile, mat, root=None, steps=96):
    """A profile of (radius, height) points turned around the vertical axis."""
    n = len(profile)
    verts = [(r * cos(2 * pi * i / steps), r * sin(2 * pi * i / steps), z) for i in range(steps) for r, z in profile]
    faces = [(i * n + j, (i + 1) % steps * n + j, (i + 1) % steps * n + j + 1, i * n + j + 1) for i in range(steps) for j in range(n - 1)]
    mesh = bpy.data.meshes.new("Turned")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new("Turned", mesh)
    S.collection.objects.link(obj)
    return finish(obj, mat, (0, 0, 0), 0, root, smooth=True)


def checkmark(root, s=1, y=0, mat=milk):
    p = [(-0.55 * s, y, 0.04 * s), (-0.19 * s, y, -0.32 * s), (0.55 * s, y, 0.39 * s)]
    path(p, mat, 0.12 * s, root)
    for v in p:
        orb(v, 0.12 * s, mat, root)


def badge(root, loc, size, rot=(0, 0, 0), kind="check"):
    """A round enamel badge: a mint check, or a red bar for 'none' and 'refused'."""
    g = group("Badge", loc, rot, root, size)
    back, face = (pine, mint) if kind == "check" else (ruby, red)
    disc((0, 0.065, 0), 1, 0.34, back, 0.094, g)
    disc((0, -0.025, 0), 0.993, 0.308, face, 0.115, g)
    torus((0, -0.16, 0), 0.844, 0.024, face, g)
    if kind == "check":
        checkmark(g, 1, -0.214)
    else:
        path([(-0.5, -0.214, 0), (0.5, -0.214, 0)], milk, 0.13, g)
        for x in (-0.5, 0.5):
            orb((x, -0.214, 0), 0.13, milk, g)
    return g


def mirrored(right):
    """A symmetric outline from its right half, listed from top centre to bottom centre."""
    return right + [(-x, z) for x, z in reversed(right[1:-1])]


# ----------------------------------------------------------------------------
# Models. Each returns (camera position, look-at point, orthographic scale).
# ----------------------------------------------------------------------------


def shield():
    root = group("Shield", (0, 0, 0), (-4, -10, 4))
    right = [(0, 1.04), (0.32, 1.0), (0.64, 0.93), (0.94, 0.86), (0.97, 0.45), (0.94, 0.05),
             (0.84, -0.33), (0.65, -0.66), (0.38, -0.93), (0, -1.14)]
    outline = mirrored(right)
    extrusion(outline, (0, 0.12, 0), 0.32, navy, 0.07, root, smooth=True)
    extrusion([(x * 0.95, z * 0.95 + 0.01) for x, z in outline], (0, -0.04, 0), 0.18, cobalt, 0.06, root, smooth=True)
    extrusion([(x * 0.78, z * 0.78 + 0.02) for x, z in outline], (0, -0.12, 0), 0.1, azure, 0.04, root, smooth=True)
    path([(x * 0.86, -0.15, z * 0.86 + 0.015) for x, z in outline], silver, 0.022, root, loop=True)
    checkmark(root, 0.78, -0.24)
    return ((3, -10, 2), (0, 0, -0.02), 2.75)


def key():
    root = group("Key", (0, 0, 0), (-4, 34, -8))
    torus((-0.86, 0, 0), 0.46, 0.17, gold, root, rot=(90, 0, 0))
    disc((-0.86, 0.02, 0), 0.3, 0.06, amber, 0.012, root)
    box((0.42, 0, 0), (1.9, 0.22, 0.24), gold, 0.08, root)
    for x, h in ((0.78, 0.36), (1.08, 0.46), (1.3, 0.3)):
        box((x, 0, -0.12 - h / 2), (0.16, 0.22, h), gold, 0.05, root)
    orb((1.42, 0, 0), 0.13, gold, root)
    badge(group("Corner", (0, 0, 0)), (0.62, -0.5, 0.56), 0.52, (-4, 4, 14), kind="none")
    return ((3, -10, 2), (0.04, 0, 0.06), 3.05)


def orbit():
    """A move that landed: a planet, its ring, a moon on the ring, and a mint check."""
    root = group("Orbit", (0, 0, 0), (0, 0, 0))
    orb((0, 0, 0), 0.8, indigo, root)
    orb((-0.2, -0.6, 0.33), 0.2, periwinkle, root, (1, 0.35, 0.7))
    ring = group("Ring", (0, 0, 0), (16, -20, 0), root)
    torus((0, 0, 0), 1.26, 0.05, silver, ring, rot=(0, 0, 0))
    torus((0, 0, 0), 1.12, 0.022, ice, ring, rot=(0, 0, 0))
    t = rad(205)
    orb((1.26 * cos(t), 1.26 * sin(t), 0), 0.21, milk, ring)
    badge(root, (0.84, -0.9, -0.5), 0.44, (-6, 4, 18))
    return ((3, -10, 2), (0, 0, -0.04), 3.0)


def vault():
    root = group("Vault", (0, 0, 0), (-5, -14, 3))
    tile((0, 0.1, 0), 2.1, 2.0, 1.1, 0.3, navy, 0.09, root)
    tile((0, -0.12, 0), 2.04, 1.94, 0.72, 0.28, cobalt, 0.09, root)
    tile((0, -0.5, 0), 1.7, 1.6, 0.06, 0.2, azure, 0.03, root)
    disc((0, -0.56, 0.02), 0.64, 0.12, silver, 0.03, root)
    disc((0, -0.63, 0.02), 0.52, 0.08, deep, 0.02, root)
    torus((0, -0.66, 0.02), 0.44, 0.032, steel, root)
    for i in range(6):
        a = rad(i * 60 + 15)
        path([(0, -0.7, 0.02), (0.4 * cos(a), -0.7, 0.02 + 0.4 * sin(a))], silver, 0.05, root)
        orb((0.43 * cos(a), -0.7, 0.02 + 0.43 * sin(a)), 0.075, silver, root)
    disc((0, -0.72, 0.02), 0.14, 0.12, silver, 0.03, root)
    for z in (0.5, -0.5):
        box((-0.95, -0.4, z), (0.14, 0.3, 0.32), steel, 0.04, root)
    for x in (-0.68, 0.68):
        box((x, 0.1, -1.08), (0.36, 0.7, 0.16), navy, 0.05, root)
    return ((3, -10, 2.4), (0, 0, -0.08), 3.0)


def planet():
    """The yield venue: a ringed planet with coins on its ring."""
    root = group("Planet", (0, 0, 0), (0, 0, 0))
    orb((0, 0, 0), 0.84, sky, root)
    orb((0.2, -0.5, 0.42), 0.24, ice, root, (1, 0.3, 0.6))
    ring = group("Ring", (0, 0, 0), (14, 18, 0), root)
    torus((0, 0, 0), 1.32, 0.075, gold, ring, rot=(0, 0, 0))
    torus((0, 0, 0), 1.15, 0.03, amber, ring, rot=(0, 0, 0))
    for t, sz in ((198, 0.27), (-22, 0.24), (250, 0.2)):
        a = rad(t)
        c = group("Coin", (1.32 * cos(a), 1.32 * sin(a), 0.05), (72, 0, 0), ring, sz)
        disc((0, 0, 0), 1, 0.3, gold, 0.1, c, rot=(0, 0, 0))
        torus((0, 0, -0.17), 0.7, 0.06, amber, c, rot=(0, 0, 0))
    return ((3, -10, 2), (0, 0, 0), 3.25)


def clock():
    """A payout due: a clock face, its hands, and a mint check."""
    root = group("Clock", (0, 0, 0), (-8, -12, 4))
    disc((0, 0.1, 0), 1.05, 0.32, navy, 0.1, root)
    torus((0, -0.08, 0), 0.98, 0.1, cobalt, root)
    disc((0, -0.04, 0), 0.92, 0.12, milk, 0.03, root)
    for i in range(12):
        a = rad(i * 30)
        long = i % 3 == 0
        r1, r2 = (0.62, 0.8) if long else (0.7, 0.8)
        path([(r1 * cos(a), -0.12, r1 * sin(a)), (r2 * cos(a), -0.12, r2 * sin(a))], periwinkle if not long else cobalt, 0.035 if long else 0.022, root)
    path([(0, -0.17, 0), (0.0, -0.17, 0.56)], navy, 0.06, root)
    path([(0, -0.2, 0), (0.4, -0.2, -0.22)], cobalt, 0.05, root)
    disc((0, -0.21, 0), 0.1, 0.08, silver, 0.02, root)
    for x in (-0.55, 0.55):
        disc((x, 0.05, 0.98), 0.16, 0.16, silver, 0.04, root, rot=(90, 0, 0))
    badge(root, (0.78, -0.42, -0.74), 0.42, (-4, 6, 16))
    return ((3, -10, 2), (0.02, 0, -0.02), 3.0)


def fingerprint(root, y, s=1.0, mat=milk):
    for i, (r, a, b) in enumerate([(0.12, 200, 520), (0.24, 160, 410), (0.36, 140, 430), (0.48, 125, 390), (0.6, 140, 360)]):
        pts = [(s * r * cos(rad(t)), y, s * (r * sin(rad(t)) - 0.04)) for t in range(a, b + 1, 6)]
        path(pts, mat, 0.04 * s, root)
        for p in (pts[0], pts[-1]):
            orb(p, 0.04 * s, mat, root)


def passkey():
    root = group("Passkey", (0, 0, 0), (-6, -10, 2))
    disc((0, 0.1, 0), 1.0, 0.34, navy, 0.11, root)
    disc((0, -0.02, 0), 0.97, 0.26, cobalt, 0.11, root)
    torus((0, -0.15, 0), 0.84, 0.025, sky, root)
    fingerprint(root, -0.17, 1.0)
    return ((3, -10, 2), (0, 0, 0), 2.45)


def mandate():
    """The owner's mandate: a sheet of bands with a passkey seal."""
    root = group("Mandate", (0, 0, 0), (-8, -14, 6))
    tile((0, 0.04, 0), 1.6, 2.04, 0.16, 0.16, ice, 0.05, root)
    tile((0, -0.04, 0), 1.56, 2.0, 0.1, 0.15, paper, 0.04, root)
    tile((-0.22, -0.1, 0.74), 0.9, 0.13, 0.05, 0.06, navy, 0.02, root)
    for i, at in enumerate((0.25, -0.65, 0.05)):
        z = 0.32 - i * 0.42
        tile((0, -0.1, z), 1.1, 0.09, 0.05, 0.045, ice, 0.02, root)
        tile((-0.08 + i * 0.06, -0.12, z), 0.56, 0.1, 0.05, 0.05, periwinkle, 0.02, root)
        disc((at * 0.4, -0.14, z), 0.1, 0.1, cobalt, 0.025, root)
    seal = group("Seal", (0.6, -0.28, -0.74), (-4, 0, 0), root, 0.42)
    disc((0, 0.08, 0), 1.0, 0.34, navy, 0.11, seal)
    disc((0, -0.04, 0), 0.97, 0.26, cobalt, 0.11, seal)
    fingerprint(seal, -0.19, 1.0)
    return ((3, -10, 2), (0.06, 0, -0.04), 2.9)


def robot():
    """An agent: a rounded head with a visor, two glowing eyes and an antenna."""
    root = group("Agent", (0, 0, 0), (-6, -14, 2))
    tile((0, 0.04, -0.1), 1.9, 1.5, 1.2, 0.42, milk, 0.12, root)
    tile((0, -0.6, -0.12), 1.5, 0.92, 0.1, 0.34, navy, 0.04, root)
    for x in (-0.36, 0.36):
        orb((x, -0.66, -0.1), 0.15, eye, root, (1, 0.5, 1.15))
    path([(-0.18, -0.68, -0.38), (0.18, -0.68, -0.38)], sky, 0.035, root)
    for x in (-1.0, 1.0):
        disc((x, 0.04, -0.12), 0.3, 0.16, cobalt, 0.05, root, rot=(0, 90, 0))
    path([(0, 0.0, 0.65), (0, 0.0, 1.04)], silver, 0.05, root)
    orb((0, 0, 1.12), 0.15, red, root)
    disc((0, 0.0, 0.66), 0.2, 0.08, cobalt, 0.03, root, rot=(0, 0, 0))
    return ((3, -10, 2), (0, 0, 0.05), 2.95)


def coin(root, pos, rot, size, mat=gold):
    c = group("Coin", pos, rot, root, size)
    disc((0, 0, 0), 1, 0.26, mat, 0.08, c, rot=(0, 0, 0))
    torus((0, 0, 0.13), 0.76, 0.045, amber, c, rot=(0, 0, 0))
    torus((0, 0, -0.13), 0.76, 0.045, amber, c, rot=(0, 0, 0))
    return c


def coins():
    """Tips: a short stack and one coin on its edge."""
    root = group("Coins", (0, 0, 0), (34, 0, -8))
    for i, z in enumerate((-0.6, -0.36, -0.12, 0.12)):
        coin(root, (-0.34 + (0.04 if i % 2 else 0), 0, z), (0, 0, i * 17), 0.74)
    coin(root, (0.6, -0.55, -0.32), (60, 0, -14), 0.64)
    return ((3, -10, 2), (0.08, 0, -0.16), 2.75)


def trophy():
    """Prizes: a gold cup with a star, on a navy foot."""
    root = group("Trophy", (0, 0, 0), (0, 0, -8))
    bowl = [(0.0, -0.36), (0.16, -0.355), (0.34, -0.3), (0.5, -0.17), (0.61, 0.02), (0.67, 0.26), (0.7, 0.56), (0.71, 0.84), (0.66, 0.84), (0.62, 0.5), (0.5, 0.1), (0.3, -0.1), (0.0, -0.16)]
    lathe(bowl, gold, root)
    torus((0, 0, 0.84), 0.685, 0.05, amber, root, rot=(0, 0, 0))
    lathe([(0.2, -0.37), (0.1, -0.46), (0.085, -0.62), (0.14, -0.72), (0.34, -0.78), (0.36, -0.84), (0.0, -0.84)], gold, root)
    for side in (-1, 1):
        ear = arc(0.66, 0.42, 0.33, 104, -118, 34)
        path([(side * x, 0, z) for x, z in ear], gold, 0.062, root)
        for x, z in (ear[0], ear[-1]):
            orb((side * x, 0, z), 0.062, gold, root)
    disc((0, 0, -0.92), 0.5, 0.16, cobalt, 0.05, root, rot=(0, 0, 0))
    disc((0, 0, -1.09), 0.62, 0.2, navy, 0.06, root, rot=(0, 0, 0))
    star = [(0.27 * (1 if i % 2 == 0 else 0.46) * sin(rad(i * 36)), 0.27 * (1 if i % 2 == 0 else 0.46) * cos(rad(i * 36))) for i in range(10)]
    extrusion(star, (0, -0.665, 0.33), 0.09, milk, 0.022, root, (8, 0, 0))
    return ((3, -10, 3.4), (0, 0, -0.14), 2.62)


def tin():
    """Chipping in: a savings tin with a coin going in at the top."""
    root = group("Tin", (0, 0, 0), (0, 0, -20))
    lathe([(0.0, -0.86), (0.74, -0.86), (0.83, -0.82), (0.86, -0.72), (0.86, 0.3), (0.83, 0.4), (0.74, 0.44), (0.0, 0.44)], cobalt, root)
    for z in (-0.66, 0.24):
        torus((0, 0, z), 0.865, 0.045, sky, root, rot=(0, 0, 0))
    disc((0, 0, 0.45), 0.7, 0.1, azure, 0.04, root, rot=(0, 0, 0))
    box((0, 0, 0.5), (0.98, 0.2, 0.05), deep, 0.02, root)
    badge(root, (0.02, -0.86, -0.21), 0.33, (0, 0, 2))
    c = group("Coin", (0, 0, 0.78), (90, 0, 0), root, 0.46)
    disc((0, 0, 0), 1, 0.22, gold, 0.07, c, rot=(0, 0, 0))
    for z in (-0.11, 0.11):
        torus((0, 0, z), 0.74, 0.05, amber, c, rot=(0, 0, 0))
    return ((3, -10, 4.6), (0, 0, 0.08), 2.62)


def people():
    """Who can do what: three people, the one in front in white."""
    root = group("People", (0, 0, 0), (0, 0, 0))
    body = [(0.0, 0.5), (0.2, 0.49), (0.36, 0.42), (0.47, 0.28), (0.53, 0.08), (0.55, -0.18), (0.53, -0.27), (0.45, -0.31), (0.0, -0.31)]
    for x, y, z, size, mat, head in ((-0.74, 0.62, 0.12, 0.82, cobalt, sky), (0.74, 0.62, 0.12, 0.82, indigo, periwinkle), (0, -0.2, -0.16, 1.0, milk, milk)):
        g = group("Person", (x, y, z), (0, 0, 0), root, size)
        lathe(body, mat, g)
        orb((0, 0, 0.77), 0.31, head, g)
    badge(root, (0.42, -0.74, -0.34), 0.25, (0, 0, 8))
    return ((2.4, -10, 2.6), (0, 0, 0.18), 2.75)


def stop():
    """A refusal: a red sign with a white bar."""
    root = group("Refused", (0, 0, 0), (-6, -10, 4))
    octagon = [(cos(rad(22.5 + i * 45)), sin(rad(22.5 + i * 45))) for i in range(8)]
    extrusion(octagon, (0, 0.08, 0), 0.3, ruby, 0.12, root)
    extrusion([(x * 0.93, z * 0.93) for x, z in octagon], (0, -0.05, 0), 0.2, red, 0.1, root)
    path([(x * 0.84, -0.16, z * 0.84) for x, z in octagon], milk, 0.025, root, loop=True)
    tile((0, -0.18, 0), 1.08, 0.3, 0.12, 0.14, milk, 0.04, root)
    return ((3, -10, 2), (0, 0, 0), 2.45)


def logo():
    """Orrery's mark: a bright sun, a tilted orbit and one moon on it."""
    root = group("Mark", (0, 0, 0), (0, 0, 0))
    orb((0, 0, 0), 0.62, milk, root)
    orb((-0.16, -0.48, 0.2), 0.2, ice, root, (1, 0.3, 0.6))
    ring = group("Orbit", (0, 0, 0), (17, 24, 0), root)
    torus((0, 0, 0), 1.3, 0.075, cobalt, ring, rot=(0, 0, 0))
    a = rad(-28)
    orb((1.3 * cos(a), 1.3 * sin(a), 0), 0.26, azure, ring)
    return ((3, -10, 2), (0, 0, 0), 3.05)


def graph():
    """The treasury graph: pockets as nodes, routes as rods."""
    root = group("Graph", (0, 0, 0), (-8, -10, 0))
    nodes = {"hub": ((0, 0, 0), 0.42, milk), "a": ((-0.92, 0, 0.62), 0.27, cobalt),
             "b": ((0.98, 0, 0.5), 0.3, indigo), "c": ((0.66, 0, -0.84), 0.26, sky), "d": ((-0.78, 0, -0.7), 0.24, gold)}
    for k, ((x, y, z), r, m) in nodes.items():
        orb((x, y, z), r, m, root)
        if k != "hub":
            path([(0, 0, 0), (x * 0.9, 0, z * 0.9)], silver, 0.045, root)
    path([nodes["a"][0], nodes["d"][0]], steel, 0.03, root)
    return ((3, -10, 2), (0, 0, 0), 2.9)


def antenna():
    """A spoke's receipt: a mast that sends a signal home."""
    root = group("Receipt", (0, 0, 0), (-6, -12, 0))
    tile((0, 0.05, -0.92), 1.1, 0.26, 0.6, 0.12, cobalt, 0.06, root)
    path([(0, 0, -0.8), (0, 0, 0.36)], silver, 0.07, root)
    orb((0, 0, 0.46), 0.2, eye, root)
    for side in (-1, 1):
        for r, m in ((0.42, azure), (0.7, sky)):
            pts = [(side * r * cos(rad(t)), -0.05, 0.46 + r * sin(rad(t))) for t in range(-40, 41, 5)]
            path(pts, m, 0.055, root)
            for p in (pts[0], pts[-1]):
                orb(p, 0.055, m, root)
    return ((3, -10, 2), (0, 0, -0.1), 2.8)


def comet():
    """Money in flight: a coin with speed lines."""
    root = group("Flight", (0, 0, 0), (-4, -6, 8))
    for z, x0, m in ((0.42, -1.25, sky), (0.0, -1.45, azure), (-0.42, -1.2, sky)):
        path([(x0, 0.1, z), (-0.25, 0.1, z)], m, 0.075, root)
        for x in (x0, -0.25):
            orb((x, 0.1, z), 0.075, m, root)
    coin(root, (0.45, 0, 0), (90, 0, 0), 0.82)
    disc((0.45, -0.17, 0), 0.4, 0.05, amber, 0.015, root)
    return ((3, -10, 2), (-0.1, 0, 0), 3.0)


def bolt():
    """The breaker: an amber badge with a white bolt."""
    root = group("Breaker", (0, 0, 0), (-6, -10, 4))
    disc((0, 0.08, 0), 1, 0.34, amber, 0.11, root)
    disc((0, -0.03, 0), 0.97, 0.26, gold, 0.11, root)
    torus((0, -0.16, 0), 0.84, 0.024, gold, root)
    shape = [(0.12, 0.7), (-0.38, -0.08), (-0.02, -0.08), (-0.14, -0.7), (0.4, 0.12), (0.04, 0.12)]
    extrusion(shape, (0, -0.2, 0), 0.12, milk, 0.04, root)
    return ((3, -10, 2), (0, 0, 0), 2.45)


def plane():
    """A payout on its way: a paper plane over a dashed path."""
    root = group("Payout", (0, 0, 0), (-14, -10, 18))
    extrusion([(-1.3, 0.08), (1.3, 0.96), (-0.56, -0.22)], (0, 0, 0), 0.12, milk, 0.04, root)
    extrusion([(-0.56, -0.22), (1.3, 0.96), (-0.5, -1.04)], (0, 0.03, 0), 0.15, ice, 0.05, root)
    extrusion([(-0.5, -1.04), (1.3, 0.96), (0.5, -0.48)], (0, 0.05, 0), 0.15, azure, 0.05, root)
    extrusion([(-0.16, -0.38), (1.3, 0.96), (0.62, -0.9)], (0, -0.06, 0), 0.13, paper, 0.05, root)
    return ((1.6, -10, 3), (0, 0, 0), 3.1)


def small_key(root, pos, rot, size, mat=gold, edge=amber):
    """A key lying in the XZ plane: bow on the left, bit on the right."""
    k = group("Key", pos, rot, root, size)
    torus((-0.86, 0, 0), 0.42, 0.15, mat, k, rot=(90, 0, 0))
    disc((-0.86, 0.02, 0), 0.27, 0.06, edge, 0.012, k)
    box((0.4, 0, 0), (1.8, 0.2, 0.22), mat, 0.07, k)
    for x, h in ((0.78, 0.32), (1.06, 0.42)):
        box((x, 0, -0.11 - h / 2), (0.15, 0.2, h), mat, 0.045, k)
    orb((1.32, 0, 0), 0.12, mat, k)
    return k


def guardian():
    """The guardian: a shield with a second key crossed over the owner's."""
    root = group("Guardian", (0, 0, 0), (-4, -10, 4))
    right = [(0, 1.04), (0.32, 1.0), (0.64, 0.93), (0.94, 0.86), (0.97, 0.45), (0.94, 0.05),
             (0.84, -0.33), (0.65, -0.66), (0.38, -0.93), (0, -1.14)]
    outline = mirrored(right)
    extrusion(outline, (0, 0.12, 0), 0.32, navy, 0.07, root, smooth=True)
    extrusion([(x * 0.95, z * 0.95 + 0.01) for x, z in outline], (0, -0.04, 0), 0.18, cobalt, 0.06, root, smooth=True)
    extrusion([(x * 0.78, z * 0.78 + 0.02) for x, z in outline], (0, -0.12, 0), 0.1, azure, 0.04, root, smooth=True)
    path([(x * 0.86, -0.15, z * 0.86 + 0.015) for x, z in outline], silver, 0.022, root, loop=True)
    small_key(root, (0.02, -0.3, 0.0), (0, 42, 0), 0.5, gold, amber)
    small_key(root, (-0.02, -0.38, 0.0), (0, 138, 0), 0.5, silver, steel)
    return ((3, -10, 2), (0, 0, -0.02), 2.75)


def calendar():
    """A standing order: a calendar page with paid days and a repeat badge."""
    root = group("Schedule", (0, 0, 0), (-8, -12, 4))
    tile((0, 0.06, -0.06), 1.9, 1.84, 0.22, 0.24, ice, 0.06, root)
    tile((0, -0.06, -0.1), 1.84, 1.74, 0.1, 0.22, paper, 0.04, root)
    tile((0, -0.1, 0.62), 1.84, 0.44, 0.16, 0.2, cobalt, 0.05, root)
    for x in (-0.5, 0.5):
        torus((x, -0.06, 0.88), 0.14, 0.05, silver, root, rot=(0, 90, 0))
    for row in range(3):
        for col in range(4):
            x, z = -0.6 + col * 0.4, 0.18 - row * 0.34
            paid = row * 4 + col < 6
            disc((x, -0.14, z), 0.11, 0.06, cobalt if paid else periwinkle, 0.015, root)
            if paid:
                disc((x, -0.17, z), 0.05, 0.04, milk, 0.01, root)
    g = group("Repeat", (0.74, -0.45, -0.72), (-4, 6, 14), root, 0.42)
    disc((0, 0.065, 0), 1, 0.34, pine, 0.094, g)
    disc((0, -0.025, 0), 0.993, 0.308, mint, 0.115, g)
    for a0, a1 in ((30, 160), (210, 340)):
        pts = [(0.55 * cos(rad(t)), -0.21, 0.55 * sin(rad(t))) for t in range(a0, a1 + 1, 5)]
        path(pts, milk, 0.1, g)
        orb(pts[0], 0.1, milk, g)
        t = rad(a1)
        tip = [(0.55 * cos(t) + 0.2 * cos(t + rad(90)), 0.55 * sin(t) + 0.2 * sin(t + rad(90))),
               (0.55 * cos(t) + 0.26 * cos(t), 0.55 * sin(t) + 0.26 * sin(t)),
               (0.55 * cos(t) - 0.26 * cos(t), 0.55 * sin(t) - 0.26 * sin(t))]
        extrusion(tip, (0, -0.21, 0), 0.12, milk, 0.03, g)
    return ((3, -10, 2), (0.04, 0, -0.04), 2.95)


def invoice():
    """A customer's payment: an invoice with its total, and a coin."""
    root = group("Invoice", (0, 0, 0), (-8, -14, 6))
    zig = [(0.7, 1.0), (-0.7, 1.0)] + [(-0.7 + i * 0.14, -1.0 + (0.08 if i % 2 else 0)) for i in range(11)]
    extrusion(zig, (0, 0.04, 0), 0.14, ice, 0.04, root)
    extrusion([(x * 0.97, z * 0.97) for x, z in zig], (0, -0.03, 0), 0.1, paper, 0.035, root)
    tile((-0.18, -0.1, 0.72), 0.74, 0.12, 0.05, 0.05, navy, 0.02, root)
    for i, w in enumerate((1.0, 0.8, 0.92)):
        tile((-0.5 + w / 2, -0.1, 0.38 - i * 0.24), w, 0.08, 0.04, 0.04, periwinkle, 0.015, root)
    tile((0.12, -0.1, -0.42), 0.72, 0.14, 0.05, 0.06, cobalt, 0.02, root)
    coin(root, (0.62, -0.42, -0.66), (90, 0, 0), 0.5)
    disc((0.62, -0.56, -0.66), 0.24, 0.04, amber, 0.012, root)
    return ((3, -10, 2), (0.08, 0, -0.04), 2.9)


def chart():
    """The books over time: bars of balance, and the line they draw."""
    root = group("Books", (0, 0, 0), (-6, -16, 2))
    tile((0, 0.12, -0.92), 2.3, 0.18, 0.9, 0.09, navy, 0.05, root)
    heights = (0.7, 1.05, 0.85, 1.45)
    tops = []
    for i, (h, m) in enumerate(zip(heights, (sky, azure, indigo, cobalt))):
        x = -0.78 + i * 0.52
        tile((x, 0.0, -0.83 + h / 2), 0.36, h, 0.36, 0.12, m, 0.05, root)
        tops.append((x, -0.32, -0.83 + h + 0.18))
    path(tops, milk, 0.045, root)
    for p in tops:
        orb(p, 0.085, milk, root)
    orb(tops[-1], 0.12, mint, root)
    return ((3, -10, 2), (0, 0, -0.1), 2.85)


# ----------------------------------------------------------------------------
# The orrery's worlds. Each one faces the camera with a paper plate, on which
# the site sets the chain's own mark; the hub's world is the vault itself.
# ----------------------------------------------------------------------------

VIEW = (3, -10, 2)
violet = material("Violet", "7B4DFF", 0.3, 0.2, 0.75)
glacier = material("Glacier", "BFD3FF", 0.15, 0.18, 0.8)


def facing(name):
    """A group whose -Y axis points at the camera, so a plate on it stays round."""
    return group(name, (0, 0, 0), (-10.84, 0, 16.7))


def on_sphere(lat, lon, r):
    """A point on a sphere (lat up, lon to the right of the camera) and the turn that lays a disc on it."""
    a, b = rad(lat), rad(lon)
    n = Vector((sin(b) * cos(a), -cos(b) * cos(a), sin(a)))
    return n * r, tuple(v * 180 / pi for v in n.to_track_quat("Z", "Y").to_euler())


def crater(root, lat, lon, size, mat, rim):
    pos, rot = on_sphere(lat, lon, 0.985)
    disc(pos, size, 0.05, mat, 0.02, root, rot=rot)
    torus(on_sphere(lat, lon, 1.0)[0], size, 0.028, rim, root, rot=rot)


def belt(root, lat, mat, width=0.05):
    a = rad(lat)
    torus((0, 0, sin(a) * 0.985), cos(a) * 0.985, width, mat, root, rot=(0, 0, 0))


def plate(root, r=0.5):
    y = -0.99
    disc((0, y + 0.05, 0), r * 1.17, 0.2, silver, 0.06, root)
    disc((0, y - 0.05, 0), r, 0.12, milk, 0.03, root)
    torus((0, y - 0.09, 0), r * 1.03, 0.035, steel, root)


def world(name, body, dress, facets=False):
    def build():
        root = facing(name)
        if facets:
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1.03)
            finish(bpy.context.object, body, (0, 0, 0), 0.03, root, (0, 0, 12))
        else:
            orb((0, 0, 0), 1, body, root)
        dress(root)
        plate(root)
        return (VIEW, (0, 0, 0), 2.5)

    return build


def arc_dress(root):
    belt(root, 38, silver, 0.035)
    belt(root, 47, sky, 0.02)
    belt(root, -40, silver, 0.035)
    crater(root, -58, 20, 0.13, deep, steel)


def base_dress(root):
    belt(root, 0, ice, 0.06)
    belt(root, 58, azure, 0.05)
    belt(root, -58, azure, 0.05)


def optimism_dress(root):
    for lat, lon, size in ((46, -34, 0.17), (52, 30, 0.1), (-44, 38, 0.2), (-52, -22, 0.11), (6, 62, 0.12), (4, -64, 0.15)):
        crater(root, lat, lon, size, ruby, red)


def arbitrum_dress(root):
    for lat in (50, 42, -42, -50):
        belt(root, lat, navy, 0.03)
    crater(root, 0, 64, 0.13, navy, ice)
    crater(root, 0, -64, 0.13, navy, ice)


def ethereum_dress(root):
    pass


def polygon_dress(root):
    for i in range(6):
        a = i * 60 + 30
        lat, lon = 46 * sin(rad(a)), 52 * cos(rad(a))
        pos, _ = on_sphere(lat, lon, 1.0)
        orb(pos, 0.12, periwinkle, root)


def hub():
    """The hub: a world that is a safe, its round door at the front."""
    root = facing("Hub")
    orb((0, 0, 0), 1, milk, root)
    belt(root, 0, cobalt, 0.075)
    torus((0, 0, 0.12), 0.99, 0.018, silver, root, rot=(0, 0, 0))
    torus((0, 0, -0.12), 0.99, 0.018, silver, root, rot=(0, 0, 0))
    for lat, lon in ((52, -30), (52, 30), (-52, -30), (-52, 30), (66, 0), (-66, 0)):
        pos, rot = on_sphere(lat, lon, 1.0)
        disc(pos, 0.055, 0.05, steel, 0.015, root, rot=rot)
    disc((0, -0.76, 0), 0.66, 0.3, navy, 0.07, root)
    disc((0, -0.86, 0), 0.59, 0.24, cobalt, 0.07, root)
    torus((0, -0.985, 0), 0.5, 0.022, sky, root)
    for i in range(12):
        a = rad(i * 30 + 15)
        orb((0.5 * cos(a), -0.99, 0.5 * sin(a)), 0.035, silver, root)
    disc((0, -0.99, 0), 0.38, 0.08, azure, 0.03, root)
    torus((0, -1.12, 0), 0.27, 0.036, silver, root)
    for i in range(5):
        a = rad(i * 72 + 18)
        path([(0, -1.12, 0), (0.34 * cos(a), -1.12, 0.34 * sin(a))], silver, 0.034, root)
        orb((0.36 * cos(a), -1.12, 0.36 * sin(a)), 0.056, milk, root)
    disc((0, -1.13, 0), 0.1, 0.1, silver, 0.03, root)
    return (VIEW, (0, 0, 0), 2.5)


def dollar():
    """One gold coin, face on: the coin a visitor tries to take."""
    root = group("Coin", (0, 0, 0), (-10.84, 0, 30))
    disc((0, 0, 0), 1, 0.26, amber, 0.08, root)
    disc((0, -0.04, 0), 0.97, 0.24, gold, 0.07, root)
    torus((0, -0.165, 0), 0.76, 0.04, amber, root)
    s = arc(0, 0.2, 0.2, 30, 270, 26) + arc(0, -0.2, 0.2, 90, -150, 26)
    path([(x * 1.15, -0.2, z) for x, z in s], milk, 0.075, root)
    for x, z in (s[0], s[-1]):
        orb((x * 1.15, -0.2, z), 0.075, milk, root)
    path([(0, -0.2, 0.36), (0, -0.2, 0.56)], milk, 0.07, root)
    path([(0, -0.2, -0.36), (0, -0.2, -0.56)], milk, 0.07, root)
    return (VIEW, (0, 0, 0), 2.45)


def magnet():
    """Someone who wants the money: a horseshoe magnet, pointing left."""
    root = group("Magnet", (0, 0, 0), (-8, -14, 14))
    for x0, x1, mat in ((-0.05, 0.3, red), (-0.62, -0.05, milk)):
        for z in (0.56, -0.56):
            box(((x0 + x1) / 2, 0, z), (x1 - x0, 0.46, 0.44), mat, 0.07, root)
    bend = arc(0.3, 0, 0.78, -90, 90, 40) + arc(0.3, 0, 0.34, 90, -90, 40)
    extrusion(bend, (0, 0, 0), 0.46, red, 0.07, root)
    return (VIEW, (0.1, 0, 0), 2.7)



def light(name, loc, size, power, tone, aspect=1, aim=(0, 0, 0)):
    lamp = bpy.data.lights.new(name, type="AREA")
    lamp.energy = power
    lamp.shape = "RECTANGLE"
    lamp.color = color(tone)
    lamp.size = size
    lamp.size_y = size * aspect
    obj = bpy.data.objects.new(name, lamp)
    S.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def render(name, builder):
    for o in list(S.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    pos, look, scale = builder()
    bpy.ops.object.camera_add(location=pos)
    cam = bpy.context.object
    cam.rotation_euler = (Vector(look) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = scale
    S.camera = cam
    light("Key", (-3.5, -5, 7.55), 5.5, 720, "FFF6E5", 0.54)
    light("Strip", (4, -3.56, 4.75), 1.1, 380, "C7E2FF", 4)
    light("Rim", (2.259, 4.5, 5.6), 4.1, 1060, "A4CEFF", 0.55)
    light("Panel", (-5, 1.6, 2), 2, 745, "97C3FF", 1.28)
    light("Warm edge", (6, 2, -1.99), 2.3, 315, "FFD6BC", 0.22)
    light("Bounce", (1, -4, -3), 4, 131, "B2CBFF", 0.72)
    side_px = SIZES.get(name, 256)
    px = 220 if PREVIEW else max(512, round(side_px * 1.25))
    S.render.resolution_x = px
    S.render.resolution_y = px
    S.render.filepath = str((OUT / (name + ".png")).resolve())
    bpy.ops.render.render(write_still=True)
    png = Path(S.render.filepath)
    im = Image.open(png).convert("RGBA")
    alpha = im.getchannel("A")
    rgb = ImageEnhance.Color(im.convert("RGB")).enhance(1.22)
    rgb = ImageEnhance.Contrast(rgb).enhance(1.06)
    rgb.putalpha(alpha)
    im = rgb.crop(rgb.getbbox())
    # Square, centred, with a small margin, so every icon sits the same way in a slot.
    side = max(im.size)
    pad = round(side * 0.04)
    canvas = Image.new("RGBA", (side + 2 * pad, side + 2 * pad))
    canvas.alpha_composite(im, ((canvas.width - im.width) // 2, (canvas.height - im.height) // 2))
    if PREVIEW:
        canvas.save(png)
        return
    canvas.thumbnail((side_px, side_px), Image.Resampling.LANCZOS)
    canvas.save(OUT / (name + ".webp"), quality=94, method=6)
    png.unlink()


JOBS = {
    "shield": shield,
    "key": key,
    "orbit": orbit,
    "vault": vault,
    "planet": planet,
    "clock": clock,
    "passkey": passkey,
    "mandate": mandate,
    "robot": robot,
    "coins": coins,
    "trophy": trophy,
    "tin": tin,
    "people": people,
    "stop": stop,
    "logo": logo,
    "graph": graph,
    "antenna": antenna,
    "comet": comet,
    "bolt": bolt,
    "plane": plane,
    "guardian": guardian,
    "calendar": calendar,
    "invoice": invoice,
    "chart": chart,
    "hub": hub,
    "world-arc": world("Arc", navy, arc_dress),
    "world-base": world("Base", cobalt, base_dress),
    "world-optimism": world("Optimism", red, optimism_dress),
    "world-arbitrum": world("Arbitrum", sky, arbitrum_dress),
    "world-ethereum": world("Ethereum", glacier, ethereum_dress, facets=True),
    "world-polygon": world("Polygon", violet, polygon_dress),
    "dollar": dollar,
    "magnet": magnet,
}

# Pixels on the longest side, where 256 is not enough: the hub fills the hero.
SIZES = {"hub": 720}

if __name__ == "__main__":
    for name, builder in JOBS.items():
        if not any(job in sys.argv for job in JOBS) or name in sys.argv:
            render(name, builder)
