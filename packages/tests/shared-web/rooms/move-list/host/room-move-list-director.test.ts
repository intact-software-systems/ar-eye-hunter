import { RoomMoveListDirector } from '@shared-web/browser/rooms/move-list/host/room-move-list-director.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { expect, it } from 'vitest';

import { createManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { createGroupSnapshotFixture } from '../../../authoritative-group-fixtures.ts';
import { ROOM } from './simulated-move-list-room.ts';

const NOW_MS = 1_000;

function toRoomHostedBy(name: string): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...ROOM, sessionIds: ['ada', 'ben'] });
    const appointment = createRallarGroupDirectorAppointment({
        session: { clientId: name, sessionId: name },
        previous: undefined,
        now: NOW_MS
    });
    return {
        ...snapshot,
        group: { ...snapshot.group, metadata: mergeRallarGroupDirectorMetadata(snapshot.group.metadata, appointment) },
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: NOW_MS + 60_000 }))
    };
}

/** Ada's page. Each read of the room gets what the server had when it began, and ends when the test lets it. */
function createDirector() {
    const server = { snapshot: toRoomHostedBy('ada') };
    const reads: (() => void)[] = [];
    let view: GroupSnapshot | undefined;
    const director = new RoomMoveListDirector({
        room: ROOM,
        timers: createManualTimers(NOW_MS),
        self: () => ({ principalId: 'ada', sessionId: 'ada' }),
        isConnected: () => true,
        readSnapshot: () => view,
        refreshSnapshot: () => {
            const answer = server.snapshot;
            const { promise, resolve } = Promise.withResolvers<void>();
            reads.push(() => {
                view = answer;
                resolve();
            });
            return promise;
        },
        nowEpochMs: () => NOW_MS,
        compareDeadline: () => 'before',
        createSuccession: () => ({
            refresh: () => Promise.reject(new Error('The seat is taken.')),
            appoint: (seat) => {
                server.snapshot = toRoomHostedBy(seat.sessionId);
                return Promise.reject(new Error('The answer was lost.'));
            }
        }),
        changed: () => {}
    });
    return { director, reads };
}

it('reads the room again when the connection broke during a read, and hosts by that one', async () => {
    const { director, reads } = createDirector();
    const first = director.check();
    director.distrust();
    const second = director.check();
    expect(reads).toHaveLength(2);
    reads[0]();
    await first;
    expect(director.isHostedHere()).toBe(false);
    reads[1]();
    await second;
    expect(director.isHostedHere()).toBe(true);
});

it('keeps what the later read found when the outdated one ends last', async () => {
    const { director, reads } = createDirector();
    const first = director.check();
    director.distrust();
    const second = director.check();
    expect(reads).toHaveLength(2);
    reads[1]();
    await second;
    reads[0]();
    await first;
    expect(director.isHostedHere()).toBe(true);
});

it('judges its appointment by a read that began after it', async () => {
    const { director, reads } = createDirector();
    void director.check();
    const appointed = director.appoint({ principalId: 'ben', sessionId: 'ben' }, undefined);
    await new Promise((resolve) => setImmediate(resolve));
    reads.forEach((release) => release());
    await expect(appointed).resolves.toBe(true);
});
