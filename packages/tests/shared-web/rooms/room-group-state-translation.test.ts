import { describe, expect, expectTypeOf, it } from 'vitest';

import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { resolveBrowserRoomTransportTarget, toRallarRoomState, toRallarRoomSummary } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { toClientCoMemberView, type ClientSnapshot } from '@shared/api/client-types.ts';
import { toCanonicalGroupRef, type GroupSnapshot } from '@shared/api/group-types.ts';

import {
    createActiveGroupMemberFixture,
    createActiveGroupPresenceSessionFixture,
    createAuditStampFixture,
    createClientSnapshotFixture,
    createGroupSnapshotFixture
} from '../authoritative-group-fixtures.ts';

describe('room state projection translation', () => {
    it('projects active summaries, current selection, ordered members, and snapshot identity', () => {
        const alpha = createRoomSnapshot('alpha', 'Alpha Room', []);
        const selected = createSelectedRoomSnapshot();
        const archivedBase = createRoomSnapshot('archived', 'Archived Room', []);
        const archived: GroupSnapshot = {
            ...archivedBase,
            group: {
                ...archivedBase.group,
                status: 'archived',
                archived: archivedBase.group.updated,
                deleted: null
            }
        };
        const alice = createClient('alice', 'Zulu Display', 'alice');
        const bob = createClient('bob', null, 'Alpha Username');

        const selectedRef = toCanonicalGroupRef(selected.group);

        const summary = toRallarRoomSummary({
            snapshot: selected,
            sessionId: 'session-1',
            currentRoomRef: selectedRef
        });
        const selectedSummary = {
            roomId: 'selected',
            roomRef: selectedRef,
            name: 'Beta Room',
            status: 'active',
            kind: 'room',
            joinMode: 'open',
            memberCount: 2,
            onlineMemberCount: 1,
            isJoined: true,
            isCurrent: true,
            snapshot: selected
        } as const;
        expect(summary).toEqual(selectedSummary);
        expect(summary.snapshot).toBe(selected);

        const state = toRallarRoomState({
            groupSnapshots: [selected, archived, alpha],
            clientViews: [bob, alice].map(toClientCoMemberView),
            sessionId: 'session-1',
            currentRoomRef: selectedRef,
            currentRoom: selected
        });
        expect(state.rooms).toEqual([
            {
                roomId: 'alpha',
                roomRef: toCanonicalGroupRef(alpha.group),
                name: 'Alpha Room',
                status: 'active',
                kind: 'room',
                joinMode: 'open',
                memberCount: 1,
                onlineMemberCount: 0,
                isJoined: false,
                isCurrent: false,
                snapshot: alpha
            },
            selectedSummary
        ]);
        expect(state.rooms[0]?.snapshot).toBe(alpha);
        expect(state.rooms[1]?.snapshot).toBe(selected);
        expect(state.currentRoomId).toBe('selected');
        expect(state.currentRoomRef).toBe(selectedRef);
        expect(state.currentRoom).toBe(selected);
        expect(state.members).toEqual([
            {
                principalId: 'bob',
                username: 'Alpha Username',
                displayName: undefined,
                role: 'member',
                status: 'active',
                isOwner: false,
                isOnline: false,
                sessionIds: [],
                topicGrants: {}
            },
            {
                principalId: 'alice',
                username: 'alice',
                displayName: 'Zulu Display',
                role: 'owner',
                status: 'active',
                isOwner: true,
                isOnline: true,
                sessionIds: ['session-1', 'session-2'],
                topicGrants: {}
            }
        ]);
        const crossScope = toRallarRoomState({
            groupSnapshots: [alpha],
            clientViews: [bob, alice].map(toClientCoMemberView),
            currentRoomRef: selected.group,
            currentRoom: selected
        });
        expect([crossScope.currentRoom, crossScope.members]).toEqual([selected, state.members]);
        expectTypeOf(toRallarRoomState).returns.toEqualTypeOf<RallarRoomState>();
    });

    it('members carry topicGrants from the snapshot\'s publicationGrants and {} without a row', () => {
        const selected = createSelectedRoomSnapshot();
        const granted: GroupSnapshot = {
            ...selected,
            publicationGrants: [{
                applicationId: 'app-1',
                workspaceId: 'workspace-1',
                groupId: 'selected',
                principalId: 'alice',
                topics: { 'room.feed': { publish: true, subscribe: true }, 'room.score': { publish: false, subscribe: true } },
                updated: createAuditStampFixture(1, 'alice')
            }]
        };

        const state = toRallarRoomState({
            groupSnapshots: [granted],
            clientViews: [],
            sessionId: 'session-1',
            currentRoomRef: granted.group,
            currentRoom: granted
        });

        expect(state.members.map((member) => [member.principalId, member.topicGrants])).toEqual([
            ['alice', {
                'room.feed': { publish: true, subscribe: true, role: 'publisher-subscriber' },
                'room.score': { publish: false, subscribe: true, role: 'subscriber' }
            }],
            ['bob', {}]
        ]);
    });

    it('resolves transport peers and identity only from the accepted server layout', () => {
        const base = createRoomSnapshot(
            'room-1',
            'Room 1',
            ['session-1', 'accepted-peer', 'active-session-not-in-layout']
        );
        const accepted = acceptedOverlay(base, ['session-1', 'accepted-peer']);
        const snapshot: GroupSnapshot = {
            ...base,
            group: {
                ...base.group,
                acceptedLayoutIdentity: {
                    ...accepted.sourceGroupStateCausalRevision,
                    version: accepted.overlayVersion,
                    state: accepted.state
                },
                transportState: 'halted'
            }
        };

        expect(resolveBrowserRoomTransportTarget({
            sessionId: 'session-1',
            snapshot,
            acceptedOverlay: accepted,
            replacedNeighborPeerIds: []
        })).toEqual({
            transportState: 'halted',
            acceptedLayoutIdentity: snapshot.group.acceptedLayoutIdentity,
            acceptedLayoutCoversCurrentPresence: true,
            peerIds: ['accepted-peer'],
            sendPeerIds: ['accepted-peer']
        });
    });

    it('reports no layout identity or peers when the accepted overlay is absent', () => {
        const snapshot = createRoomSnapshot(
            'room-1',
            'Room 1',
            ['session-1', 'active-session-not-in-layout']
        );

        expect(resolveBrowserRoomTransportTarget({
            sessionId: 'session-1',
            snapshot,
            acceptedOverlay: undefined,
            replacedNeighborPeerIds: []
        })).toEqual({
            transportState: 'flowing',
            acceptedLayoutCoversCurrentPresence: false,
            peerIds: [],
            sendPeerIds: []
        });
    });

    it('excludes a departed session while its accepted layout is still retained', () => {
        const base = createRoomSnapshot('room-1', 'Room 1', ['session-1', 'remaining-peer']);
        const accepted = acceptedOverlay(base, ['departed-peer', 'remaining-peer']);
        const snapshot: GroupSnapshot = {
            ...base,
            group: {
                ...base.group,
                acceptedLayoutIdentity: {
                    ...accepted.sourceGroupStateCausalRevision,
                    version: accepted.overlayVersion,
                    state: accepted.state
                }
            }
        };

        expect(resolveBrowserRoomTransportTarget({
            sessionId: 'session-1',
            snapshot,
            acceptedOverlay: accepted,
            replacedNeighborPeerIds: []
        })).toEqual({
            transportState: 'flowing',
            acceptedLayoutIdentity: snapshot.group.acceptedLayoutIdentity,
            acceptedLayoutCoversCurrentPresence: true,
            peerIds: ['remaining-peer'],
            sendPeerIds: ['remaining-peer']
        });
    });

    it('keeps the neighbours of the layout it holds while the one the room names has not arrived', () => {
        const base = createRoomSnapshot('room-1', 'Room 1', ['session-1', 'neighbour']);
        const held = acceptedOverlay(base, ['neighbour', 'departed-peer']);

        const target = resolveBrowserRoomTransportTarget({
            sessionId: 'session-1',
            snapshot: withNamedLayout(base, held.overlayVersion + 1),
            acceptedOverlay: held,
            replacedNeighborPeerIds: []
        });

        expect([target.peerIds, target.sendPeerIds]).toEqual([['neighbour'], ['neighbour']]);
        expect(target.acceptedLayoutCoversCurrentPresence).toBe(false);
    });

    it('sends to the neighbours of a replaced layout still served too, and waits for those of the new one alone', () => {
        const base = createRoomSnapshot('room-1', 'Room 1', ['session-1', 'new-neighbour', 'old-neighbour']);
        const accepted = acceptedOverlay(base, ['new-neighbour']);

        const target = resolveBrowserRoomTransportTarget({
            sessionId: 'session-1',
            snapshot: withNamedLayout(base, accepted.overlayVersion),
            acceptedOverlay: accepted,
            replacedNeighborPeerIds: ['old-neighbour', 'new-neighbour', 'departed-peer']
        });

        expect([target.peerIds, target.sendPeerIds]).toEqual([['new-neighbour'], ['new-neighbour', 'old-neighbour']]);
    });
});

