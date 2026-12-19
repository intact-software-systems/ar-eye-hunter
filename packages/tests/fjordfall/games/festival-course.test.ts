import { expect, it } from 'vitest';

import { festivalTrout, festivalWorld } from '../../../../apps/fjordfall/src/games/festival.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const options = { id: 'clear', art: [festivalTrout], width: 3 };

it('places an adjustable practice race, rideable by air or road', () => {
    for (const power of ['Fly', 'Drive'] as const) {
        const world = festivalWorld({ ...options, event: 'Impossible Race', power, offset: 1 });
        expect(validateWorld(world)).toEqual([]);
        expect(world.game?.seconds).toBe(0);
        expect(world.objects[0].abilities?.enabled).toContain(power);
        expect(world.objects.slice(1).map((o) => o.x)).toEqual([1, -1, 0]);
    }
});
it('has one delivery and a chosen destination in a restartable fresh round', () => {
    const world = festivalWorld({ ...options, event: 'Delivery Challenge', power: 'Fly', offset: -1 });
    expect(validateWorld(world)).toEqual([]);
    expect(world.game?.objectives.map((obj) => obj.kind)).toEqual(['Collect', 'Checkpoint', 'Deliver']);
    expect(world.objects.at(-1)?.x).toBe(-1);
    expect(world.game?.quest).toBe(true);
});
it('offers a working feeder, sensor and a cart in an isolated demonstration', () => {
    const world = festivalWorld({ ...options, event: 'Wonderful Machine' });
    expect(validateWorld(world)).toEqual([]);
    expect(world.objects.some((o) => o.rules.some((rule) => rule.trigger === 'Cargo arrives'))).toBe(true);
    expect(world.objects.some((o) => o.id === 'shell-cart')).toBe(true);
});

it('crosses both practice routes in either ride and can restart without scored items', () => {
    for (const event of ['Impossible Race', 'Delivery Challenge'] as const) {
        for (const power of ['Fly', 'Drive'] as const) {
            const world = festivalWorld({ ...options, event, power });
            const play = new SoloPlay(world);
            play.startAtCreation('ride');
            let frame = play.advance(0, idleInput);
            for (let i = 0; i < 360 && !frame.game?.result; i++) {
                frame = play.advance(1 / 60, { ...idleInput, move: 1 });
            }
            expect(frame.game?.result, event + ' ' + power).toContain('won');
            expect(new SoloPlay(world).advance(0, idleInput).game?.scores[0].points).toBe(0);
        }
    }
});

it('delivers the parcel on autopilot, including a turn to the chosen gate', () => {
    const world = festivalWorld({ ...options, event: 'Delivery Challenge', power: 'Auto', offset: 1 });
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 480 && !frame.game?.result; i++) {
        frame = play.advance(1 / 60, idleInput);
    }
    expect(frame.game?.result).toContain('won');
});
