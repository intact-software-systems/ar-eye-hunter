import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomDeal, RoomShareProof, RoomTake } from '@shared/api/room-move-lists/room-deal.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { RoomRoll } from '@shared/api/room-move-lists/room-roll.ts';
import type { RoomShare } from '@shared/api/room-move-lists/room-shares.ts';

import { explicitRoomRef } from '../../state-read/observed-room.ts';
import type { CreateHostedRoomMoveList, createHostedRoomMoveList } from './host/create-hosted-room-move-list.ts';
import type { RoomMoveListPlace } from './room-move-list-place.ts';
import { ServerRoomMoveList } from './server-room-move-list.ts';

export namespace RallarRoomMoveList {
    /** What the list needs of the browser object; the `rallar` object fits. */
    export type Browser = ServerRoomMoveList.Browser & CreateHostedRoomMoveList.Browser;

    export interface Options {
        /**
         * Where the list runs. `server`: Rallar Server keeps every move. With `createHostedRoomMoveList` from
         * `./host/create-hosted-room-move-list.ts` the browser of the room's director runs it and the moves go between
         * the players; only a page that imports it loads that code. Every page of one room chooses the same.
         */
        readonly place: 'server' | typeof createHostedRoomMoveList;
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
        /** Opens only while exactly this many players are present. Absent: with whoever is present. */
        readonly seatCount?: number;
    }

    export interface AppendInput extends ChangeInput {
        readonly expectedNumber: number;
        readonly value: ApiJsonValue;
        /** What the move says about this seat's own share of a deal. Every member can read it. */
        readonly proof?: RoomShareProof;
        /**
         * What this seat takes from the pile of a deal, into its own share. Every member reads how many it took and from
         * which deal, and nobody else what. A list in the host's browser refuses it with `server-only`.
         */
        readonly take?: RoomTake;
        /**
         * Dice for this move. The server draws their values once it has the move, and every member reads them in `rolled`
         * of the accepted one. A list in the host's browser refuses them with `server-only`.
         */
        readonly roll?: RoomRoll;
        /**
         * The seats that wait for this move. The server tells each of them that is away, on the devices it enabled with
         * `enableRoomTurnAlerts`. A list in the host's browser refuses them with `alerts-need-server`.
         */
        readonly alertSeats?: readonly RoomMoveList.Seat['seat'][];
    }

    /** The server shuffles the values and gives every seat `handSize` of them. The rest is the pile of this deal. */
    export interface DealInput extends ChangeInput, RoomDeal {
        readonly expectedNumber: number;
    }

    export interface PassInput extends ChangeInput {
        readonly deal: number;
        readonly values: readonly string[];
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
            : place(browser, roomRef);
    }

    /** Opens a list for the room's present players, or returns the list that already has this id. */
    open({ requestId, signal, ...opening }: RallarRoomMoveList.OpenInput): RallarRoomMoveList.Answer<'opened'> {
        return this.change({ action: 'open', ...opening }, 'opened', { requestId, signal });
    }

    append(
        { requestId, signal, alertSeats = [], ...move }: RallarRoomMoveList.AppendInput
    ): RallarRoomMoveList.Answer<'appended'> {
        const alerted = alertSeats.length === 0 ? {} : { alertSeats };
        return this.change({ action: 'append', ...move, ...alerted }, 'appended', { requestId, signal });
    }

    /** Deals hidden values. Only a list on the server takes it. */
    deal({ requestId, signal, ...deal }: RallarRoomMoveList.DealInput): RallarRoomMoveList.Answer<'appended'> {
        return this.change({ action: 'deal', ...deal }, 'appended', { requestId, signal });
    }

    /** Passes values of this seat's share on. Nobody receives any before every seat has passed. */
    pass({ requestId, signal, ...pass }: RallarRoomMoveList.PassInput): RallarRoomMoveList.Answer<'appended'> {
        return this.change({ action: 'pass', ...pass }, 'appended', { requestId, signal });
    }

    /** Reports the result this seat saw after the list's last move. */
    report({ requestId, signal, ...report }: RallarRoomMoveList.ReportInput): RallarRoomMoveList.Answer<'reported'> {
        return this.change({ action: 'report', ...report }, 'reported', { requestId, signal });
    }

    /** Reads one page of the room's current list. With a host it is this browser's own copy. */
    read({ fromNumber = 1, signal }: RallarRoomMoveList.ReadOptions = {}): Promise<RoomMoveList.Read> {
        return this.place.read(fromNumber, signal);
    }

    /**
     * Reads what this seat holds of the deal with this entry number. It changes when the last seat has passed and when this
     * seat takes from the pile.
     */
    readShare(deal: number, { signal }: { readonly signal?: AbortSignal; } = {}): Promise<RoomShare> {
        return this.place.readShare(deal, signal);
    }

    /** Delivers each move once and in order until the returned function is called. Start it after entering the room. */
    watch(
        listener: (update: RoomMoveListPlace.Update) => void,
        { signal }: { readonly signal?: AbortSignal; } = {}
    ): () => void {
        return this.place.watch(listener, signal);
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
        { requestId, signal }: Pick<RallarRoomMoveList.OpenInput, 'requestId' | 'signal'>
    ): RallarRoomMoveList.Answer<Accepted> {
        const answer = await this.place.change({ change, requestId, signal });
        if (answer.status !== accepted && answer.status !== 'refused' && answer.status !== 'unanswered') {
            throw new Error('The room move list answered another change.');
        }
        return answer as Awaited<RallarRoomMoveList.Answer<Accepted>>;
    }
}
