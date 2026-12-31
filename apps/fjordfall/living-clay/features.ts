import { Vector3 } from 'three';
import type { ClayVolume } from './clay-volume.ts';
import type { Edit } from './creation.ts';
export function pigment(edits: Edit[][]) {
    const marks: Vector3[] = [];
    for (const group of edits) {
        for (const edit of group) {
            if (edit.kind === 'paint') {
                for (const p of edit.points) {
                    marks.push(new Vector3().copy(p));
                }
            }
            else if (edit.kind !== 'pull') {
                const motion = new Vector3().subVectors(edit.to, edit.from);
                for (const p of marks) {
                    const weight = Math.max(
                        0,
                        1 - p.distanceToSquared(edit.from) / (edit.kind === 'press' ? .35 ** 2 : .25)
                    );
                    p.addScaledVector(motion, weight * weight);
                }
            }
        }
    }
    return marks;
}

export function wings(volume: ClayVolume) {
    const pair: Edit[] = [];
    for (const sign of [-1, 1]) {
        const count = pair.length;
        for (const y of [.12, 0, -.15, .32, -.32, .5, -.5, .7, -.7, .84, -.84]) {
            for (let i = 15; i >= 0; i--) {
                const from = { x: sign * i / 16, y, z: 0 };
                if (volume.sample(from) >= 0) {
                    pair.push({ kind: 'pull', from, to: { x: sign * 1.6, y: y + .42, z: 0 } });
                    break;
                }
            }
            if (pair.length > count) {
                break;
            }
        }
        if (pair.length === count) {
            return [];
        }
    }
    return pair;
}

export function canFly(volume: ClayVolume, edits: Edit[][]) {
    return [-1, 1].every((sign) =>
        edits.some((group) =>
            group.some((edit) =>
                edit.kind === 'pull' && edit.to.x * sign > 1.18 && (edit.to.x - edit.from.x) * sign > .3 &&
                volume.sample(edit.to) > 0
            )
        )
    );
}

// Bucket the brush footprint once per stroke preview. Each mesh vertex then
// needs only the marks in its cell, even on a heavily painted friend.
export function paintMask(ink: readonly Vector3[]) {
    const squared = .011;
    if (ink.length < 32) {
        return (point: Vector3) => ink.some((mark) => point.distanceToSquared(mark) < squared);
    }
    const radius = Math.sqrt(squared);
    const cell = (v: number) => Math.floor(v / (2 * radius));
    const buckets = new Map<number, Vector3[]>();
    // A four-unit volume spans fewer than 32 cells on each axis.
    const key = (x: number, y: number, z: number) => x + 32 * (y + 32 * z);
    for (const mark of ink) {
        for (let x = cell(mark.x - radius); x <= cell(mark.x + radius); x++) {
            for (let y = cell(mark.y - radius); y <= cell(mark.y + radius); y++) {
                for (let z = cell(mark.z - radius); z <= cell(mark.z + radius); z++) {
                    const id = key(x, y, z);
                    const marks = buckets.get(id);
                    if (marks) {
                        marks.push(mark);
                    }
                    else {
                        buckets.set(id, [mark]);
                    }
                }
            }
        }
    }
    return (p: Vector3) =>
        buckets.get(key(cell(p.x), cell(p.y), cell(p.z)))?.some((mark) => p.distanceToSquared(mark) < squared) ?? false;
}
