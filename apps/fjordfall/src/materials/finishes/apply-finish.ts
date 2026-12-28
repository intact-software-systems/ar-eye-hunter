import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { PaintProperties, SurfaceFinish } from '../../drawing/palette.ts';
import { withFaceFinishes } from '../face-paint.ts';
import {
    finishFields,
    resolveFaceFinish,
    type FinishArea
} from './finish-area.ts';

export type FinishChange =
    | { readonly effect: SurfaceFinish['effect']; }
    | {
        readonly field: typeof finishFields[number];
        readonly value: number;
    }
    | { readonly preset: SurfaceFinish; }
    | {
        readonly style: NonNullable<PaintProperties['style']>;
        readonly grain: PaintProperties['grain'];
    };

export function applyFinish({ item, view, addresses, issue }: FinishArea, change: FinishChange | 'reset') {
    if (issue) {
        return item.sketch;
    }
    const finishes = { ...item.sketch.faceFinishes };
    for (const address of addresses) {
        if (change === 'reset') {
            delete finishes[address];
        }
        else {
            finishes[address] = computeFinish(resolveFaceFinish(item, view, address), change);
        }
    }
    return jsonEquals(finishes, item.sketch.faceFinishes) ? item.sketch : withFaceFinishes(item.sketch, finishes);
}

export function computeFinish(current: SurfaceFinish, change: FinishChange): SurfaceFinish {
    if ('preset' in change) {
        const { effect, properties } = change.preset;
        return { effect, properties };
    }
    if ('effect' in change) {
        return { ...current, effect: change.effect };
    }
    if ('style' in change) {
        const { grain, ...base } = current.properties;
        const properties = { ...base, style: change.style };
        return { ...current, properties: change.grain ? { ...properties, grain: change.grain } : properties };
    }
    return { ...current, properties: { ...current.properties, [change.field]: change.value } };
}
