# Fjord landmarks

Isolate one piece at a time beneath `fjord-landmarks` in the Blender
Outliner. For a working mill or turbine, also show its rotor. Every
object has identity transforms. The game places each piece separately,
so their centres overlap in the source. One unit is one metre. In glTF
+Y points up and +Z faces the player. Blender uses +Z up and −Y forward.

| Mesh                    | Placement and drawing ideas                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| Cabin                   | Timber gable faces +Z. A sign fits over the teal door.                                            |
| Waterfall               | Three rocky steps descend towards +Z. Set the lowest foam at water level.                         |
| Bridge                  | Orange rails run along X. The span is 6.03 m.                                                     |
| Boathouse               | Face the wide blue gates towards the water. Add a badge to one leaf.                              |
| Jetty                   | Extend 4.4 m along Z. The deck sits 0.74 m above the pile bases.                                  |
| Mooring                 | Set a rope-wrapped post beside a jetty. Its cap is 1.32 m high.                                   |
| Lighthouse              | Put a flag above the striped tower’s 7.8 m finial.                                                |
| Crossing                | Stone deck spans 5.1 m on X. The walking surface sits 1.46 m above the footings.                  |
| Cairn                   | Stack a trail symbol above the gold stone.                                                        |
| Heather                 | Group violet shrubs along a path. Allow about 1.15 m per clump.                                   |
| Trail                   | Lay stones along Z. The marker at the −Z end takes a direction sign.                              |
| FrostPine               | Snow-tipped crown stands 2.6 m high with a 1.56 m spread.                                         |
| Lantern                 | Hang a sign beneath the crossbeam to the left of the light.                                       |
| SnowCabin               | Snow-covered gable faces +Z. Keep the chimney clear.                                              |
| IceEdge                 | Repeat along X. Vary the yaw at bends in the shore.                                               |
| Fence                   | Repeat every 3 m along X. Attach a plaque between posts.                                          |
| Barn                    | The cross-braced gate faces +Z. Leave the cupola visible.                                         |
| Windmill, WindmillRotor | Keep a 2.81 m radius around the axle clear for the canvas sails.                                  |
| Cloud                   | Place banks in the air with their broad faces towards +Z.                                         |
| Ruin                    | Suspend in the air. The platform sits 2.32 m above the lowest rock. Hang a crest from the lintel. |
| Turbine, TurbineRotor   | Allow 3 m around the axle for the three blades.                                                   |
| Stream                  | Hang the lip at the edge of a floating island, 5.45 m above the lowest droplet.                   |

Both rotors are in their assembled positions. Rotate each about its
local +Z axis through the following glTF coordinates. Use the same scale
for both parts of each assembly.

| Rotor         | Axle in metres |
| ------------- | -------------- |
| WindmillRotor | (0, 4.2, 1.35) |
| TurbineRotor  | (0, 5.2, 0.6)  |

Paint the active vertex colours. Keep the single opaque, two-sided white
material, mesh names and root name. The turbine uses thin blades. Keep
both sides visible. For a source change, update the revision and bounds
in [asset.json](asset.json), then run `npm run assets:author -- export fjord-landmarks`
and `npm run assets:author -- check fjord-landmarks`. Select full detail
to preserve the individual pieces.
