import { jsonEquals } from '@shared/repository/state-utils.ts';
import { RoomCopies } from '../../library/room-copies.ts';
import type { RoomChange } from '../../multiplayer/publication/room-edits.ts';
import { RoomAdmissionError } from '../../multiplayer/publication/world-packet.ts';
import type { RoomSession } from '../../multiplayer/room-session.ts';
import { type FjordWorld } from '../fjord-world.ts';
import { openStudioView } from '../studio-view.ts';
import { Workspaces } from '../workspaces.ts';
import { receiveRoomView } from './receive-room-view.ts';
import type { StudioSession } from './studio-session.ts';

export async function join(session: StudioSession, open: (world: FjordWorld) => Promise<RoomSession>) {
    const view = session.view;
    if (view.busy || view.status !== 'Saved' || session.room) {
        return;
    }
    session.publish({ busy: true });
    let room: RoomSession;
    try {
        room = await open(view.world);
    }
    catch (error) {
        session.publish({
            busy: false,
            notice: error instanceof RoomAdmissionError
                ? error.message
                : 'Cannot open room. Check the server, account, room code and drawing size.'
        });
        return;
    }
    if (session.disposed) {
        await room.close();
        return;
    }
    session.solo = { view: { ...session.view, busy: false }, tabs: session.tabs, copies: new RoomCopies() };
    session.tabs = new Workspaces('room');
    session.room = room;
    room.attach((change) => {
        if (session.room === room) {
            receive(session, change);
        }
    });
    session.publish(openStudioView(room.head.world, !!room.play));
}
function receive(session: StudioSession, change: RoomChange) {
    if (change.resetHistory) {
        session.tabs.resetSharedHistory();
    }
    else if (change.peerEdit) {
        session.tabs.observePeerEdit(change.peerEdit);
        if (!change.world) {
            return;
        }
    }
    else if (change.world) {
        session.tabs.observeDrawing(session.view.world.sketch, change.world.sketch);
    }
    const next = receiveRoomView(session.view, change);
    const submitted = session.tabs.submittedDraft;
    if (submitted && change.world && !session.room?.edits.saving) {
        session.tabs.submittedDraft = undefined;
        if (change.world.objects.some((item) => jsonEquals(item, submitted))) {
            session.publish({ ...next, ...session.tabs.finishCreation() });
            return;
        }
    }
    session.publish(next);
}
export async function saveRoomCopy(session: StudioSession) {
    const { room, solo } = session;
    if (!solo || !room || room.edits.saving || session.disposed) {
        return;
    }
    const saving = solo.copies.save(room.head, session.dependencies);
    session.publish({});
    await saving;
    if (session.room === room) {
        session.publish({});
    }
}
export async function leave(session: StudioSession) {
    if (!session.room || !session.solo) {
        return;
    }
    const solo = session.solo;
    const room = session.room;
    session.room = undefined;
    session.publish({ busy: true });
    session.tabs = solo.tabs;
    await solo.copies.pending;
    if (solo.copies.worlds.length) {
        solo.view = { ...solo.view, worlds: [...solo.view.worlds, ...solo.copies.worlds] };
    }
    try {
        await room.close();
        session.publish(solo.view);
    }
    catch {
        session.publish({ ...solo.view, notice: 'Left the room locally. Server sign-out could not be confirmed.' });
    }
    session.solo = undefined;
}
