import { RoomEnvelopeCapture } from '../messages/room-envelope-capture.ts';
// After the envelope capture: its facade mocks must be registered before the modules they replace load.
import { createRallarGameMatch } from '@shared-web/game/mod.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { expect, it, vi } from 'vitest';

import { createDirectorGroupSnapshot } from '../director-group-snapshot-fixture.ts';
import { setRallarFacadeRoomSnapshots } from '../messages/rallar-facade-test-runtime.ts';

const TOPIC_ID = 'room.test-game.director';
const ROOM_REF = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };

/** The page's own room: it directs the match, one other player is present, and the room has a name and metadata. */
function toDirectedRoom(): GroupSnapshot {
    const appointedAtEpochMs = Date.now();
    const snapshot = createDirectorGroupSnapshot({
        sessionId: 'session-1',
        principalId: 'principal-1',
        epoch: 3,
        appointedAtEpochMs,
        heartbeatTtlMs: 60_000
    });
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            displayName: 'Friday arena',
            metadata: { ...snapshot.group.metadata, rallarDirectoryListing: 'listed' }
        }
    };
}

it.each([
    { named: 'the page\'s current room', roomRef: undefined },
    { named: 'a room the application names by its whole record', roomRef: toDirectedRoom().group }
])('sends a director\'s match messages with the identity alone of $named', async ({ roomRef }) => {
    const capture = new RoomEnvelopeCapture({
        sessionId: 'session-1',
        serverPeerId: 'server',
        roomRef: ROOM_REF,
        memberSessionIds: ['session-1'],
        queueEngine: new InboxOutboxEngine({
            nowEpochMs: () => Date.now(),
            random: () => 0.5,
            reportTaskFailure: () => undefined
        })
    });
    setRallarFacadeRoomSnapshots([toDirectedRoom()]);
    await capture.facade.connect();
    const match = createRallarGameMatch<never, never, never, { kind: string; }, never, { x: number; }>({
        rallar: capture.facade,
        nowEpochMs: Date.now,
        protocol: 'test.game.v1',
        topicId: TOPIC_ID,
        roomRef,
        livePublication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 1, bytes: 65_536 } }
    });
    await match.start();

    await match.publishEvent({ kind: 'hit' });
    await match.publishLive({ x: 7 });

    await vi.waitFor(() =>
        expect(readMatchFrames(capture.rtc)).toEqual([
            { kind: 'event', roomRef: ROOM_REF },
            { kind: 'live', roomRef: ROOM_REF }
        ])
    );
    match.stop();
});

/** The match envelopes the page handed its carriers, read back from the JSON each message carries. */
function readMatchFrames(messages: readonly ALMessage[]): readonly MatchFrame[] {
    return messages.flatMap((message) => {
        const frames: MatchFrame[] = [];
        JSON.parse(message.payload.resource, (_key, value) => {
            if (value?.protocol === 'test.game.v1') {
                frames.push({ kind: value.kind, roomRef: value.roomRef });
            }
            return value;
        });
        return frames;
    });
}

interface MatchFrame {
    readonly kind: string;
    readonly roomRef: object;
}
