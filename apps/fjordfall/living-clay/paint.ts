import type { Vector3 } from 'three';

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
