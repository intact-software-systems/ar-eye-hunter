import { expect, it } from 'vitest';

import { festivalTrout, festivalWorld } from '../../../../apps/fjordfall/src/games/festival.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const star = { ...festivalTrout, libraryVersion: 'private', name: 'Dragon' };
it('flies a copy around a chosen route without mutating the original', () => {
    const world = festivalWorld({ id: 'rehearsal', event: 'Great Flying Parade', art: [star], width: 4 });
    expect(validateWorld(world)).toEqual([]);
    const flyer = world.objects[0];
    expect(flyer.libraryVersion).toBeUndefined();
    expect(flyer.abilities?.enabled).toContain('Move');
    expect(flyer.abilities?.route.map((p) => p.x)).toContain(-4);
    expect(flyer.height).toBeGreaterThan(0);
    expect(star.libraryVersion).toBe('private');
});
