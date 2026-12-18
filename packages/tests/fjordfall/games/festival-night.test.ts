import { expect, it } from 'vitest';

import { festivalTrout, festivalWorld } from '../../../../apps/fjordfall/src/games/festival.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

for (const quiet of [true, false]) {
    it('illuminates the whole painted group ' + (quiet ? 'silently' : 'to a tune'), () => {
        const world = festivalWorld({ event: 'Night of Lights', id: 'lanterns', art: [festivalTrout, festivalTrout, festivalTrout], width: 3, quiet });
        expect(validateWorld(world)).toEqual([]);
        expect(world.terrain?.night).toBe(true);
        const play = new SoloPlay(world);
        play.advance(0, idleInput);
        const frame = play.advance(1 / 60, { ...idleInput, interact: true });
        expect(frame.poses.map((o) => o.lit)).toEqual([true, true, true]);
        expect(frame.sounds).toHaveLength(quiet ? 0 : 1);
    });
}