function withNamedLayout(base: GroupSnapshot, version: number): GroupSnapshot {
    const { groupRevision, presenceRevision } = base.causalRevision;
    return {
        ...base,
        group: { ...base.group, acceptedLayoutIdentity: { groupRevision, presenceRevision, version, state: 'active' } }
    };
}

function createRoomSnapshot(
    groupId: string,
    displayName: string,
    sessionIds: readonly string[]
): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId,
        sessionIds
    });
    return { ...snapshot, group: { ...snapshot.group, displayName } };
}

function createSelectedRoomSnapshot(): GroupSnapshot {
    const snapshot = createRoomSnapshot('selected', 'Beta Room', []);
    const scope = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'selected' };
    const member = (principalId: string, role: 'owner' | 'member') =>
        createActiveGroupMemberFixture({ ...scope, principalId, role, actorPrincipalId: 'alice' });
    const presence = (sessionId: string) => createActiveGroupPresenceSessionFixture({ ...scope, principalId: 'alice', sessionId });
    return {
        ...snapshot,
        group: { ...snapshot.group, ownerPrincipalId: 'alice', activeMemberCount: 2 },
        members: [member('alice', 'owner'), member('bob', 'member')],
        activeSessions: [presence('session-1'), presence('session-2')],
        memberCount: 2,
        onlineMemberCount: 1
    };
}

function createClient(
    principalId: string,
    displayName: string | null,
    username: string
): ClientSnapshot {
    const snapshot = createClientSnapshotFixture({
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        principalId
    });
    return {
        ...snapshot,
        principal: { ...snapshot.principal, username, displayName }
    };
}

function acceptedOverlay(
    snapshot: GroupSnapshot,
    nextHopSessionIds: readonly string[]
): OverlayInfo {
    return {
        sourceGroupStateCausalRevision: snapshot.causalRevision,
        provenance: 'server',
        state: 'active',
        overlayId: toScopedOverlayId(snapshot.group),
        groupRef: snapshot.group,
        topology: 'tree',
        name: snapshot.group.displayName,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        nextHopSessionIds: [...nextHopSessionIds],
        nextHopsBySessionId: undefined,
        degreeLimit: 2,
        overlayVersion: 3,
        updatedAtEpochMs: 2
    };
}
