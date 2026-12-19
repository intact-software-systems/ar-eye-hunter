import { renderSVG } from 'uqr';

import {
    startDefaultPageReloadAtSafePoint,
    type PageReloadAtSafePoint
} from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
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
import { WorkshopView } from './workshop-view.ts';

export interface OpenWorkshopInput {
    readonly board: DropworksBoard;
    /** The room serves only this computer's loopback address. */
    readonly localOnly: boolean;
    /** The page's lifetime: its end leaves the room. */
    readonly signal: AbortSignal;
}

/**
 * The composition root of a shared workshop: it seats the player, then the board shows the room's round through the
 * view and asks its host through the play. The board's challenge and strokes open an empty room when this seat hosts
 * it first.
 */
export async function openWorkshop(input: OpenWorkshopInput): Promise<Either<WorkshopAdmission.Refusal, null>> {
    // Subscribed before the seat connects: a signal is not stated again to a later subscriber.
    const pageReload = startDefaultPageReloadAtSafePoint(rallar.pageReload);
    const invitation = new URLSearchParams(location.hash.slice(1));
    const entered = await enterWorkshop(invitation.has('room') ? invitation : undefined, input.signal);
    return await entered.fold(
        (refusal) => Promise.resolve(Either.ofLeft<WorkshopAdmission.Refusal, null>(refusal)),
        async (admission) => {
            await startWorkshop({ admission, input, pageReload }, !invitation.has('room'));
            return Either.ofRight<WorkshopAdmission.Refusal, null>(null);
        }
    );
}

interface StartWorkshopInput {
    readonly admission: WorkshopAdmission;
    readonly input: OpenWorkshopInput;
    readonly pageReload: PageReloadAtSafePoint;
}

async function startWorkshop(start: StartWorkshopInput, creating: boolean): Promise<void> {
    const { admission, input, pageReload } = start;
    const { board, localOnly, signal } = input;
    const { session, own, principalId } = admission;
    board.player.pause();
    const drafts = await WorkshopDraft.open(admission.rallar.data, session.roomRef);
    const transport = new WorkshopTransport({
        roomRef: session.roomRef,
        own,
        messages: session.message<WorkshopTransport.Payload>('dropworks'),
        realtime: session.realtime<WorkshopTransport.Payload>({
            laneId: 'realtime',
            waitForReady: false,
            openTimeoutMs: 0
        })
    });
    const view = new WorkshopView({ board, localOnly, pageReload });
    const connection = new WorkshopConnection({
        session,
        own,
        principalId,
        rallar: admission.rallar,
        transport,
        drafts,
        // The host's silence is measured on the page's monotonic clock, which a wall-clock change cannot move.
        timers: { ...createDefaultTimers(), nowMs: () => performance.now() },
        isOnline: () => navigator.onLine,
        initialBoard: board.boardKey,
        initialInk: board.getStrokes().map((stroke) => toDrawingInk(stroke)),
        events: view,
        signal
    });
    board.enterWorkshop(new WorkshopPlay({ connection, view }));
    view.showEntered();
    showRoomEntered(board, session.roomRef.groupId);
    await connection.start();
    if (admission.inviteUrl !== undefined && connection.isConnected()) {
        const inviteUrl = admission.inviteUrl;
        updateInvitation(board, inviteUrl);
        board.page.invitePanel.addEventListener('beforetoggle', (event) => {
            if (event.newState === 'open') {
                updateInvitation(board, inviteUrl);
            }
        }, { signal });
        if (localOnly) {
            board.page.scanInvite.textContent =
                'This room is on this computer only. To invite a phone, start a workshop from a shared HTTPS address.';
        }
        board.page.sharing.hidden = false;
        if (creating) {
            board.page.invitePanel.showPopover();
        }
    }
}

function updateInvitation(board: DropworksBoard, inviteUrl: string): void {
    const url = new URL(inviteUrl);
    const invitation = new URLSearchParams(url.hash.slice(1));
    invitation.set('board', board.boardKey);
    url.hash = invitation.toString();
    if (board.page.invite.value !== url.href) {
        board.page.invite.value = url.href;
        const qr = renderSVG(url.href, { border: 4 });
        board.page.inviteQr.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr);
    }
}

function showRoomEntered(board: DropworksBoard, groupId: string): void {
    board.page.workshopEntry.close();
    board.page.openWorkshop.hidden = true;
    board.page.multiplayer.hidden = true;
    board.page.leaveRoom.hidden = false;
    history.replaceState(null, '', '#' + new URLSearchParams({ room: groupId }));
}
