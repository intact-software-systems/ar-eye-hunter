import { expect, it } from 'vitest';

import { createWaypoints, isDeal, toView, toWaypointAction, waypoints } from '../../src/waypoints/waypoints.ts';

const rules = createWaypoints([0, 1], () => [0, 1, 2, 3, 4, 5]);

it('awards a shared bridge once at full value and keeps personal goals hidden until arrival', () => {
    let position = rules.initial();
    expect(toView(position, null)).not.toHaveProperty('deal');
    expect(toView(position, null).goal).toBeUndefined();
    expect(toView(position, 0).goal).toBe(0);
    expect(toView(position, 1).goal).toBe(1);
    expect(rules.apply(position, 4).left).toBeDefined();
    for (const action of [1, 1, 2, 2, 4, 4]) {
        const move = rules.describe(action, position);
        expect(toWaypointAction(move)).toBe(action);
        position = rules.apply(position, action).right!;
    }
    expect(position.scores).toEqual([7, 5]);
    expect(position.projects).toEqual([2, 0, 0]);
    expect(position.travelers[0].time).toBe(1);
    expect(rules.apply(position, 4).left).toBeDefined();
    expect(toView(position, null).goals).toEqual([]);
    for (const action of [1, 1, 0, 0, 1, 1, 2, 2, 0, 0]) {
        position = rules.apply(position, action).right!;
    }
    expect(toView(position, null).goals).toEqual([0, 1]);
    expect(position.scores).toEqual([16, 8]);
    expect(position.result?.winner).toBe(0);
    expect(rules.apply(position, 0).right).toBeUndefined();
});

it('validates all six itineraries and rejects unlisted actions', () => {
    expect(isDeal([5, 4, 3, 2, 1, 0])).toBe(true);
    for (const value of [[0, 1, 2, 3, 4, 4], [0, 1, 2, 3, 4, 6], [0, 1], null]) {
        expect(isDeal(value)).toBe(false);
    }
    for (const value of [-1, 0.5, 7, '3', []]) {
        expect(waypoints.isAction(value)).toBe(false);
    }
    expect(toWaypointAction('Red · Skip')).toBeUndefined();
});
