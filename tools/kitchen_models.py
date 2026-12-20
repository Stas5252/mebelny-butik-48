"""Build the kitchen collection with Blender 4.2 (bpy, Python 3.11).

Run with `python tools/kitchen_models.py`. Origins are mounting points, in metres.
The optional --render produces the transparent catalogue contact sheet.
"""
from pathlib import Path
from math import sin, cos, pi, tau
import sys

import bpy
import bmesh
from mathutils import Vector, Matrix


ROOT = Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
models = []


def finish(name, color, metal=0, rough=.36):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    rgba = [((v/255+.055)/1.055)**2.4 for v in bytes.fromhex(color)] + [1]
    shader.inputs["Base Color"].default_value = rgba
    shader.inputs["Metallic"].default_value = metal
    shader.inputs["Roughness"].default_value = rough
    mat.diffuse_color = rgba
    return mat


steel = finish("Nickel", "c5c6c6", .76, .26)
chrome = finish("Chrome", "e8ecec", .88, .17)
brass = finish("Champagne", "dfa862", .78, .27)
copper = finish("Copper", "ce7752", .64)
bone = finish("Porcelain", "f7efdf", 0, .22)
clay = finish("Clay", "b66942", 0, .69)
sage = finish("Olive", "718672")
pine = finish("Pine", "284534")
coal = finish("Graphite", "262827", .2)
glass = finish("Smoke", "14212a", .27, .15)
walnut = finish("Walnut", "794831", 0, .48)
oak = finish("Oak", "c99460", 0, .48)
linen = finish("Boucle", "dfc9ab", 0, .85)
lemon = finish("Citrus", "f4b635")
led = finish("Light", "fff0c6")
led.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (1, .77, .42, 1)
led.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 1.5


def start(name):
    global bm, slots, model_name
    model_name, bm, slots = name, bmesh.new(), []


def add(piece, mat, smooth=False):
    if mat not in slots:
        slots.append(mat)
    for face in piece.faces:
        face.material_index = slots.index(mat)
        face.smooth = smooth
    mesh = bpy.data.meshes.new("part")
    piece.to_mesh(mesh)
    piece.free()
    bm.from_mesh(mesh)
    bpy.data.meshes.remove(mesh)


def end():
    mesh = bpy.data.meshes.new(model_name)
    for mat in slots:
        mesh.materials.append(mat)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new(model_name, mesh)
    scene.collection.objects.link(obj)
    models.append(obj)


def box(mat, pos, size, bevel=.003, tilt=0):
    b = bmesh.new()
    bmesh.ops.create_cube(b, size=1)
    bmesh.ops.scale(b, vec=size, verts=list(b.verts))
    if bevel:
        bmesh.ops.bevel(b, geom=list(b.edges), offset=min(bevel, min(size)*.47),
                        segments=3, affect="EDGES")
    b.transform(Matrix.Translation(pos) @ Matrix.Rotation(tilt, 4, "X"))
    add(b, mat)


def pipe(mat, a, b, r, r2=None, n=16):
    p, q = Vector(a), Vector(b)
    axis = q-p
    mesh = bmesh.new()
    bmesh.ops.create_cone(mesh, cap_ends=True, cap_tris=False, segments=n,
                          radius1=r, radius2=r if r2 is None else r2, depth=axis.length)
    mesh.transform(Matrix.Translation((p+q)/2) @ axis.to_track_quat("Z", "Y").to_matrix().to_4x4())
    add(mesh, mat)


def disc(mat, x, y, z, radius, height, r2=None, n=24):
    pipe(mat, (x,y,z), (x,y,z+height), radius, r2, n)


def ball(mat, pos, radii, angle=0):
    b = bmesh.new()
    bmesh.ops.create_uvsphere(b, u_segments=16, v_segments=10, radius=1)
    bmesh.ops.scale(b, vec=radii, verts=list(b.verts))
    b.transform(Matrix.Translation(pos) @ Matrix.Rotation(angle, 4, "Z"))
    add(b, mat, True)


def skin(mat, rings, caps=True, smooth=True):
    b = bmesh.new()
    rows = [[b.verts.new(v) for v in row] for row in rings]
    for a, c in zip(rows, rows[1:]):
        for j in range(len(a)):
            b.faces.new((a[j-1], a[j], c[j], c[j-1]))
    if caps:
        b.faces.new(rows[0][::-1])
        b.faces.new(rows[-1])
        bmesh.ops.recalc_face_normals(b, faces=list(b.faces))
    add(b, mat, smooth)


