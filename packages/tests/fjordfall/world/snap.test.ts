import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { projectedRadius } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { placementBounds } from '../../../../apps/fjordfall/src/world/geometry/placement-bounds.ts';
import { attachCreations, snapFaces, snapPlacement } from '../../../../apps/fjordfall/src/world/placement/snap.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const base = { ...createWorld('bay'), sketch: createTrout() };
const post = { ...createObject(base, 'post', { x: 0, z: 3 }), turns: 1, height: 4 };
const sign = { ...createObject(base, 'sign', { x: -7, z: 4 }), scale: .5 };
const world = { ...base, objects: [post, sign] };
const snap = { target: post, face: 'Right' as const, across: 0, along: 0 };
it('joins all six faces edge to edge after scale and rotation', () => {
    const box = placementBounds(post);
    const size = placementBounds(sign);
    expect(snapFaces).toHaveLength(6);
    for (const face of snapFaces) {
        const next = snapPlacement(world, { pending: sign }, { ...snap, face });
        if (typeof next === 'string') {
            throw Error(next);
        }
        expect(validateWorld({ ...world, objects: [post, next] })).toEqual([]);
        const placed = placementBounds(next);
        const dx = projectedRadius(box, 0) + projectedRadius(size, 0);
        const dz = projectedRadius(box, Math.PI / 2) + projectedRadius(size, Math.PI / 2);
        expect(next.x).toBeCloseTo(face === 'Left' ? -dx : face === 'Right' ? dx : 0);
        expect(next.z).toBeCloseTo(post.z + (face === 'Front' ? dz : face === 'Back' ? -dz : 0));
        if (face === 'Top') {
            expect(placed.bottom).toBeCloseTo(box.top);
        }
        else if (face === 'Bottom') {
            expect(placed.top).toBeCloseTo(box.bottom);
        }
        else {
            expect(placed.bottom + placed.top).toBeCloseTo(box.top + box.bottom);
        }
    }
});
it('aligns corresponding edge points, rejects self, buried or unavailable targets and impossible group lifts', () => {
    const next = snapPlacement(world, { pending: sign }, { ...snap, across: 1, along: -1 });
    if (typeof next === 'string') {
        throw Error(next);
    }
    expect(next.height).toBeCloseTo(post.height);
    expect(next.z + placementBounds(sign).depth / 2).toBeCloseTo(post.z + placementBounds(post).width / 2);
    expect(snapPlacement(world, { pending: post }, snap)).toMatch(/another/i);
    expect(snapPlacement(world, { pending: sign, companions: [post] }, snap)).toMatch(/another/i);
    expect(snapPlacement(world, { pending: sign }, { ...snap, target: { ...post, x: 3 } })).toMatch(/changed/i);
    expect(snapPlacement(world, { pending: post }, { ...snap, target: sign, face: 'Bottom' })).toMatch(/ground/i);
    expect(snapPlacement(world, { pending: sign, companions: [{ ...sign, id: 'high', height: 63 }] }, snap)).toMatch(/height/i);
});
it('joins complete groups under the target anchor without replacing their ids or links', () => {
    const a = { ...post, group: 'a' }, b = { ...sign, group: 'sign' };
    const objects = [a, b, { ...a, id: 'a', x: 8 }, { ...b, id: 'b', x: 12 }];
    const result = attachCreations({ ...base, objects }, b, a);
    expect(result.objects.map((o) => o.group)).toEqual(['a', 'a', 'a', 'a']);
    expect(result.objects.map((o) => o.id)).toEqual(objects.map((o) => o.id));
    expect(b.group).toBe('sign');
});

it('refuses positions outside the nine face points instead of joining separated objects', () => {
    for (const value of [-2, .4, 2, Infinity, NaN]) {
        expect(snapPlacement(world, { pending: sign }, { ...snap, across: value })).toMatch(/point/i);
        expect(snapPlacement(world, { pending: sign }, { ...snap, along: value })).toMatch(/point/i);
    }
});
