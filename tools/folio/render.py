import sys
from pathlib import Path

import mitsuba as mi

mi.set_variant("scalar_rgb")
T = mi.ScalarTransform4f
d = Path(".film/desks")


def color(v):
    return {"type": "rgb", "value": v}


def body(rgb, roughness=0.5, metallic=0):
    return {"type": "principled", "base_color": color(rgb), "roughness": roughness, "metallic": metallic}


mats = {
    "gold": body([0.96, 0.565, 0.18], 0.214, 0.94),
    "bronze": body([0.53, 0.254, 0.053], 0.27, 0.82),
    "green": body([0.009, 0.082, 0.052], 0.44),
    "enamel": body([0.008, 0.082, 0.047], 0.188, 0.17),
    "ivory": body([0.93, 0.824, 0.69]),
    "edges": body([0.669, 0.531, 0.311]),
}


def render(kind, size, spp):
    wide = kind in ("signin", "terms")
    ratio = {"hero": 1.2, "binder": 4 / 3}.get(kind, 1.62 if wide else 1.34)
    scale = {"hero": 3.93, "binder": 5.26}.get(kind, 5.55 if wide else (4.16 if kind == "signup" else 3.88))
    scene = {
        "type": "scene",
        "integrator": {"type": "path", "max_depth": 6, "hide_emitters": True},
        "sensor": {
            "type": "orthographic",
            "to_world": T().look_at(origin=[0, -8, 13], target=[0, 0, 0.4], up=[0, 1, 0]) @ T().scale([scale, scale, 1]),
            "film": {"type": "hdrfilm", "width": size, "height": round(size / ratio), "pixel_format": "rgba", "rfilter": {"type": "tent"}},
            "sampler": {"type": "independent", "sample_count": spp},
        },
        "sky": {"type": "constant", "radiance": color([0.36, 0.342, 0.32])},
    }

    def light(key, xyz, w, h, rgb):
        scene[key] = {
            "type": "rectangle",
            "to_world": T().look_at(origin=xyz, target=[0, 0, 0], up=[0, 1, 0]) @ T().scale([w, h, 1]),
            "emitter": {"type": "area", "radiance": color(rgb)},
        }

    light("window", [-5, 2, 8], 3, 2.35, [6.8, 6.4, 5.7])
    light("strip", [5, 3, 5], 0.95, 3.4, [4.5, 4.2, 3.7])
    light("fill", [-3, -5, 2], 2, 0.52, [2.3, 2.4, 2.5])
    for f in d.glob(kind + "-*.obj"):
        key = f.stem.split("-")[1]
        m = mats.get(key) or {"type": "diffuse", "reflectance": {"type": "bitmap", "filename": str((d / (key + ".png")).resolve())}}
        scene["m" + key] = {"type": "obj", "filename": str(f.resolve()), "bsdf": m}
    result = mi.render(mi.load_dict(scene))
    frame = mi.Bitmap(result).convert(mi.Bitmap.PixelFormat.RGBA, mi.Struct.Type.UInt8, True)
    frame.write(str(d / (kind + "-final.png")))
    print(kind, flush=True)


for name in sys.argv[3:]:
    render(name, int(sys.argv[1]), int(sys.argv[2]))
