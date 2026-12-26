import { expect, it } from 'vitest';

import { forestTrail } from '../../../apps/fjordfall/src/home/trails/forest-trail.ts';
import { millTrail } from '../../../apps/fjordfall/src/home/trails/mill-trail.ts';
import { extrude } from '../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../apps/fjordfall/src/play/solo-play.ts';
import { validateWorld } from '../../../apps/fjordfall/src/world/world-file.ts';

for (const motor of [false, true]) {
    it(motor ? 'runs the wheel from a motor' : 'takes water from the stream to the wheel', () => {
        const source = motor ? extrude(['123', ' 3 '], 3) : extrude(['6 6', '666'], 1);
        const world = millTrail('mill', source, motor);
        expect(validateWorld(world)).toEqual([]);
        expect(world.objects.find((o) => o.id === 'invention')?.sketch).toEqual(source);
        const play = new SoloPlay(world);
        let frame = play.advance(0, idleInput);
        expect(frame.poses.find((p) => p.id === 'wheel')?.animations).toEqual([]);
        const sounds: string[] = [];
        for (let n = 0; n < 180; n++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1, interact: motor && frame.prompt.includes('motor') });
            sounds.push(...frame.sounds);
        }
        expect(sounds).toContain('Bell');
        expect(frame.poses.find((p) => p.id === 'wheel')?.animations.map((a) => a.id)).toEqual(['paddles']);
        expect(frame.poses.find((p) => p.id === 'invention')?.animations.length).toBe(motor ? 1 : 0);
    });
}

for (const traveller of [false, true]) {
    it(traveller ? 'walks the tiny traveller through a root arch' : 'lights the way into the den and walks back out', () => {
        const world = forestTrail('forest', undefined, traveller);
        expect(validateWorld(world)).toEqual([]);
        const play = new SoloPlay(world);
        let frame = play.advance(0, idleInput);
        let lit = false;
        for (let i = 0; i < 360 && frame.camera.z > -4; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1 });
            lit ||= !!frame.poses.find((p) => p.id === 'invention')?.lit;
        }
        expect(lit).toBe(!traveller);
        expect(frame.camera.z).toBeLessThanOrEqual(-4);
        expect(frame.camera.y).toBeLessThan(2);
        for (let i = 0; i < 360 && frame.camera.z < 9; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move: -1 });
        }
        expect(frame.camera.z).toBeGreaterThanOrEqual(9);
    });
}

it('keeps the mill visible beside a wide motor', () => {
    const source = extrude(Array(32).fill('2'.repeat(48)), 5);
    const world = millTrail('mill', source, true);
    expect(validateWorld(world)).toEqual([]);
    const motor = world.objects.find((o) => o.id === 'invention')!;
    expect(motor.x + 1.2).toBeLessThanOrEqual(0);
    const play = new SoloPlay(world);
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 90 && !frame.prompt; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1, aspect: 390 / 844 });
    }
    expect(frame.prompt).toContain('motor');
});

it('makes room for a full-width drawing beside the fireflies', () => {
    const source = extrude(['2'.repeat(64)], 16);
    for (const traveller of [true, false]) {
        expect(validateWorld(forestTrail('wood', source, traveller))).toEqual([]);
    }
});