def spin(mat, profile, x=0, y=0, n=24):
    skin(mat, [[(x+r*cos(tau*i/n), y+r*sin(tau*i/n), z) for i in range(n)] for r,z in profile])


def tube(mat, points, r):
    path = [Vector(p) for p in points]
    rows = []
    for i, p in enumerate(path):
        tangent = (path[min(i+1,len(path)-1)]-path[max(i-1,0)]).normalized()
        x = Vector((1,0,0)) if abs(tangent.x) < .01 else Vector((0,1,0))
        y = tangent.cross(x).normalized()
        rows.append([p+r*(x*cos(tau*j/12)+y*sin(tau*j/12)) for j in range(12)])
    skin(mat, rows)


def rounded(x, y, w, d, radius, z):
    for q in range(4):
        cx = x+(w/2-radius)*(1 if q in (0,3) else -1)
        cy = y+(d/2-radius)*(1 if q < 2 else -1)
        for i in range(6):
            a = (q+i/5)*pi/2
            yield cx+radius*cos(a), cy+radius*sin(a), z


def basin(name, mat, radius, double=False, drainer=False):
    start(name)
    for x in ([-.121,.121] if double else [-.073] if drainer else [0]):
        w = .242 if double else .334 if drainer else .48
        rings = []
        for inset,z in [(-.003,.002),(.002,.009),(.015,.009),(.022,.003),
                        (.026,-.107),(.033,-.132),(.043,-.14),(.061,-.143)]:
            rings.append(list(rounded(x,0,w-2*inset,.4-2*inset,min(radius,w/2-inset-.002,.198-inset),z)))
        skin(mat, rings, False)
        box(mat,(x,0,-.145),(w-.09,.31,.006))
        disc(steel,x,.034,-.142,.04,.004)
        disc(glass,x,.034,-.138,.031,.002)
        disc(chrome,x,.034,-.136,.019,.002)
        for j in range(8):
            a = tau*j/8
            disc(steel,x+.025*cos(a),.034+.025*sin(a),-.137,.003,.002,n=6)
    for sign in (-1,1):
        box(mat,(0,sign*.199,.003),(.506,.022,.01))
        box(mat,(sign*.239,0,.003),(.022,.40,.01))
        for side in (-1,1):
            box(mat,(side*.213,sign*.17,.002),(.06,.06,.009),.004)
    if drainer:
        box(mat,(.164,0,.002),(.151,.397,.011))
        for j in range(-4,5):
            box(mat,(.16,j*.038,.009),(.124,.009,.005))
    end()


basin("steel",steel,.034)
basin("black",coal,.052)
basin("ceramic",bone,.065)
basin("double",steel,.027,True)
basin("bronze",copper,.045)
basin("drain",coal,.026,drainer=True)
for i,(name,mat) in enumerate(zip(("steel","black","arc","flex","bridge","copper"),
                                  (chrome,coal,brass,coal,bone,copper))):
    start("tap_"+name)
    trim = brass if i in (3,4) else mat
    disc(trim,0,0,0,.027,.009)
    disc(mat,0,0,.009,.021,.112)
    disc(trim,0,0,.121,.022,.005)
    pipe(mat,(0,0,.07),(.042,0,.07),.015)
    pipe(trim,(.042,0,.07),(.042,-.012,.143),.006)
    if i in (1,4):
        box(mat,(0,0,.189),(.029,.029,.14))
        box(mat,(0,-.087,.26),(.03,.202,.026))
        box(trim,(0,-.174,.237),(.027,.027,.021))
    else:
        arc = [(0,-.09+.09*cos(pi*j/18),.185+.09*sin(pi*j/18)) for j in range(19)]
        tube(mat,[(0,0,.124),*arc,(0,-.18,.162)],.012)
        disc(trim,0,-.18,.15,.015,.036)
        if i == 3:
            for j in range(18):
                pipe(steel,arc[j],Vector(arc[j]).lerp(Vector(arc[j+1]),.35),.014,n=8)
        if i == 5:
            for k in (-1,1):
                disc(mat,k*.062,0,0,.016,.058)
                pipe(bone,(k*.062,-.022,.059),(k*.062,.022,.059),.007)
    end()

