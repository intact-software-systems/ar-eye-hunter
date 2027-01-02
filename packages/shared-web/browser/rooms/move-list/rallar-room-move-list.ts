import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { explicitRoomRef } from '../../state-read/observed-room.ts';
import { createHostedRoomMoveList, type CreateHostedRoomMoveList } from './host/create-hosted-room-move-list.ts';
import type { RoomMoveListPlace } from './room-move-list-place.ts';
import { ServerRoomMoveList } from './server-room-move-list.ts';

export namespace RallarRoomMoveList {
    /** What the list needs of the browser object; the `rallar` object fits. */
    export type Browser = ServerRoomMoveList.Browser & CreateHostedRoomMoveList.Browser;

    export interface Options {
        /**
         * Where the list runs. `server`: Rallar Server keeps every move. `host`: the browser of the room's director runs
         * it and the moves go between the players. Every page of one room chooses the same.
         */
        readonly place: RoomMoveListPlace.Name;
    }

    export type Answer<Accepted extends RoomMoveListChange.Outcome['status']> = Promise<
        | Extract<RoomMoveListChange.Outcome, { status: Accepted; }>
        | RoomMoveListChange.Refused
        | RoomMoveListPlace.Unanswered
    >;

    interface ChangeInput {
        readonly listId: string;
        /** Reuse the same request ID to retry one change after a lost answer: the server then answers the same again. */
        readonly requestId: string;
        readonly signal?: AbortSignal;
    }

    export interface OpenInput extends ChangeInput {
        /** Names the rules and their version. The server only compares it. */
        readonly rulesId: string;
        /** The list opens only with exactly this many players present, else `players-missing`; absent when any number will do. */
        readonly playerCount?: number;
    }

    export interface AppendInput extends ChangeInput {
        readonly expectedNumber: number;
        readonly value: ApiJsonValue;
        /**
         * The seats that wait for this move. The server tells each of them that is away, on the devices it enabled with
         * `enableRoomTurnAlerts`. A list in the host's browser refuses them with `alerts-need-server`.
         */
        readonly alertSeats?: readonly RoomMoveList.Seat['seat'][];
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

/** One room's shared move list and the result its players report. Whoever runs it judges no move, turn or result. */
export class RallarRoomMoveList {
    private readonly place: RoomMoveListPlace;

    constructor(browser: RallarRoomMoveList.Browser, room: GroupRef, { place }: RallarRoomMoveList.Options) {
        const roomRef = explicitRoomRef(room);
        this.place = place === 'server'
            ? new ServerRoomMoveList(browser, roomRef)
            : createHostedRoomMoveList(browser, roomRef);
    }

    /** Opens a list for the room's present players, or returns the list that already has this id. */
    open(
        { requestId, signal, ...opening }: RallarRoomMoveList.OpenInput
    ): RallarRoomMoveList.Answer<'opened'> {
        return this.change({ action: 'open', ...opening }, 'opened', { requestId, signal });
    }

    append(
        { listId, expectedNumber, value, alertSeats = [], ...options }: RallarRoomMoveList.AppendInput
    ): RallarRoomMoveList.Answer<'appended'> {
        const append = { action: 'append', listId, expectedNumber, value } as const;
        return this.change(alertSeats.length === 0 ? append : { ...append, alertSeats }, 'appended', options);
    }

    /** Reports the result this seat saw after the list's last move. */
    report(
        { listId, lastNumber, value, ...options }: RallarRoomMoveList.ReportInput
    ): RallarRoomMoveList.Answer<'reported'> {
        return this.change({ action: 'report', listId, lastNumber, value }, 'reported', options);
    }

    /** Reads one page of the room's current list. With a host it is this browser's own copy. */
    read({ fromNumber = 1, signal }: RallarRoomMoveList.ReadOptions = {}): Promise<RoomMoveList.Read> {
        return this.place.read(fromNumber, signal);
    }

    /** Delivers each move once and in order until the returned function is called. Start it after entering the room. */
    watch(
        listener: (update: RoomMoveListPlace.Update) => void,
        { signal }: { readonly signal?: AbortSignal; } = {}
    ): () => void {
        signal?.throwIfAborted();
        const stop = this.place.watch(listener);
        signal?.addEventListener('abort', stop, { once: true });
        // The listener can abort during its first delivery, before the line above.
        if (signal?.aborted) {
            stop();
        }
        return () => {
            signal?.removeEventListener('abort', stop);
            stop();
        };
    }

    /** The host resigns: another player's browser gets the whole list and then becomes the host. */
    handOver(input: RoomMoveListPlace.HandOverInput): Promise<RoomMoveListPlace.HandOver> {
        return this.place.handOver(input);
    }

    /**
     * Ends this page's part in a hosted list, for good: every later call fails. A host calls `handOver` first, because
     * after one that only closes the others wait a minute for the next host.
     */
    close(): void {
        this.place.close();
    }

    private async change<Accepted extends 'opened' | 'appended' | 'reported'>(
        change: RoomMoveListChange,
        accepted: Accepted,
        { requestId, signal }: Omit<RallarRoomMoveList.OpenInput, 'listId' | 'rulesId'>
    ): RallarRoomMoveList.Answer<Accepted> {
        const answer = await this.place.change({ change, requestId, signal });
        if (answer.status !== accepted && answer.status !== 'refused' && answer.status !== 'unanswered') {
            throw new Error('The room move list answered another change.');
        }
        return answer as Awaited<RallarRoomMoveList.Answer<Accepted>>;
    }
}
