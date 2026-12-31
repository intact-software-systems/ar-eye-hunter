import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import type { SubscribeViewRecovery } from '../../api/subscribe-view-recovery.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import { explicitRoomRef } from '../../state-read/observed-room.ts';
import { captureRoomSession } from '../room-session-fence.ts';
import { changeRoomMoveList, readRoomMoveListPage } from './room-move-list-http-api.ts';
import { watchRoomMoveList } from './watch-room-move-list.ts';

export namespace RallarRoomMoveList {
    /** What the list needs of the browser object; the `rallar` object fits. */
    export interface Browser extends SubscribeViewRecovery.RoomBrowser {
        readonly auth: Pick<RallarAuthFacade, 'onChange'>;
    }

    export type Update =
        /** `moves` holds only moves not delivered before. A list with another id or opening time starts again at move one. */
        | {
            readonly status: 'current';
            readonly list: RoomMoveList | null;
            readonly moves: readonly RoomMoveList.Move[];
        }
        /** The list could not be read just now; nothing delivered before is withdrawn. */
        | { readonly status: 'stale'; readonly error: string | null; };

    interface ChangeInput {
        readonly listId: string;
        /** Reuse the same request ID to retry one change after a lost answer: the server then answers the same again. */
        readonly requestId: string;
        readonly signal?: AbortSignal;
    }

    export interface OpenInput extends ChangeInput {
        /** Names the rules and their version. The server only compares it. */
        readonly rulesId: string;
    }

    export interface AppendInput extends ChangeInput {
        readonly expectedNumber: number;
        readonly value: ApiJsonValue;
    }

    export interface ReportInput extends ChangeInput {
        readonly lastNumber: number;
        readonly value: ApiJsonValue;
    }

    export interface ReadOptions {
        /** The first move wanted; the list starts at one. */
        readonly fromNumber?: number;
        readonly signal?: AbortSignal;
    }
}

/** One room's shared move list and the result its players report. The server never judges a move, a turn or a result. */
export class RallarRoomMoveList {
    private readonly browser: RallarRoomMoveList.Browser;
    private readonly room: GroupRef;

    constructor(browser: RallarRoomMoveList.Browser, room: GroupRef) {
        this.browser = browser;
        this.room = explicitRoomRef(room);
    }

    /** Opens a list for the room's present players, or returns the list that already has this id. */
    open(
        { listId, rulesId, ...options }: RallarRoomMoveList.OpenInput
    ): Promise<RoomMoveListChange.Opened | RoomMoveListChange.Refused> {
        return this.change({ action: 'open', listId, rulesId }, 'opened', options);
    }

    append(
        { listId, expectedNumber, value, ...options }: RallarRoomMoveList.AppendInput
    ): Promise<RoomMoveListChange.Appended | RoomMoveListChange.Refused> {
        return this.change({ action: 'append', listId, expectedNumber, value }, 'appended', options);
    }

    /** Reports the result this seat saw after the list's last move. */
    report(
        { listId, lastNumber, value, ...options }: RallarRoomMoveList.ReportInput
    ): Promise<RoomMoveListChange.Reported | RoomMoveListChange.Refused> {
        return this.change({ action: 'report', listId, lastNumber, value }, 'reported', options);
    }

    /** Reads one page of the room's current list. */
    async read({ fromNumber = 1, signal }: RallarRoomMoveList.ReadOptions = {}): Promise<RoomMoveList.Read> {
        const fence = captureRoomSession(() => this.requireSession(), signal);
        const page = await readRoomMoveListPage({ room: this.room, fromNumber, session: fence.session, signal });
        fence.assertCurrent();
        return page;
    }

    /** Delivers each move once and in order until the returned function is called. Start it after entering the room. */
    watch(
        listener: (update: RallarRoomMoveList.Update) => void,
        { signal }: { readonly signal?: AbortSignal; } = {}
    ): () => void {
        return watchRoomMoveList({ browser: this.browser, room: this.room, listener, signal });
    }

    private async change<Accepted extends 'opened' | 'appended' | 'reported'>(
        change: RoomMoveListChange,
        accepted: Accepted,
        { requestId, signal }: Omit<RallarRoomMoveList.OpenInput, 'listId' | 'rulesId'>
    ): Promise<Extract<RoomMoveListChange.Outcome, { status: Accepted; }> | RoomMoveListChange.Refused> {
        const fence = captureRoomSession(() => this.requireSession(), signal);
        const outcome = await changeRoomMoveList({
            room: this.room,
            change,
            requestId,
            session: fence.session,
            signal
        });
        fence.assertCurrent();
        if (outcome.status !== accepted && outcome.status !== 'refused') {
            throw new Error('The room move list answered another change.');
        }
        return outcome as Extract<RoomMoveListChange.Outcome, { status: Accepted; }> | RoomMoveListChange.Refused;
    }

    private requireSession(): AuthSession {
        const session = this.browser.session();
        if (session === undefined) {
            throw new Error('A room move list requires an auth session.');
        }
        return session;
    }
}