for i,mat in enumerate((brass,coal,chrome,walnut)):
    start(("bar","matte","knurl","wood")[i])
    for sign in (-1,1):
        disc(mat,sign*.08,0,0,.009,.031)
    if i < 2:
        box(mat,(0,0,.032),(.176,.014,.014),.005)
    else:
        pipe(mat,(-.096,0,.03),(.096,0,.03),.011)
        for k in range(-3,4):
            pipe(brass,(k*.02-.001,0,.03),(k*.02+.001,0,.03),.0115)
    end()

for i,mat in enumerate((oak,walnut,coal)):
    start(("nord","bistro","loft")[i])
    if i == 1:
        spin(walnut,[(.28,0),(.28,.028),(.14,.068),(.12,.65),(.27,.7)],n=40)
        for j in range(32):
            a = j*tau/32
            pipe(oak,(.14*cos(a),.14*sin(a),.066),(.12*cos(a),.12*sin(a),.69),.007,n=6)
        skin(bone,[[(.5*cos(tau*j/48),.375*sin(tau*j/48),z) for j in range(48)] for z in (.7,.75)],smooth=False)
    else:
        for sign in (-1,1):
            for side in (-1,1):
                pipe(mat,(sign*.438,side*.31,0),(sign*(.36 if i == 0 else .405),side*.245,.708),.023,.035)
            if i == 2:
                box(mat,(sign*.437,0,.02),(.055,.66,.04))
        box(walnut if i else oak,(0,0,.725),(1,.75,.05),.023)
        box(mat,(0,0,.685),(.84,.57,.03))
    end()
    start(("cafe","velvet","wire")[i])
    for sign in (-1,1):
        for side in (-1,1):
            pipe(mat,(sign*.148,side*.148,.008),(sign*.102,side*.102,.69),.012,.019)
            disc(coal,sign*.148,side*.148,0,.013,.01)
        pipe(brass,(-.13,sign*.13,.26),(.13,sign*.13,.26),.009)
        pipe(mat,(sign*.13,-.13,.26),(sign*.13,.13,.26),.009)
    if i == 2:
        box(sage,(0,0,.712),(.375,.35,.076),.035)
    else:
        spin(mat,[(.151,.658),(.184,.674),(.19,.689)])
        spin(linen if i else oak,[(.183,.685),(.196,.699),(.196,.732),(.18,.749),(.14,.75)])
    end()

for i,mat in enumerate((coal,brass,clay)):
    start(("dome","opal","flute")[i])
    disc(mat,0,0,-.025,.061,.025)
    disc(coal,0,0,-.197,.004,.173)
    disc(brass,0,0,-.222,.023,.052)
    if i == 1:
        ball(bone,(0,0,-.298),(.097,.097,.099))
    else:
        spin(mat,[(.131,-.354),(.135,-.346),(.124,-.297),(.079,-.24),(.032,-.218)] if i == 0
             else [(.093,-.35),(.093,-.345),(.048,-.221),(.028,-.212)])
        if i == 2:
            for j in range(26):
                a = j*tau/26
                pipe(mat,(.092*cos(a),.092*sin(a),-.35),(.048*cos(a),.048*sin(a),-.219),.004,n=6)
        disc(led,0,0,-.36,.082,.012)
    end()


def cup(x,y,z):
    spin(bone,[(.03,z),(.036,z+.01),(.041,z+.063),(.037,z+.064),(.035,z+.054)],x,y)
    disc(walnut,x,y,z+.055,.034,.002)
    ball(bone,(x+.04,y,z+.035),(.013,.008,.014))


def dial(x,y,z,r=.017):
    pipe(chrome,(x,y,z),(x,y-.016,z),r)
    pipe(coal,(x,y-.016,z),(x,y-.019,z),r*.79)
    box(led,(x,y-.02,z+r*.44),(.002,.002,r*.4))


start("espresso")
box(coal,(0,.054,.155),(.236,.161,.31),.024)
box(steel,(0,0,.021),(.236,.3,.042),.016)
for j in range(-6,7):
    box(coal,(j*.015,-.081,.043),(.007,.10,.003))
box(sage,(0,-.06,.251),(.24,.175,.125),.023)
box(chrome,(0,-.146,.25),(.212,.007,.067))
for x in (-.072,.072):
    dial(x,-.151,.25,.023)
