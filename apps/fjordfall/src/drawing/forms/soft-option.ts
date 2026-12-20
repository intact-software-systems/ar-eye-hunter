import { exposedFaces } from '../exposed-faces.ts';
import {
    AREA,
    computeVolume,
    type Sketch,
    type Volume
} from '../extrusion.ts';
import type { SurfaceFinish } from '../palette.ts';
import type { OutlineOption } from './outline-options.ts';
import type { OutlineChoice } from './outline-volume.ts';

const spray: SurfaceFinish = { effect: 'Water', properties: { transparency: 52, gloss: 64, reflection: 15 } };

const rays: SurfaceFinish = { effect: 'Lights', properties: { transparency: 58, gloss: 28, reflection: 0 } };

export function softOption(base: Sketch, volume: Volume, choice: OutlineChoice): OutlineOption {
    const { thickness } = choice;
    const option: OutlineOption = { profile: 'Soft', base, volume, cutawayRow: undefined };
    if (!thickness) {
        return option;
    }
    // Flatten effects before assigning finishes so newly exposed edges get the same paint.
    const cells = volume.cells.slice();
    const middle = Math.floor((base.depth - 1) / 2);
    let changed = false;
    for (const [key, { kind }] of Object.entries(thickness)) {
        if (kind !== 'Spray' && kind !== 'Light rays' && kind !== 'Paper only') {
            continue;
        }
        changed = true;
        for (let z = 0; z < base.depth; z++) {
            if (z !== middle || kind === 'Paper only') {
                cells[z * AREA + Number(key)] = 0;
            }
        }
    }
    if (!changed) {
        return option;
    }
    const finishes: Record<number, SurfaceFinish> = {};
    for (const { i, face } of exposedFaces(cells)) {
        const kind = thickness[i % AREA]?.kind;
        if (kind === 'Spray' || kind === 'Light rays') {
            finishes[i * 6 + face] = kind === 'Spray' ? spray : rays;
        }
    }
    return {
        ...option,
        base: Object.keys(finishes).length ? { ...base, faceFinishes: finishes } : base,
        volume: computeVolume({ ...volume, cells })
    };
}
