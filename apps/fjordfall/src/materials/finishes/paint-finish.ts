import {
    palette,
    type PaintProperties,
    type SurfaceFinish
} from '../../drawing/palette.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

export function resolvePaintFinish(item: WorldObject, ink: number): SurfaceFinish {
    const effect = item.surfaceEffects?.[ink] ?? 'None';
    const glass = effect === 'None' && palette[ink - 1].material === 'Glass';
    const properties: PaintProperties = {
        gloss: 0,
        reflection: 0,
        transparency: effect === 'Water' ? 16 : glass ? 39 : 0,
        ...item.paintProperties?.[ink]
    };
    return { effect, properties };
}

export function withDrawingStyle(item: WorldObject, ink: number, style: PaintProperties['style']): WorldObject {
    const current = item.paintProperties?.[ink];
    if (current?.style === style) {
        return item;
    }
    const { paintProperties, ...plain } = item;
    const next = { ...paintProperties };
    if (style) {
        next[ink] = { ...current, style };
    }
    else if (current && 'gloss' in current) {
        const { style: removed, ...numbers } = current;
        next[ink] = numbers;
    }
    else {
        delete next[ink];
    }
    return Object.keys(next).length ? { ...plain, paintProperties: next } : plain;
}
