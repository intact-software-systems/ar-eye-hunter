import { expect, it } from 'vitest';

import { wildernessTrail } from '../../../apps/fjordfall/src/home/trails/wilderness-trail.ts';
import { extrude } from '../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../apps/fjordfall/src/play/solo-play.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';

for (const shelter of [false, true]) {
    it(shelter ? 'lights the shelter beside the waterfall' : 'delivers a sled by following the boot tracks', () => {
        const source = extrude([' 33 ', '3443', 'B  B'], 4);
        const world = wildernessTrail('winter', source, shelter);
        expect(validateWorld(world)).toEqual([]);
        expect(world.terrain).toMatchObject({ night: true, weather: 'Clear', landscape: 'Snowlands' });
        expect(world.objects.find((o) => o.id === 'invention')?.sketch).toEqual(source);
        const prints = world.objects.filter((o) => o.name === 'Snow track');
        expect(prints.length).toBeGreaterThan(8);
        expect(prints.every((o, i) => !o.solid && !o.parts && (!i || o.x * prints[i - 1].x < 0))).toBe(true);
        const play = new SoloPlay(world);
        let frame = play.advance(0, idleInput);
        for (let tick = 0; tick < 300; tick++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1, interact: shelter && frame.prompt.includes('shelter') });
            if (frame.sounds.includes('Bell')) {
                break;
            }
        }
        expect(frame.sounds).toContain('Bell');
        expect(frame.poses.find((o) => o.id === 'traveller')?.lit).toBe(true);
    });
}

it('leaves room between tracks for the examples and full-width drawings', () => {
    const wide = extrude(['6'.repeat(64)], 16);
    for (const shelter of [true, false]) {
        for (const source of [undefined, wide]) {
            expect(validateWorld(wildernessTrail('winter', source, shelter))).toEqual([]);
        }
    }
});
