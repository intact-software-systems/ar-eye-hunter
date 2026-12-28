import {
    createRallarTestFacade,
    resetRallarFacadeTestRuntime,
    setRallarFacadeRoomSnapshots
} from '../messages/rallar-facade-test-runtime.ts';
// After the facade runtime: its mocks must be registered before the modules they replace load.
import { expect, it } from 'vitest';

import { createAcceptedGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';

const ROOM_REF = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' };

// A room record has every field of a `GroupRef`, so the type checker accepts one where only the identity belongs, and
// an application puts the reference it is handed into its own messages.
it('hands an application the room\'s identity alone wherever it names a room', async () => {
    resetRallarFacadeTestRuntime();
    const snapshot = createAcceptedGroupSnapshotFixture(['session-1', 'session-2']);
    setRallarFacadeRoomSnapshots([snapshot]);
    const facade = createRallarTestFacade();
    await facade.connect();
    const { rooms, director, rtc } = facade;
    const byRecord = snapshot.group;
    const document = await facade.crdt.open('notes', {
        scope: { kind: 'room', roomRef: byRecord },
        persist: false,
        tabSync: false
    });

    expect({
        currentRoom: rooms.state().currentRoomRef,
        summary: rooms.state().rooms[0]?.roomRef,
        session: rooms.session().roomRef,
        sessionByRecord: rooms.session(byRecord).roomRef,
        formation: rooms.formation().status()?.roomRef,
        presence: (await rooms.waitForPresence(ROOM_REF, { expect: { min: 1 } })).roomRef,
        unknownRoomInRecordScope: (await rooms.waitForPresence('group-2', { scope: byRecord, timeoutMs: 1 })).roomRef,
        director: director.status().roomRef,
        directorByRecord: director.status(byRecord).roomRef,
        transport: rtc.roomStatus(byRecord).roomRef,
        documentByRecord: document.ref.roomRef
    }).toEqual({
        currentRoom: ROOM_REF,
        summary: ROOM_REF,
        session: ROOM_REF,
        sessionByRecord: ROOM_REF,
        formation: ROOM_REF,
        presence: ROOM_REF,
        unknownRoomInRecordScope: { ...ROOM_REF, groupId: 'group-2' },
        director: ROOM_REF,
        directorByRecord: ROOM_REF,
        transport: ROOM_REF,
        documentByRecord: ROOM_REF
    });
});
