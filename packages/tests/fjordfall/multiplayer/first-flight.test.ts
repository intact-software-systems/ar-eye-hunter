import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { firstFlight } from '../../../../apps/fjordfall/src/multiplayer/first-flight.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { hasSoloDesign } from '../../../../apps/fjordfall/src/world/solo-design.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const original = createObject({ ...createWorld('private'), sketch: createTrout() }, 'private-fish', { x: 5, z: 3 });

it.each(['The Sleeping Mountain', 'The Festival of Dragons'] as const)('lets a visiting pilot try both endings at %s', (place) => {
    const source = { ...original, name: 'private-name', libraryVersion: 'private-copy' };
    const before = structuredClone(source);
    const stage = firstFlight(source, place);
    expect(validateWorld(stage)).toEqual([]);
    expect(hasSoloDesign(stage)).toBe(false);
    expect(stage.sketch.grid.some(Boolean)).toBe(false);
    expect(JSON.stringify(stage)).not.toContain('private');
    for (const route of ['Song', 'Sunrise']) {
        const play = new SoloPlay(stage);
        const access = new HostPermissions('host', 2, () => 'visitor', 'Play together');
        play.access = access;
        access.admit('guest', false);
        function step(tick: number) {
            const lift = route === 'Sunrise' ? 0 : tick < 26 ? 1 : tick > 69 ? -1 : 0;
            const input = { ...idleInput, move: tick > 0 ? 1 : 0, interact: tick === 0, lift };
            return play.advanceRoom(1 / 60, new Map([['host', idleInput], ['guest', input]])).get('guest')!;
        }
        expect(step(-1).prompt).toBe('Drive Star');
        step(0);
        for (let tick = 1; tick < 225; tick++) {
            step(tick);
        }
        expect(step(225).game).toMatchObject({ result: 'Together won', progress: route });
    }
    expect(source).toEqual(before);
});
