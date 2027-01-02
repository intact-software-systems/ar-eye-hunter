import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { RoomShare } from '@shared/api/room-move-lists/room-shares.ts';

import type { SubscribeViewRecovery } from '../../api/subscribe-view-recovery.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import { captureRoomSession } from '../room-session-fence.ts';
import { changeRoomMoveList, readOwnRoomShare, readRoomMoveListPage } from './room-move-list-http-api.ts';
import type { RoomMoveListPlace } from './room-move-list-place.ts';
import { watchRoomMoveList, type RoomMoveListAnswer } from './watch-room-move-list.ts';

export namespace ServerRoomMoveList {
    export interface Browser extends SubscribeViewRecovery.RoomBrowser {
        readonly auth: Pick<RallarAuthFacade, 'onChange'>;
    }
}

/** A move list that runs on Rallar Server, which keeps it when every browser is gone. */
export class ServerRoomMoveList implements RoomMoveListPlace {
    private readonly browser: ServerRoomMoveList.Browser;
    private readonly room: GroupRef;
    private readonly answerListeners = new Set<(answer: RoomMoveListAnswer) => void>();

    constructor(browser: ServerRoomMoveList.Browser, room: GroupRef) {
        this.browser = browser;
        this.room = room;
    }

    async change({ change, requestId, signal }: RoomMoveListPlace.ChangeInput): Promise<RoomMoveListChange.Outcome> {
        const fence = captureRoomSession(() => this.requireSession(), signal);
        const outcome = await changeRoomMoveList({
            room: this.room,
            change,
            requestId,
            session: fence.session,
            signal
        });
        fence.assertCurrent();
        this.answerListeners.forEach((listener) => listener({ change, outcome }));
        return outcome;
    }

    async read(fromNumber: number, signal: AbortSignal | undefined): Promise<RoomMoveList.Read> {
        const fence = captureRoomSession(() => this.requireSession(), signal);
        const page = await readRoomMoveListPage({ room: this.room, fromNumber, session: fence.session, signal });
        fence.assertCurrent();
        return page;
    }

    async readShare(deal: number, signal: AbortSignal | undefined): Promise<RoomShare> {
        const fence = captureRoomSession(() => this.requireSession(), signal);
        const share = await readOwnRoomShare({ room: this.room, deal, session: fence.session, signal });
        fence.assertCurrent();
        return share;
    }

    watch(listener: (update: RoomMoveListPlace.Update) => void, signal: AbortSignal | undefined): () => void {
        return watchRoomMoveList({
            browser: this.browser,
            room: this.room,
            listener,
            signal,
            onAnswer: (answerListener) => {
                this.answerListeners.add(answerListener);
                return () => this.answerListeners.delete(answerListener);
            }
        });
    }

    /** The server runs the list, so no browser has it to give. */
    handOver(): Promise<RoomMoveListPlace.HandOver> {
        return Promise.resolve({ status: 'refused', code: 'not-host' });
    }

    close(): void {
        // The server's part needs no end; a watch ends by its own function.
    }

    private requireSession(): AuthSession {
        const session = this.browser.session();
        if (session === undefined) {
            throw new Error('A room move list requires an auth session.');
        }
        return session;
    }
}
