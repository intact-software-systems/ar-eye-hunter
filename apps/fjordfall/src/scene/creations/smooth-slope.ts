import { layer, row } from './surface-corners.ts';

interface Turn {
    readonly a: number;
    readonly b: number;
    readonly inwardA: number;
    readonly inwardB: number;
    readonly stepA: number;
    readonly stepB: number;
    readonly flatA: number;
    readonly flatB: number;
    readonly opposite: number;
    readonly support: number;
    readonly solid: number;
    readonly sign: number;
}

interface SlopeField {
    readonly field: Float32Array;
    readonly offsets: Uint32Array;
    readonly masks: Uint8Array;
}

const stride = [1, row, layer];
const turns = computeTurns();

export function smoothSlope(i: number, { masks, field, offsets }: SlopeField) {
    for (const turn of turns[masks[i]]) {
        // A one-cell strand has no support behind the turn.
        if (masks[i + turn.support] !== turn.solid) {
            continue;
        }
        const { a, b, stepA, stepB, flatA, flatB, opposite, sign } = turn;
        const runA = masks[i + stepA] === flatA ? 2 : 1;
        const runB = masks[i + stepB] === flatB ? 2 : 1;
        if (runA + runB > 3 || masks[i + stepA * runA] !== opposite || masks[i + stepB * runB] !== opposite) {
            continue;
        }

        const base = offsets[i];
        // Grain projection rounds to the original half-unit grid, so each
        // shift must stay strictly below a quarter cell. This also prevents flips.
        field[base + a] = sign * turn.inwardA * .245;
        field[base + b] = sign * turn.inwardB * .245;
        const normal = base + 3;
        const length = Math.hypot(field[normal + a], field[normal + b]) / Math.hypot(runA, runB);
        field[normal + a] = -turn.inwardA * runB * length;
        field[normal + b] = -turn.inwardB * runA * length;
        if (sign === 1 && runA + runB === 3) {
            // Only the crest owns the midpoint between the two turns.
            const middle = offsets[i + (runA === 2 ? stepA : stepB)];
            field[middle + a] = 0;
            field[middle + b] = 0;
            field.copyWithin(middle + 3, normal, normal + 3);
        }
        return;
    }
}

// In a section through a step, one solid quadrant forms the crest and
// three form the hollow. Include both end caps and the intervening layers.
function computeTurns() {
    const table: Turn[][] = Array.from({ length: 256 }, () => []);
    for (let a = 0; a < 3; a++) {
        const b = (a + 1) % 3;
        const depth = (a + 2) % 3;
        for (let cell = 0; cell < 8; cell++) {
            const da = cell & (1 << a) ? 1 : -1;
            const db = cell & (1 << b) ? 1 : -1;
            const stepA = da * stride[a];
            const stepB = db * stride[b];
            const inwardA = a === 1 ? -da : da;
            const inwardB = b === 1 ? -db : db;
            for (const doubled of [false, true]) {
                if (doubled && (cell & (1 << depth))) {
                    continue;
                }
                const quadrant = (i: number) => (1 << i) | (doubled ? 1 << (i ^ (1 << depth)) : 0);
                const crest = quadrant(cell);
                const flatA = crest | quadrant(cell ^ (1 << a));
                const flatB = crest | quadrant(cell ^ (1 << b));
                const hollow = flatA | flatB;
                const solid = hollow | quadrant(cell ^ (1 << a) ^ (1 << b));
                const section = { a, b, inwardA, inwardB, flatA, flatB, solid, support: stepA + stepB };
                table[crest].push({ ...section, stepA, stepB, opposite: hollow, sign: 1 });
                table[hollow].push({ ...section, stepA: -stepA, stepB: -stepB, opposite: crest, sign: -1 });
            }
        }
    }
    return table;
}
