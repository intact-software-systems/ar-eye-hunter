import { computeDrawingMix, drawingParts, type DrawingMix } from './compute-drawing-ideas.ts';

const slots = ['top', 'sides', 'feet'] as const;
const empty: DrawingMix = { top: 'None', sides: 'None', feet: 'None' };

export function surpriseMix(grid: readonly number[], current?: DrawingMix): DrawingMix | undefined {
    let mix: DrawingMix | undefined;
    for (const slot of slots) {
        const options = drawingParts[slot].filter((name) => name !== 'None' && name !== current?.[slot]);
        const start = Math.floor(Math.random() * options.length);
        for (let i = 0; i < options.length; i++) {
            const trial: DrawingMix = { ...mix ?? empty, [slot]: options[(start + i) % options.length] };
            if (computeDrawingMix(grid, trial)) {
                mix = trial;
                break;
            }
        }
    }
    if (mix || !current) {
        return mix;
    }
    // If every fitting part is already in use, try keeping just one.
    const occupied = slots.filter((slot) => current[slot] !== 'None');
    if (occupied.length > 1) {
        for (const slot of occupied) {
            const subset = { ...empty, [slot]: current[slot] };
            if (computeDrawingMix(grid, subset)) {
                return subset;
            }
        }
    }
}
