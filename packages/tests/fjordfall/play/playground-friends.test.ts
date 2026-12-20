import { expect, it } from 'vitest';

import { littleFjordVillage, villagePlank } from '../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { blockedLanding, meetingPlace } from '../../../../apps/fjordfall/src/play/companions/playground-friends.ts';
import { createObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = littleFjordVillage('bend');
it('remembers a moving toy until the meeting or toy is forgotten', () => {
    const game = { world: world.id, peer: 'visitor', kind: 'Pass', toy: 'kettle', byToy: true } as const;
    const toy = createObject(world, 'kettle', { x: 2, z: 4 });
    expect(meetingPlace(game, world)).toBeUndefined();
    expect(meetingPlace(game, { ...world, objects: [toy] })).toMatchObject({ x: 2 });
    expect(meetingPlace(game, { ...world, objects: [{ ...toy, x: 5 }] })).toMatchObject({ x: 5 });
    expect(meetingPlace({ ...game, byToy: undefined }, { ...world, objects: [toy] })).toBeUndefined();
});
it('points out the broken crossing only while there is a problem', () => {
    expect(blockedLanding(world)).toBe('doorstep');
    expect(blockedLanding({ ...world, objects: world.objects.filter((item) => item.id !== 'doorstep') })).toBeUndefined();
    expect(blockedLanding({ ...world, objects: [...world.objects, villagePlank(world)] })).toBeUndefined();
});
