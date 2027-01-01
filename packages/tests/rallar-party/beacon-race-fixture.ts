import type { TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import { decodeBeaconView } from '../../../apps/rallar-party/beacon-protocol.ts';
import { beaconGame } from '../../../apps/rallar-party/server/beacon-game.ts';
import type { BeaconState } from '../../../apps/rallar-party/server/beacon-state.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

export const room = { applicationId: 'rallar-party-beacon', workspaceId: 'default', groupId: 'race' };
const fixture = createGroupSnapshotFixture({ ...room, sessionIds: ['host', 'guest', 'late', 'new', 'e', 'f', 'viewer'] });
export const snapshot = {
    ...fixture,
    group: { ...fixture.group, displayName: 'Beacon Dash · en', expiresAtEpochMs: 300000 },
    members: fixture.members.map((member) => member.principalId === 'viewer' ? { ...member, role: 'spectator' as const } : member),
    activeSessions: fixture.activeSessions.map((row) => ({ ...row, expiresAtEpochMs: 300000 }))
};

export function present(...ids: string[]) {
    return { ...snapshot, activeSessions: snapshot.activeSessions.filter((row) => ids.includes(row.sessionId)) };
}

export const lobby: TemporaryGameTurn<BeaconState> = { snapshot: present('host', 'guest', 'viewer'), sessionId: 'host', state: null, revision: 0, now: 100 };
export const setup = { course: 'en', pack: 'coast-1', matchId: null, position: 0 };
export const ready = { ...setup, kind: 'ready' };
export const start = { ...setup, kind: 'start' };
export const facts = { matchId: 'race-1', seed: 'dawn' };
export const occurrence = { ...setup, matchId: 'race-1', position: 1 };

export function begin(turn: TemporaryGameTurn<BeaconState>) {
    let state = turn.state;
    for (const { sessionId } of turn.snapshot.activeSessions) {
        if (sessionId !== 'viewer') {
            state = beaconGame.compute({ ...turn, state, sessionId }, ready, null).right!;
        }
    }
    return beaconGame.compute({ ...turn, state }, start, facts).right!;
}

export function view(turn: TemporaryGameTurn<BeaconState>) {
    return decodeBeaconView(encodeJsonWireValue(beaconGame.view(turn)));
}
