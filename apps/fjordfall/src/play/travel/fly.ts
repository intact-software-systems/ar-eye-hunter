import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import { COVE_GROUND } from '../../world/cove.ts';
import type { PlayFrame, PlayInput } from '../solo-play.ts';

function clamp(value: number, low: number, high: number) {
    return Math.max(low, Math.min(high, value));
}

interface FlightInput {
    readonly camera: PlayFrame['camera'];
    readonly input: PlayInput;
    readonly seconds: number;
    readonly terrain?: Terrain;
}
export function fly({ camera, input, seconds, terrain }: FlightInput) {
    const yaw = camera.yaw - input.lookX;
    const pitch = clamp(camera.pitch - input.lookY, -1.55, 1.55);
    const { move, strafe, lift = 0 } = input;
    const distance = 10 * Math.min(.1, seconds) / Math.max(1, Math.hypot(move, strafe, lift));
    const edge = terrain ? terrain.size / 2 - .25 : COVE_GROUND[0].maxX;
    const x = clamp(camera.x + distance * (strafe * Math.cos(yaw) - move * Math.sin(yaw)), -edge, edge);
    const z = clamp(
        camera.z - distance * (move * Math.cos(yaw) + strafe * Math.sin(yaw)),
        terrain ? -edge : COVE_GROUND[2].minZ,
        edge
    );
    const surface = terrain ? groundLevel(terrain, { x, z }) : 0;
    let floor = surface;
    if (terrain) {
        const column = { x: Math.floor(x), z: Math.floor(z) };
        while (floor > -256 && terrainCell(terrain, { ...column, y: floor - 1 }) === 'Water') {
            floor--;
        }
        if (floor === -256) {
            floor = 0;
        }
    }
    const y = clamp(camera.y + distance * lift, floor + .25, 300);
    return { camera: { x, y, z, yaw, pitch }, depth: Math.max(0, surface - y) };
}
