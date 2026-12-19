import { expect, it } from 'vitest';
import { littleFjordVillage } from '../../../../apps/fjordfall/src/games/little-fjord-village.ts';
import { millTrail } from '../../../../apps/fjordfall/src/home/trails/mill.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';

for (const aspect of [390 / 844, 320 / 568]) {
    it('keeps the port light, both banks and market clear of the side controls on arrival at ' + aspect, () => {
        const play = new SoloPlay(littleFjordVillage('home'));
        const { camera } = play.advance(1 / 60, { ...idleInput, aspect });
        for (const [x, z] of [[-2, 5], [-2, 2], [2, 0], [0, -5]]) {
            const p = { x: x - camera.x, y: -camera.y, z: z - camera.z };
            expect(frustum({ ...camera, aspect: aspect * .86 }).every((check) => check(p) >= 0), JSON.stringify(camera)).toBe(true);
        }
    });
    it('keeps an uneven wide motor and waterwheel together on arrival at ' + aspect, () => {
        const wing = extrude(['2'.repeat(32), ' 222'], 2);
        const play = new SoloPlay(millTrail('mill', wing, true));
        const { camera } = play.advance(1 / 60, { ...idleInput, aspect });
        for (const [x, z] of [[-1.72, 4], [2.7, -1.2]]) {
            const p = { x: x - camera.x, y: -camera.y, z: z - camera.z };
            expect(frustum({ ...camera, aspect: aspect * .88 }).every((check) => check(p) >= 0), JSON.stringify(camera)).toBe(true);
        }
    });
}

it('keeps the ordinary eye point on wide displays and when the bank behind is blocked', () => {
    const village = littleFjordVillage('test');
    const wall = {
        ...village,
        terrain: { ...village.terrain!, edits: { ...village.terrain!.edits, '0,0,11': 'Rock' as const, '0,1,11': 'Rock' as const, '0,2,11': 'Rock' as const } }
    };
    for (const [world, aspect] of [[village, 1.5], [wall, .46]] as const) {
        const play = new SoloPlay(world);
        expect(play.advance(1 / 60, { ...idleInput, aspect }).camera.z).toBeLessThan(11);
    }
});
