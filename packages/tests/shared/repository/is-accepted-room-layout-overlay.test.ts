import { describe, expect, it } from 'vitest';

import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import {
    isAcceptedRoomLayoutOverlay,
    isHeldUntilNamedLayoutArrives,
    isRoomLayoutOverlay,
    isRoutedRoomLayoutOverlay
} from '@shared/repository/is-accepted-room-layout-overlay.ts';

const ROOM_REF = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const ACCEPTED: GroupLayoutIdentity = {
    groupRevision: 1,
    presenceRevision: 3,
    version: 7,
    state: 'active'
};
const ROOM = { ...ROOM_REF, acceptedLayoutIdentity: ACCEPTED };

describe('the room layout an overlay slot holds', () => {
    it('is a live server publication for the same room', () => {
        expect(isRoomLayoutOverlay(createOverlay(), ROOM_REF)).toBe(true);
    });

    it.each<[string, OverlayInfo | undefined]>([
        ['an empty slot', undefined],
        ['a bootstrap layout', createOverlay({ provenance: 'bootstrap' })],
        ['a removed layout', createOverlay({ state: 'removed' })],
        ['another room', createOverlay({ groupRef: { ...ROOM_REF, groupId: 'other-room' } })],
        [
            'the same room id in another workspace',
            createOverlay({ groupRef: { ...ROOM_REF, workspaceId: 'other' } })
        ]
    ])('is not %s', (_name, overlay) => {
        expect(isRoomLayoutOverlay(overlay, ROOM_REF)).toBe(false);
        expect(isAcceptedRoomLayoutOverlay(overlay, ROOM)).toBe(false);
    });

    it('is accepted only while it holds the exact layout the room names as accepted', () => {
        expect(isAcceptedRoomLayoutOverlay(createOverlay(), ROOM)).toBe(true);
        expect(isAcceptedRoomLayoutOverlay(createOverlay({ overlayVersion: 8 }), ROOM)).toBe(false);
        expect(
            isAcceptedRoomLayoutOverlay(
                createOverlay({
                    sourceGroupStateCausalRevision: { groupRevision: 1, presenceRevision: 4 }
                }),
                ROOM
            )
        ).toBe(false);
        expect(
            isAcceptedRoomLayoutOverlay(createOverlay(), { ...ROOM, acceptedLayoutIdentity: null })
        ).toBe(false);
    });
});

describe('the room layout a session holds until the named one arrives', () => {
    it.each<[string, GroupLayoutIdentity]>([
        ['newer', { ...ACCEPTED, version: 8 }],
        ['incomparable', { ...ACCEPTED, groupRevision: 2, presenceRevision: 2, version: 8 }]
    ])('is the live layout it has while the room names a %s one, and is routed over', (_name, acceptedLayoutIdentity) => {
        const room = { ...ROOM_REF, acceptedLayoutIdentity };

        expect(isHeldUntilNamedLayoutArrives(createOverlay(), room)).toBe(true);
        expect(isRoutedRoomLayoutOverlay(createOverlay(), room)).toBe(true);
        expect(isAcceptedRoomLayoutOverlay(createOverlay(), room)).toBe(false);
    });

    it('is not the exact layout the room names, which is routed over as the accepted one', () => {
        expect(isHeldUntilNamedLayoutArrives(createOverlay(), ROOM)).toBe(false);
        expect(isRoutedRoomLayoutOverlay(createOverlay(), ROOM)).toBe(true);
    });

    it.each<[string, GroupLayoutIdentity | null]>([
        ['no layout', null],
        ['an older layout', { ...ACCEPTED, version: 6 }],
        ['a newer removed layout', { ...ACCEPTED, version: 8, state: 'removed' }],
        ['the held layout as removed', { ...ACCEPTED, state: 'removed' }]
    ])('ends when the room names %s', (_name, acceptedLayoutIdentity) => {
        const room = { ...ROOM_REF, acceptedLayoutIdentity };

        expect(isHeldUntilNamedLayoutArrives(createOverlay(), room)).toBe(false);
        expect(isRoutedRoomLayoutOverlay(createOverlay(), room)).toBe(false);
    });

    it.each<[string, OverlayInfo | undefined]>([
        ['an empty slot', undefined],
        ['a bootstrap layout', createOverlay({ provenance: 'bootstrap' })],
        ['a removed layout', createOverlay({ state: 'removed' })],
        ['a layout of another room', createOverlay({ groupRef: { ...ROOM_REF, groupId: 'other-room' } })]
    ])('is not %s', (_name, overlay) => {
        const room = { ...ROOM_REF, acceptedLayoutIdentity: { ...ACCEPTED, version: 8 } };

        expect(isHeldUntilNamedLayoutArrives(overlay, room)).toBe(false);
        expect(isRoutedRoomLayoutOverlay(overlay, room)).toBe(false);
    });
});

function createOverlay(overrides: Partial<OverlayInfo> = {}): OverlayInfo {
    return {
        overlayId: toScopedOverlayId(ROOM_REF),
        groupRef: ROOM_REF,
        provenance: 'server',
        state: 'active',
        topology: 'tree',
        name: 'room',
        sourceGroupStateCausalRevision: { groupRevision: 1, presenceRevision: 3 },
        nextHopSessionIds: ['peer-1'],
        degreeLimit: 3,
        overlayVersion: 7,
        createdByClientId: 'self',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1,
        nextHopsBySessionId: undefined,
        ...overrides
    };
}
