# Conservatory screen

Open [the packed Blender source](fern-screen.blend). The frame, glass and fern
share one object with three material slots. Look from either side. Against a
character, the glass should tint the body and the spaces between leaves should
show it. This is a thin pane, with no refraction or layered glass.

- Keep the frame opaque. The pane uses a constant 0.29 Principled Alpha.
- The 256 px Fern image has straight alpha. Feed Color to Base Color and Alpha
  through Math → Round into Principled Alpha. Blender exports a 0.5 cutout.
- Keep the pane and foliage on different planes. Crossing translucent surfaces
  cannot reliably sort by object distance.
- Export the full scene to [binary glTF](fern-screen.glb) with tangents, UVs,
  materials and +Y up. Leave animation, cameras, lights and compression off.
  Check both game selections at high and low detail before replacing the pair.
