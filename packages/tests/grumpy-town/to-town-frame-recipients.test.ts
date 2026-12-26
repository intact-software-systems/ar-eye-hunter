import { describe, expect, it } from 'vitest';

import { TOWN_MATCH_BUILD, TOWN_MATCH_PROTOCOL, type TownMatchAction } from '../../../apps/grumpy-town/src/match/match-protocol.ts';
import { toTownFrameRecipients } from '../../../apps/grumpy-town/src/match/realtime/to-town-frame-recipients.ts';

const members = ['alice', 'bob', 'carol'].map((id) => ({ id, sessionId: `${id}-session`, displayName: id }));

function readRecipients(action: TownMatchAction, senderId: string, directorId: string | undefined): readonly string[] {
    return toTownFrameRecipients({
        frame: {
            protocol: TOWN_MATCH_PROTOCOL,
            build: TOWN_MATCH_BUILD,
            roomRef: { applicationId: 'grumpy-town', workspaceId: 'default', groupId: 'town' },
            epoch: 1,
            matchId: 'round',
            sequence: 5,
            action
        },
        members,
        senderId,
        directorId
    });
}

describe('who a match frame is addressed to', () => {
    it('addresses controls to the director only, so a guest out of RTC reach of another guest costs no WS copy', () => {
        const controls: TownMatchAction = { kind: 'controls', x: 1, z: 0, dash: 1 };
        expect(readRecipients(controls, 'bob-session', 'alice-session')).toEqual(['alice-session']);
        expect(readRecipients(controls, 'bob-session', undefined)).toEqual([]);
    });

    it('addresses a shown state to the director only', () => {
        const show: TownMatchAction = {
            kind: 'show',
            digest: 'a'.repeat(64),
            snapshot: '{}',
            proposalSequence: 4,
            checkpointEpoch: 1
        };
        expect(readRecipients(show, 'bob-session', 'alice-session')).toEqual(['alice-session']);
    });

    it.each<TownMatchAction>([
        { kind: 'poses', tick: 1, players: [] },
        { kind: 'ack', digest: 'a'.repeat(64), proposalSequence: 4 }
    ])('addresses $kind to everyone else in the round', (action) => {
        expect(readRecipients(action, 'alice-session', 'alice-session')).toEqual(['bob-session', 'carol-session']);
        expect(readRecipients(action, 'bob-session', 'alice-session')).toEqual(['alice-session', 'carol-session']);
    });
});
