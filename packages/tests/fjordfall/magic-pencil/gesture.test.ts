import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { Grab } from '../../../../apps/fjordfall/magic-pencil/grab.ts';
const start = { x: 30, y: 40 };
const origin = { x: 0, y: .1, z: .6 };
const surface = {
    hit: ({ x }: { x: number; }) => x > 0 ? new Vector3(x / 100, .1, .6) : undefined,
    drag: (x: number, y: number) => new Vector3(x / 100, -y / 100, 0)
};
it('paints across a small slip then locks pull when leaving the rim', () => {
    const grab = new Grab(start, origin);
    expect(grab.move({ x: 2, y: 40 }, surface).kind).toBe('paint');
    expect(grab.move({ x: -4, y: 40 }, surface).kind).toBe('paint');
    expect(grab.move({ x: -27, y: 40 }, surface).kind).toBe('pull');
    expect(grab.move(start, surface).kind).toBe('pull');
});
it('holding before moving presses then bends', () => {
    const grab = new Grab(start, origin);
    grab.held = true;
    expect(grab.move(start, surface).kind).toBe('press');
    expect(grab.move({ x: 90, y: 41 }, surface).kind).toBe('bend');
});
