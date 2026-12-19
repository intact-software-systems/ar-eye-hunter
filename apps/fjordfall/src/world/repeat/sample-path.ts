import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import type { RepeatStroke } from './repeat-creations.ts';

export function* samplePath({ mode, points, spacing, seed, radius }: RepeatStroke) {
    const first = points[0];
    if (mode === 'Scatter') {
        const random = createSeededRandom(seed);
        const center = points.at(-1)!;
        for (let i = 0; i < 256; i++) {
            const angle = 2 * Math.PI * random(), distance = radius * Math.sqrt(random());
            yield { x: center.x + Math.cos(angle) * distance, z: center.z + Math.sin(angle) * distance };
        }
        return;
    }
    yield first;
    const path = mode === 'Line' ? [first, points.at(-1)!] : points;
    let remaining = spacing;
    for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const dx = b.x - a.x, dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        if (!length) {
            continue;
        }
        while (remaining <= length + 1e-9) {
            yield { x: a.x + dx * remaining / length, z: a.z + dz * remaining / length };
            remaining += spacing;
        }
        remaining -= length;
    }
}
