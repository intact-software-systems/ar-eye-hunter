import type { Point } from '../clay.ts';
import type { Stage } from '../stage.ts';

// Misses close enough to be under a fingertip can still anchor on real clay.
export function catchRim(stage: Stage, start: Point) {
    const radius = Math.min(10, stage.unit * .18);
    for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        const hit = stage.hit({ x: start.x + radius * Math.cos(angle), y: start.y + radius * Math.sin(angle) });
        if (hit && !hit.part) {
            return hit;
        }
    }
}
