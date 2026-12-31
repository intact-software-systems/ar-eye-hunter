import { expect, it } from 'vitest';
import { idea } from '../../../../../apps/fjordfall/living-clay/assist/inspiration.ts';
import { Creation } from '../../../../../apps/fjordfall/living-clay/creation.ts';

function round() {
    return Creation.draw(Array.from({ length: 49 }, (_, i) => ({ x: Math.cos(i * Math.PI / 24), y: Math.sin(i * Math.PI / 24) })))!;
}

it('mirrors the player’s lifted ear, keeps the handmade angle and offers a different idea after accepting', () => {
    const body = round();
    const ear = { kind: 'pull' as const, from: body.front(.42, .77)!, to: { x: .66, y: 1.48, z: .23 } };
    expect(body.commit([ear])).toBe(true);
    const before = body.record;
    const suggestion = idea(body);
    expect(suggestion.name).toBe('another ear');
    const preview = body.preview(suggestion.edits)!;
    const mirror = { ...ear.to, x: -.66 };
    expect(preview.sample(mirror)).toBeGreaterThan(0);
    expect(body.volume.sample(mirror)).toBeLessThan(0);
    expect(body.record).toEqual(before);
    expect(body.commit(suggestion.edits)).toBe(true);
    expect(idea(body).name).toBe('wings');
    expect(body.undo()).toBe(true);
    expect(body.record).toEqual(before);
});

it('offers one opposite wing and then a marking instead of adding duplicate wings', () => {
    const body = round();
    const wings = idea(body);
    expect(wings.name).toBe('wings');
    expect(body.commit([wings.edits[0]])).toBe(true);
    const pair = idea(body);
    expect(pair.name).toBe('another wing');
    expect(body.commit(pair.edits)).toBe(true);
    expect(body.canFly).toBe(true);
    const spots = idea(body);
    expect(spots.name).toBe('spots');
    expect(body.commit(spots.edits)).toBe(true);
    expect(body.ink.length).toBeGreaterThan(2);
    expect(idea(body).name).not.toBe('spots');
});

it('mirrors pigment onto the surface instead of drawing in midair', () => {
    const body = round();
    const points = [body.front(.5, .25)!, body.front(.6, .27)!];
    body.commit([{ kind: 'paint', points }]);
    const match = idea(body);
    expect(match.name).toBe('matching paint');
    expect(body.commit(match.edits)).toBe(true);
    expect(body.ink.at(-1)?.x).toBeCloseTo(-.6);
    expect(idea(body).name).toBe('wings');
});