pipe(bone,(0,-.15,.25),(0,-.16,.25),.023)
pipe(glass,(0,-.16,.25),(.01,-.161,.26),.0015)
disc(coal,0,-.088,.159,.042,.031)
pipe(walnut,(.02,-.093,.172),(.125,-.141,.172),.012)
pipe(steel,(-.085,-.057,.19),(-.093,-.094,.081),.005)
cup(0,-.087,.044)
end()

start("kettle")
disc(coal,0,0,0,.094,.022)
spin(bone,[(.087,.021),(.094,.032),(.096,.065),(.082,.187),(.065,.208)])
disc(brass,0,0,.208,.068,.008)
ball(walnut,(0,0,.224),(.021,.021,.013))
tube(walnut,[(.069,0,.17),(.126,0,.18),(.151,0,.16),(.148,0,.077),(.087,0,.051)],.013)
tube(brass,[(-.064,0,.061),(-.107,0,.086),(-.126,0,.177),(-.155,0,.199)],.011)
end()

start("toaster")
box(coal,(0,0,.016),(.257,.147,.03),.014)
box(clay,(0,0,.104),(.282,.168,.165),.041)
for y in (-.033,.033):
    box(chrome,(0,y,.186),(.209,.042,.008))
    box(coal,(0,y,.19),(.198,.031,.006))
    box(oak,(0,y,.199),(.154,.019,.054),.009)
dial(.075,-.084,.08,.02)
for x in (-.088,-.065,-.042):
    dial(x,-.084,.079,.007)
end()

start("mixer")
box(sage,(0,0,.028),(.288,.188,.056),.026)
box(sage,(.093,0,.149),(.094,.136,.24),.04)
box(sage,(-.009,0,.269),(.316,.164,.112),.052)
box(chrome,(-.013,0,.263),(.314,.166,.016))
disc(chrome,-.057,0,.133,.01,.09)
spin(steel,[(.049,.055),(.085,.104),(.091,.183),(.087,.187),(.081,.178),(.055,.097)],-.052)
dial(.065,-.085,.269)
end()

start("blender")
spin(coal,[(.084,0),(.087,.016),(.079,.104),(.067,.118)])
dial(0,-.081,.061,.028)
disc(steel,0,0,.118,.068,.028)
disc(sage,0,0,.146,.064,.208,.086)
for j in range(8):
    a = j*tau/8
    pipe(bone,(.064*cos(a),.064*sin(a),.146),(.086*cos(a),.086*sin(a),.355),.002)
disc(coal,0,0,.354,.09,.021)
disc(chrome,0,0,.375,.039,.013)
tube(coal,[(.074,0,.309),(.116,0,.306),(.116,0,.198),(.062,0,.191)],.009)
end()

for name,mat in (("airfryer",coal),("cooker",bone)):
    start(name)
    box(mat,(0,0,.154),(.269,.265,.308),.051)
    box(glass,(0,-.131,.234),(.214,.012,.084),.005)
    for j in range(-2,3):
        box(led,(j*.022,-.138,.234),(.011,.001,.004))
    if name == "airfryer":
        box(steel,(0,-.131,.099),(.197,.021,.151))
        box(coal,(0,-.146,.098),(.186,.016,.143))
        box(walnut,(0,-.16,.103),(.034,.048,.116),.01)
    else:
        disc(coal,0,0,.306,.123,.015)
        disc(steel,0,0,.321,.112,.019,.089)
        box(coal,(0,0,.357),(.116,.034,.036))
    end()

start("grinder")
box(coal,(0,0,.016),(.157,.21,.032))
box(steel,(0,.037,.149),(.139,.116,.249),.019)
disc(coal,0,0,.238,.084,.045)
disc(walnut,0,0,.283,.05,.081,.084)
disc(brass,0,0,.364,.085,.01)
disc(steel,0,-.055,.032,.049,.118,.054)
dial(0,-.075,.222)
end()

start("juicer")
disc(sage,0,0,0,.087,.129)
disc(steel,0,0,.129,.104,.031)
spin(bone,[(.102,.16),(.095,.169),(.046,.172),(.034,.218),(.008,.235)])
dial(0,-.085,.069,.019)
end()

start("filter")
disc(bone,0,0,0,.081,.225,.094)
disc(sage,0,0,.225,.097,.027)
tube(sage,[(.08,0,.205),(.135,0,.205),(.135,0,.066),(.073,0,.063)],.012)
pipe(bone,(-.058,0,.192),(-.121,0,.237),.039,.018)
end()

