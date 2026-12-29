import type { GroundPoint } from '../world/fjord-world.ts';
import type { Terrain } from './landscapes.ts';

// The same patch of sea carries nearby swimmers together, independent of draw order.
export function waterCurrent(terrain: Terrain, point: GroundPoint, seconds: number) {
    if (terrain.landscape !== 'Archipelago' && terrain.landscape !== 'Fjordfall') {
        return;
    }
    const tide = seconds * .16 + terrain.seed * .03;
    const direction = tide + .45 * Math.sin(point.x * .11) + .32 * Math.cos(point.z * .14);
    const speed = terrain.weather === 'Rain' ? .28 : .15;
    return { x: Math.cos(direction) * speed, z: Math.sin(direction) * speed };
}
