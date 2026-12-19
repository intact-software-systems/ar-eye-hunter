import { expect, it } from 'vitest';
import { reefTrail } from '../../../apps/fjordfall/src/home/trails/reef.ts';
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
