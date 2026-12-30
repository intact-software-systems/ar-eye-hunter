import { expect, it } from 'vitest';

import type { Creature } from '../../../../apps/fjordfall/creature/sketchbook.ts';
import { gaitFor, Walk } from '../../../../apps/fjordfall/friend/walk.ts';

it('rests until directed and leaves the sleeping friend where it started', () => {
    const walk = new Walk();
    walk.step(2, undefined);
    expect(walk.explorer).toEqual({ x: -1.15, z: 0.65 });

    walk.go({ x: 3, z: 0.65 });
    walk.step(0.5, undefined);
    expect(walk.explorer.x).toBeCloseTo(0.15);
    expect(walk.explorer.z).toBeCloseTo(0.65);
    expect(walk.friend).toEqual({ x: 0.85, z: 0 });
});

it('stops at the edge in the requested direction even after a long frame', () => {
    const walk = new Walk();
    walk.go({ x: -6, z: 8 });
    expect(walk.destination.x).toBeCloseTo(-2.55);
    expect(walk.destination.z).toBeCloseTo(3.4);

    walk.step(10, 'bounce');
    expect(walk.explorer).toEqual(walk.destination);
    expect(Math.hypot(walk.friend.x, walk.friend.z)).toBeLessThan(4.25);
});

it('lets the awakened friend catch up and settle one unit short', () => {
    const walk = new Walk();
    walk.go({ x: -4, z: 0 });
    walk.step(2, undefined);
    walk.step(0.1, 'scurry');
    expect(walk.friend.x).toBeLessThan(0.85);
    expect(walk.friend.x).toBeGreaterThan(0);

    walk.step(5, 'scurry');
    expect(walk.friend.x).toBeCloseTo(-3);
    expect(walk.friend.z).toBeCloseTo(0);
    walk.step(1, 'waddle');
    expect(walk.friend.x).toBeCloseTo(-3);
});

it('changes gait as legs are drawn, without counting eyes or upright ears', () => {
    const outline = [{ x: -1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }];
    const body: Creature = { raw: outline, outline, colour: '#f28446', fullness: 1, parts: [] };
    const eye = { id: 'eye', colour: '#413325', radius: 0.1, points: [{ x: 0, y: 0.2, z: 0.5 }] };
    const ear = { ...eye, id: 'ear', points: [{ x: 0, y: 1, z: 0 }, { x: 0, y: 1.5, z: 0 }] };
    const legs = [-0.3, 0, 0.3].map((x) => ({
        ...eye,
        id: 'leg-' + x,
        points: [{ x, y: -0.7, z: 0 }, { x, y: -1.2, z: 0 }, { x, y: -1.5, z: 0 }]
    }));

    expect(gaitFor({ ...body, parts: [eye, ear] })).toBe('bounce');
    expect(gaitFor({ ...body, parts: [eye, ear, legs[0]] })).toBe('waddle');
    expect(gaitFor({ ...body, parts: legs.slice(0, 2) })).toBe('waddle');
    expect(gaitFor({ ...body, parts: legs })).toBe('scurry');
});
