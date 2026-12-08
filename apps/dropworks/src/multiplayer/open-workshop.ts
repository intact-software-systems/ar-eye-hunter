import { Either } from '@shared/resilience/Either.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import type { DropworksBoard } from '../board/dropworks-board.ts';
import { toDrawingInk } from '../drawing/ink.ts';
import { enterWorkshop } from './enter-workshop.ts';
import type { WorkshopAdmission } from './enter-workshop.ts';
import { WorkshopConnection } from './workshop-connection.ts';
import { WorkshopDraft } from './workshop-draft.ts';
import { WorkshopPlay } from './workshop-play.ts';
import { WorkshopTransport } from './workshop-transport.ts';

export interface OpenWorkshopInput {
    readonly board: DropworksBoard;
    /** The room serves only this computer's loopback address. */
    readonly localOnly: boolean;
    /** The page's lifetime: its end leaves the room. */
    readonly signal: AbortSignal;
}

/**
 * The composition root of a shared workshop: it seats the player, then hands the board to the workshop's play. The
 * board's challenge and strokes open an empty room when this seat hosts it first.
 */
export async function openWorkshop(input: OpenWorkshopInput): Promise<Either<WorkshopAdmission.Refusal, null>> {
    const invitation = new URLSearchParams(location.hash.slice(1));
    const entered = await enterWorkshop(invitation.has('room') ? invitation : undefined, input.signal);
    return await entered.fold(
        (refusal) => Promise.resolve(Either.ofLeft<WorkshopAdmission.Refusal, null>(refusal)),
        async (admission) => {
            await startWorkshop(admission, input);
            return Either.ofRight<WorkshopAdmission.Refusal, null>(null);
        }
    );
}

async function startWorkshop(admission: WorkshopAdmission, input: OpenWorkshopInput): Promise<void> {
    const { board, localOnly, signal } = input;
    const { session, own, principalId, rallar } = admission;
    board.player.pause();
    const drafts = await WorkshopDraft.open(rallar.data, session.roomRef);
    const transport = new WorkshopTransport({
        roomRef: session.roomRef,
        own,
        messages: session.message<unknown>('dropworks'),
        realtime: session.realtime<unknown>({ laneId: 'realtime', waitForReady: false, openTimeoutMs: 0 })
    });
    const connection = new WorkshopConnection({
        session,
        own,
        principalId,
        rallar,
        transport,
        drafts,
        timers: createDefaultTimers(),
        isOnline: () => navigator.onLine,
        initialBoard: board.page.challenge.value,
        initialInk: board.getStrokes().map((stroke) => toDrawingInk(stroke))
    });
    const play = new WorkshopPlay({ board, connection, localOnly });
    board.enterWorkshop(play);
    play.showEntered();
    showRoomEntered(board, session.roomRef.groupId);
    await connection.start({ signal, events: play });
    if (admission.inviteUrl !== undefined && connection.isConnected()) {
        board.page.invite.value = admission.inviteUrl;
        board.page.sharing.hidden = false;
    }
}

function showRoomEntered(board: DropworksBoard, groupId: string): void {
    board.page.multiplayer.hidden = true;
    board.page.leaveRoom.hidden = false;
    history.replaceState(null, '', '#' + new URLSearchParams({ room: groupId }));
}
