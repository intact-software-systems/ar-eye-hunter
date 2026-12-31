import { expect, it } from 'vitest';

import { Voyage } from '../../../../apps/fjordfall/living-clay/voyage.ts';

function expectOnIsland(trip: Voyage, center: number) {
    expect(trip.moving).toBe(false);
    expect(trip.height).toBe(0);
    expect(trip.away).toBe(center > 0);
    for (const position of [trip.explorer, trip.friend]) {
        expect(Math.hypot(position.x - center, position.z)).toBeLessThanOrEqual(3.5);
    }
}

it('keeps walking on land even when the tap is across the channel', () => {
    const trip = new Voyage();
    expectOnIsland(trip, -5);
    expect(trip.walk(NaN, 0)).toBe(false);
    expect(trip.walk(5, 10)).toBe(true);
    trip.step(5);
    expectOnIsland(trip, -5);
    expect(trip.explorer.z).toBeGreaterThan(1);
    expect(Voyage.restore(trip.record)?.explorer).toEqual(trip.explorer);
    expect(trip.cross(false)).toBe(false);
});

it('flies together, discovers only on landing and keeps the flower after returning', () => {
    const trip = new Voyage();
    expect(trip.cross(true)).toBe(true);
    expect(trip.walk(-5, 2)).toBe(false);
    expect(trip.cross(true)).toBe(false);
    trip.step(1);
    expect(trip.flying).toBe(true);
    expect(trip.height).toBeGreaterThan(0);
    expect(trip.discovered).toBe(false);
    expectOnIsland(Voyage.restore(trip.record)!, -5);
    trip.step(5);
    expectOnIsland(trip, 5);
    expect(trip.discovered).toBe(true);
    const saved = Voyage.restore(JSON.parse(JSON.stringify(trip.record)))!;
    expectOnIsland(saved, 5);
    expect(saved.cross(true)).toBe(true);
    saved.step(5);
    expectOnIsland(saved, -5);
    expect(saved.discovered).toBe(true);
});

it('recovers from wing loss in flight and on the far island', () => {
    const trip = new Voyage();
    trip.cross(true);
    trip.step(1);
    trip.reconcile(false);
    expectOnIsland(trip, -5);
    expect(trip.flying).toBe(false);
    trip.cross(true);
    trip.step(5);
    trip.reconcile(false);
    expectOnIsland(trip, -5);
    expect(trip.discovered).toBe(true);
});

it('requires three stepping stones and restores the order of undo across a bridge build', () => {
    const trip = new Voyage();
    trip.build('stone');
    trip.build('stone');
    expect(trip.cross(false)).toBe(false);
    expect(trip.build('stone')).toBe(true);
    expect(trip.build('stone')).toBe(false);
    expect(trip.cross(false)).toBe(true);
    trip.step(1);
    expect(trip.height).toBeGreaterThan(0);
    expect(trip.flying).toBe(false);
    trip.step(5);
    expectOnIsland(trip, 5);
    expect(trip.build('bridge')).toBe(true);
    expect(trip.build('bridge')).toBe(false);
    const saved = Voyage.restore(trip.record)!;
    expect(saved.undo()).toBe(true);
    expect(saved.bridge).toBe(false);
    expectOnIsland(saved, 5);
    expect(saved.undo()).toBe(true);
    expect(saved.stones).toBe(2);
    expectOnIsland(saved, -5);
});

it('walks a bridge from the edge of the meadow and rescues both if it vanishes mid-crossing', () => {
    const trip = new Voyage();
    trip.walk(-5, 4);
    trip.step(5);
    trip.build('bridge');
    expect(trip.cross(false)).toBe(true);
    trip.step(1);
    for (const position of [trip.explorer, trip.friend]) {
        expect(Math.abs(position.x)).toBeLessThan(1.5);
        expect(Math.abs(position.z)).toBeLessThan(.67);
    }
    expect(trip.undo()).toBe(true);
    expectOnIsland(trip, -5);
    expect(trip.undo()).toBe(false);
});

it('rejects malformed records, impossible builds and water positions', () => {
    const record = new Voyage().record;
    expect(Voyage.restore(null)).toBeUndefined();
    expect(Voyage.restore({ ...record, builds: ['bridge', 'bridge'] })).toBeUndefined();
    expect(Voyage.restore({ ...record, builds: ['boat'] })).toBeUndefined();
    expect(Voyage.restore({ ...record, x: 0 })).toBeUndefined();
    expect(Voyage.restore({ ...record, z: Infinity })).toBeUndefined();
    expect(Voyage.restore({ ...record, discovered: 'yes' })).toBeUndefined();
});
