import {
    ROOM_VIEWING_MAX_VIEWERS,
    ROOM_VIEWING_MAX_VIEWERS_PER_PROCESS,
    RoomViewAudience
} from '@shared-server/rallar-system/room-viewing/room-view-audience.ts';
import type { RoomViewingReader } from '@shared-server/rallar-system/room-viewing/room-viewing-reader.ts';
import type { WatchedRoomViewing } from '@shared-server/rallar-system/room-viewing/watched-room-viewing.ts';
import { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';
import { afterEach, expect, it, vi } from 'vitest';

import { createGroupSnapshotFixture } from '../../../shared-web/authoritative-group-fixtures.ts';
import { createManualTimers } from '../../../shared/resilience/manual-timers.ts';
import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';

const UNAVAILABLE = [1013, 'viewing-unavailable'];

afterEach(() => vi.restoreAllMocks());

/** An audience whose every viewing is `isOpen` in the room, as far as the reader can tell. */
function createAudience(reader: Partial<WatchedRoomViewing.Dependencies['reader']> = {}) {
    const timers = createManualTimers(0);
    const room: RoomViewingReader.Room = {
        snapshot: createGroupSnapshotFixture({ ...PLAYERS_ROOM, sessionIds: ['ada'] }),
        viewing: { viewingId: 'viewing', subjectId: 'match', agreements: [] }
    };
    const readNow = vi.fn(async () => room);
    const audience = new RoomViewAudience({
        reader: { findRoom: async () => PLAYERS_ROOM, readNow, isOpen: () => true, ...reader },
        observers: new SessionViewObservers(),
        timers
    });
    const watch = (viewingId = 'viewing') => {
        const place = audience.take(viewingId)!;
        const viewer = { offer: vi.fn(), write: vi.fn(), close: vi.fn() };
        place.join(viewer);
        return { ...viewer, leave: place.leave };
    };
    const settle = async () => {
        for (let turn = 0; turn < 10; turn++) {
            await timers.advance(0);
            await new Promise((resolve) => setImmediate(resolve));
        }
    };
    return { audience, timers, readNow, watch, settle };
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
    expect(first.offer).toHaveBeenCalledTimes(1);
    first.leave();
    expect(timers.pendingCount()).toBe(0);
    audience.show('viewing', { n: 2 });
    const second = watch();
    await settle();
    expect(second.offer).not.toHaveBeenCalled();
});

it('sends viewers away to come back later when the room cannot be read', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { watch, settle } = createAudience({ findRoom: () => Promise.reject(new Error('secret of the database')) });
    const viewer = watch();
    await settle();
    expect(viewer.close.mock.calls).toEqual([UNAVAILABLE]);
    expect(JSON.stringify(report.mock.calls)).not.toContain('secret');
});

it('keeps the viewers while a later check fails, reports that once, and checks again', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { timers, readNow, watch, settle } = createAudience();
    const viewer = watch();
    await settle();
    readNow.mockRejectedValueOnce(new Error('unreachable')).mockRejectedValueOnce(new Error('unreachable'));
    for (let check = 0; check < 3; check++) {
        await timers.advance(10_000);
        await settle();
    }
    expect(readNow).toHaveBeenCalledTimes(4);
    expect(report).toHaveBeenCalledTimes(1);
    expect(viewer.close).not.toHaveBeenCalled();
});

it('tells every viewer to come back when the process stops, also one whose connection opens after that', () => {
    const { audience, watch } = createAudience();
    const viewer = watch();
    const late = audience.take('viewing')!;
    audience.stop();
    const lateViewer = { offer: vi.fn(), write: vi.fn(), close: vi.fn() };
    late.join(lateViewer);
    expect([viewer.close.mock.calls, lateViewer.close.mock.calls]).toEqual([[UNAVAILABLE], [UNAVAILABLE]]);
});
