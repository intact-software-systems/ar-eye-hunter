import type { ObjectPart } from '../../parts/part-selection.ts';
import type { FacePoint } from '../../parts/selection-mask.ts';
import { isExposedFace } from '../block-mount.ts';
import type { Volume } from '../extrusion.ts';
import type { BlockStroke } from './block-stroke.ts';

export interface SculptPart extends Pick<ObjectPart, 'hidden' | 'blocks'> {
    readonly locked?: boolean;
}

export function exposed({ block, face }: FacePoint, visible: Volume) {
    return Number.isInteger(block) && face >= 0 && face < 6 &&
        isExposedFace(block * 6 + face, visible.cells);
}

export function wrapFaces(stroke: BlockStroke, visible: Volume, parts: readonly SculptPart[]) {
    if (stroke.tool !== 'Paint') {
        return [];
    }
    const locked = new Set(parts.flatMap((part) => part.locked ? part.blocks : []));
    const faces = new Map<number, FacePoint>();
    for (const { block, face } of stroke.hits) {
        if (exposed({ block, face }, visible) && !locked.has(block) && !stroke.lockedLayer?.(block)) {
            faces.set(block * 6 + face, { block, face });
        }
    }
    return [...faces.values()];
}