start("scale")
box(sage,(0,0,.026),(.21,.205,.052),.02)
box(glass,(0,-.102,.026),(.083,.006,.027))
disc(chrome,0,0,.051,.089,.022)
spin(steel,[(.055,.073),(.116,.127),(.118,.136),(.11,.137),(.055,.083)])
end()

start("grill")
for z,mat in ((.048,coal),(.104,steel)):
    box(mat,(0,0,z),(.31,.225,.065),.023)
for x in (-.13,.13):
    pipe(coal,(x,0,.114),(x,-.159,.128),.01)
pipe(walnut,(-.136,-.159,.128),(.136,-.159,.128),.014)
dial(0,-.115,.046)
end()

start("herbs")
spin(clay,[(.056,0),(.072,.127),(.076,.13),(.076,.143),(.069,.144)])
disc(walnut,0,0,.141,.068,.003)
for i in range(14):
    a = i*2.399
    x,y,z = .079*cos(a),.079*sin(a),.211+.029*(i%5)
    pipe(pine,(0,0,.14),(x,y,z),.002,n=6)
    ball(sage if i%3 else pine,(x,y,z),(.058,.026,.008),a)
    ball(pine if i%3 else sage,(x*.58,y*.58,z-.035),(.037,.018,.006),a+1.3)
end()

start("fruit")
spin(bone,[(.055,0),(.096,.018),(.147,.095),(.141,.097),(.091,.03)])
for i in range(6):
    ball(lemon if i%2 else sage,(.078*cos(i*pi/3),.078*sin(i*pi/3),.092),(.041,.041,.045))
ball(clay,(0,0,.124),(.052,.051,.055))
end()

start("boards")
for x,y,z,mat in ((-.039,.048,.303,walnut),(.043,.018,.227,oak)):
    box(mat,(x,y,z/2),(.171,.024,z),.011)
    box(mat,(x,y,z+.032),(.051,.022,.083),.01)
    pipe(coal,(x,y-.013,z+.049),(x,y+.013,z+.049),.008)
for x,h in ((-.076,.156),(.036,.11)):
    spin(bone,[(.04,0),(.046,.007),(.046,h),(.04,h+.01)],x,-.062)
    disc(oak,x,-.062,h+.01,.045,.012)
end()

bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=str(ROOT/"images/kitchen-models.glb"), export_format="GLB",
                          export_texcoords=False, export_yup=True, export_cameras=False)

# Contact sheet in camera space; model origins remain untouched in the GLB.
cam = bpy.data.objects.new("Catalogue", bpy.data.cameras.new("Catalogue"))
scene.collection.objects.link(cam)
scene.camera = cam
cam.data.type = "ORTHO"
cam.data.ortho_scale = 8
rotation = Vector((-.46,1,-.63)).to_track_quat("-Z","Y")
cam.rotation_euler = rotation.to_euler()
cam.location = rotation @ Vector((0,0,14))
for i,obj in enumerate(models):
    corners = [rotation.inverted() @ Vector(p) for p in obj.bound_box]
    scale = .89/max(max(p[j] for p in corners)-min(p[j] for p in corners) for j in (0,1))
    obj.scale = (scale,)*3
    obj.location = rotation @ Vector((i%8-3.5,2-i//8,0))-sum(map(Vector,obj.bound_box),Vector())*scale/8
scene.world = bpy.data.worlds.new("Studio")
scene.world.color = (.42,.42,.42)
for pos,energy,size in [((-3,-5,7),980,5),((5,2,4),670,4),((2,-5,1),220,3)]:
    light = bpy.data.lights.new("Softbox", "AREA")
    light.energy,light.size = energy,size
    obj = bpy.data.objects.new("Softbox",light)
    scene.collection.objects.link(obj)
    obj.location = pos
    obj.rotation_euler = (-Vector(pos)).to_track_quat("-Z","Y").to_euler()
scene.render.engine = "CYCLES"
scene.cycles.samples = 8
scene.cycles.use_denoising = True
scene.render.film_transparent = True
scene.render.resolution_x, scene.render.resolution_y = 1600,1000
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.quality = 94
scene.render.filepath = str(ROOT/"images/kitchen-models.webp")
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(Path.cwd()/"kitchen-models.blend"), compress=True)
print("Models:", [m.name for m in models])
if "--render" in sys.argv:
    bpy.ops.render.render(write_still=True)
