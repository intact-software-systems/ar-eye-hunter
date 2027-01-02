import {
    ROOM_VIEWING_MAX_VIEWERS,
    ROOM_VIEWING_MAX_VIEWERS_PER_PROCESS,
    RoomViewAudience
} from '@shared-server/rallar-system/room-viewing/room-view-audience.ts';
import type { RoomViewingReader } from '@shared-server/rallar-system/room-viewing/room-viewing-reader.ts';
import type { WatchedRoomViewing } from '@shared-server/rallar-system/room-viewing/watched-room-viewing.ts';
import { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';
import { expect, it } from 'vitest';

import { createGroupSnapshotFixture } from '../../../shared-web/authoritative-group-fixtures.ts';
import { createManualTimers } from '../../../shared/resilience/manual-timers.ts';
import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';

const UNAVAILABLE = [1013, 'viewing-unavailable'];

/** A connection that keeps what it was sent and how it was closed. */
function createViewer() {
    const frames: string[] = [];
    const closes: Array<readonly [number, string]> = [];
    const take = (frame: string): void => void frames.push(frame);
    return { frames, closes, offer: take, write: take, close: (...close: readonly [number, string]): void => void closes.push(close) };
}

/** An audience whose every viewing is `isOpen` in the room, as far as the reader can tell. */
function createAudience(reader: Partial<WatchedRoomViewing.Dependencies['reader']> = {}) {
    const timers = createManualTimers(0);
    const room: RoomViewingReader.Room = {
        snapshot: createGroupSnapshotFixture({ ...PLAYERS_ROOM, sessionIds: ['ada'] }),
        viewing: { viewingId: 'viewing', subjectId: 'match', agreements: [] }
    };
    const audience = new RoomViewAudience({
        reader: { findRoom: async () => PLAYERS_ROOM, readNow: async () => room, isOpen: () => true, ...reader },
        observers: new SessionViewObservers(),
        timers
    });
    const watch = (viewingId = 'viewing') => {
        const place = audience.take(viewingId)!;
        const viewer = createViewer();
        place.join(viewer);
        return { ...viewer, leave: place.leave };
    };
    const settle = async () => {
        for (let turn = 0; turn < 10; turn++) {
            await timers.advance(0);
            await new Promise((resolve) => setImmediate(resolve));
        }
    };
    return { audience, timers, watch, settle };
}

it('has a bounded number of places for one viewing and for the process, and gets each back once', () => {
    const { audience } = createAudience();
    const places = Array.from({ length: ROOM_VIEWING_MAX_VIEWERS }, () => audience.take('viewing')!);
    expect(audience.take('viewing')).toBeNull();
    places[0].leave();
    places[0].leave();
    expect(audience.take('viewing')).not.toBeNull();
    expect(audience.take('viewing')).toBeNull();
    for (let taken = ROOM_VIEWING_MAX_VIEWERS; taken < ROOM_VIEWING_MAX_VIEWERS_PER_PROCESS; taken++) {
        expect(audience.take(`viewing ${taken}`)).not.toBeNull();
    }
    expect(audience.take('one more')).toBeNull();
});

it('keeps no view, no observer and no timer of a viewing that nobody watches', async () => {
    const { audience, timers, watch, settle } = createAudience();
    const first = watch();
    await settle();
    audience.show('viewing', { n: 1 });
    expect(first.frames).toEqual(['{"kind":"view","view":{"n":1}}']);
    first.leave();
    expect(timers.pendingCount()).toBe(0);
    audience.show('viewing', { n: 2 });
    const second = watch();
    await settle();
    expect(second.frames).toEqual([]);
});

it('sends viewers away to come back later when the room cannot be read', async () => {
    const { watch, settle } = createAudience({ findRoom: () => Promise.reject(new Error('unreachable')) });
    const viewer = watch();
    await settle();
    expect(viewer.closes).toEqual([UNAVAILABLE]);
});

it('tells every viewer to come back when the process stops, also one whose connection opens after that', () => {
    const { audience, watch } = createAudience();
    const viewer = watch();
    const late = audience.take('viewing')!;
    audience.stop();
    const lateViewer = createViewer();
    late.join(lateViewer);
    expect([viewer.closes, lateViewer.closes]).toEqual([[UNAVAILABLE], [UNAVAILABLE]]);
});
