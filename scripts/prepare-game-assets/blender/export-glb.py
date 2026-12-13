"""Export the loaded Blender scene to the staged GLB requested by assets:author."""

import sys

import bpy


output, mode = sys.argv[sys.argv.index("--") + 1:]
layout = mode == "layout"
animated = mode == "animated"

if layout:
    for obj in bpy.context.scene.objects:
        reference = any(group.name.startswith("Reference only") for group in obj.users_collection)
        obj.select_set(obj.type == "EMPTY" and not reference)

result = bpy.ops.export_scene.gltf(
    filepath=output,
    export_format="GLB",
    use_selection=layout,
    export_vertex_color="ACTIVE",
    export_animations=animated,
    export_animation_mode="ACTIONS",
    export_yup=True,
    export_tangents=True,
    export_skins=animated,
    export_cameras=False,
    export_lights=False,
)
if "FINISHED" not in result:
    raise RuntimeError(f"Blender GLB export did not finish: {result}")
