import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { isTransmission } from '../../../../apps/fjordfall/src/multiplayer/channels/room-protocol.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const bay = createWorld('bay');
const fish: WorldObject = {
    ...createObject(bay, 'fish', { x: 0, z: 7.6 }),
    sketch: createTrout(),
    abilities: { ...defaults, enabled: ['Play sound'], sound: 'Song GEC' }
};
const world = { ...bay, objects: [fish] };

it('an interaction sends one complete tune through the world and frame validators', () => {
    expect(inspectWorld(JSON.parse(JSON.stringify(world))).issues).toEqual([]);
    const play = new SoloPlay(world);
    const frame = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(frame.sounds).toEqual(['Song GEC']);
    expect(play.advance(1 / 60, idleInput).sounds).toEqual([]);
    const { tick, players, poses, sounds } = frame;
    const packet = {
        roomRef: { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'cove' },
        epoch: 7,
        recipient: '',
        seq: 1,
        data: { kind: 'snapshot', round: 3, tick, players, poses, sounds, views: [] }
    };
    expect(isTransmission(JSON.parse(JSON.stringify(packet)))).toBe(true);
    expect(isTransmission({ ...packet, data: { ...packet.data, sounds: ['Song GECG'] } })).toBe(false);
});

it('rejects incomplete tunes, arbitrary pitches and long scores', () => {
    for (const sound of ['Song G', 'Song GXG', 'Song AAAA', 'Song 440']) {
        const file = JSON.stringify({ ...bay, objects: [{ ...fish, abilities: { ...fish.abilities, sound } }] });
        expect(inspectWorld(JSON.parse(file)).issues.length).toBeGreaterThan(0);
    }
});
