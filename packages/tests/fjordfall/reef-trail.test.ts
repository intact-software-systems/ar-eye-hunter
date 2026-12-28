import { expect, it } from 'vitest';
import { diveReef, reefTrail } from '../../../apps/fjordfall/src/home/trails/reef.ts';
import { extrude } from '../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../apps/fjordfall/src/play/solo-play.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';
for (const shelter of [false, true]) {
    it(shelter ? 'carries a shelter to guide the shoal' : 'sends a swimmer through the reef and reaches dry ground', () => {
        const world = reefTrail('reef', undefined, shelter);
        expect(validateWorld(world)).toEqual([]);
        const play = new SoloPlay(world);
        let frame = play.advance(0, idleInput);
        const fish = () => frame.poses.filter((p) => p.id.startsWith('fish') && p.animations.length);
        expect(fish()).toHaveLength(0);
        let count = 0;
        for (let i = 0; i < 600 && frame.camera.z > -8; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1, interact: !shelter && frame.prompt.includes('swimmer') });
            count = Math.max(count, fish().length);
        }
        expect(count).toBe(3);
        expect(frame.camera.z).toBeLessThanOrEqual(-8);
        expect(frame.camera.y).toBeGreaterThan(1);
    });
}

it('makes room for a full-width drawing between coral heads', () => {
    const source = extrude(['2'.repeat(64)], 16);
    for (const shelter of [true, false]) {
        expect(validateWorld(reefTrail('reef', source, shelter))).toEqual([]);
    }
});

it('dives below the shoal in the painted swimmer and returns to the dry bank', () => {
    const source = extrude(['   33 ', '222223', ' 1122 '], 4);
    const world = diveReef('dive', source);
    expect(validateWorld(world)).toEqual([]);
    const swimmer = world.objects.findLast((item) => item.swim)!;
    expect(swimmer.id).toBe('invention');
    expect(swimmer.sketch).toEqual(source);
    const play = new SoloPlay(world);
    const start = play.advance(0, idleInput);
    expect(start.camera.z).toBeGreaterThanOrEqual(7);
    const view = { id: swimmer.id, mode: 'Become' as const };
    let frame = start;
    for (let i = 0; i < 210; i++) {
        frame = play.advance(1 / 60, { ...idleInput, lift: -1, aspect: 390 / 844 }, view);
    }
    expect(frame.camera.y).toBeLessThan(0);
    expect(frame.poses.find((item) => item.id === swimmer.id)!.y).toBeLessThan(-3);
    expect(frame.poses.filter((item) => item.id.startsWith('fish') && item.y < 0)).toHaveLength(3);
    expect(play.advance(1 / 60, idleInput).camera).toEqual(start.camera);
});
it('reserves diving clearance for a full-size swimmer', () => {
    const source = extrude(Array(64).fill('2'.repeat(64)), 16);
    expect(validateWorld(diveReef('reef', source))).toEqual([]);
});
