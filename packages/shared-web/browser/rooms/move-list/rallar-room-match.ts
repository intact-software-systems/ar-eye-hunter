import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isGroupSpectator } from '@shared/api/group-spectating.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveRequest } from '@shared/api/room-move-lists/compute-requested-room-move.ts';
import {
    computePresentRoomPlayers,
    hasEnoughRoomPlayers,
    isPresentRoomPlayer
} from '@shared/api/room-move-lists/present-room-players.ts';
import type { RoomDeal, RoomShareProof } from '@shared/api/room-move-lists/room-deal.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';

import { notifyListener } from '../../messages/rallar-listener-delivery.ts';
import { explicitRoomRef } from '../../state-read/observed-room.ts';
import type { GroupSnapshot } from '../room-group-state-translation.ts';
import { toObservedRoomPresence } from './host/to-observed-room-presence.ts';
import { computeRoomMatchView, type RoomMatchView } from './match/compute-room-match-view.ts';
import { resolveRoomMatchChange } from './match/resolve-room-match-change.ts';
import { RoomMatchRequest } from './match/room-match-request.ts';
import {
    NO_ROOM_MATCH_STATE,
    resolveDueShare,
    toNextRoomMatchListId,
    toRoomMatchState,
    type RoomMatchRules,
    type RoomMatchState
} from './match/room-match-state.ts';
import { endLapsedWishes, mayPlayRoomMatchAgain } from './match/room-match-wishes.ts';
import { RoomShareReader } from './match/room-share-reader.ts';
import { RallarRoomMoveList } from './rallar-room-move-list.ts';

export namespace RallarRoomMatch {
    export interface Dependencies {
        readonly list: Pick<RallarRoomMoveList, RoomMoveListChange['action'] | 'readShare' | 'watch' | 'close'>;
        readonly timers: Timers;
        readonly session: () => AuthSession | undefined;
        readonly readSnapshot: () => GroupSnapshot | undefined;
        readonly nowEpochMs: () => number | undefined;
        readonly isSocketOpen: () => boolean;
        /** Calls the listener when the room, its players or this page's connection changed. */
        readonly onRoomChange: (listener: () => void) => () => void;
    }

    export type Options = RallarRoomMoveList.Options & RoomMatchRules;
}

/**
 * One match of a room, such as an event's court, over the room's move list. It opens the list once the room is full, or
 * when a player starts it if the rules name a minimum. It sends this player's start and moves until each is answered, and
 * reports the result by itself. Any page may close or stand still at any time: it shows the whole match when it is back.
 * Close it when the page leaves the room.
 */
export class RallarRoomMatch {
    private readonly dependencies: RallarRoomMatch.Dependencies;
    private readonly rules: RoomMatchRules;
    private readonly request: RoomMatchRequest;
    private readonly shares: RoomShareReader;
    private readonly listeners = new Set<(view: RoomMatchView) => void>();
    private readonly subscriptions = new SubscriptionScope();
    private state: RoomMatchState = NO_ROOM_MATCH_STATE;
    private view: RoomMatchView;

    constructor(dependencies: RallarRoomMatch.Dependencies, rules: RoomMatchRules) {
        const { list, timers, onRoomChange } = dependencies;
        this.dependencies = dependencies;
        this.rules = rules;
        this.request = new RoomMatchRequest({
            list,
            timers,
            onRefused: (code) => this.updateRefused(code),
            onUnanswered: () => this.updateUnansweredChange()
        });
        this.shares = new RoomShareReader({
            list,
            timers,
            onShare: (share, version) => this.update({ ...this.state, held: { share, version } })
        });
        this.view = computeRoomMatchView(this.state, rules);
        this.subscriptions
            .add(onRoomChange(() => this.update(this.state)))
            .add(list.watch((update) => this.update(toRoomMatchState(this.state, update))));
        this.update(this.state);
    }

    /** The same object until something changes. */
    getView(): RoomMatchView {
        return this.view;
    }

    /** Calls the listener with each later view until the returned function is called. */
    onChange(listener: (view: RoomMatchView) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Starts the match with the players present now. It does nothing while the view's `canStart` is false. Without an
     * answer it goes out again, until this page loses its connection or its place, or too few players are present.
     */
    start(): void {
        if (this.view.canStart) {
            this.update({ ...this.state, isStarting: true, refusal: null });
        }
    }

    /**
     * Plays this player's move after the moves shown now. `proof` says what it claims about this player's own share, and
     * the server refuses a false one. Like the methods
     * below, it does nothing while an earlier one is on its way.
     */
    play(value: ApiJsonValue, proof?: RoomShareProof): void {
        this.send((list) => ({
            action: 'append',
            ...toNextPlace(list),
            value,
            ...(proof === undefined ? {} : { proof })
        }));
    }

    /**
     * Plays this player's move at the next free place, whatever the other seats send meanwhile. Only for a move that stays
     * right after any other, such as an answer in a quiz. Moves that are sent at the same moment then all count at once.
     */
    playAnywhere(value: ApiJsonValue): void {
        this.send(({ listId }) => ({ action: 'append', listId, value }));
    }

    /** Deals the values. Another player's deal can come first, and then this one is dropped without a word. */
    deal(deal: RoomDeal): void {
        this.send((list) => ({ action: 'deal', ...toNextPlace(list), ...deal }));
    }

    /** Passes values of this player's share of a deal, whatever the other seats send meanwhile. */
    pass(deal: number, values: readonly string[]): void {
        this.send(({ listId }) => ({ action: 'pass', listId, deal, values }));
    }

    /**
     * Opens the next list after a match that is finished or that all its players left, in a room that plays one match after
     * another, with the players present once there are enough. This page's report on a finished match goes first. Every
     * other page follows to the next list. It does nothing while the view's `canPlayAgain` is false. The wish ends when a
     * player of an unfinished match is back first.
     */
    playAgain(): void {
        const { list } = this.state;
        if (list !== null && mayPlayRoomMatchAgain(this.state, this.rules)) {
            this.update({ ...this.state, nextListId: toNextRoomMatchListId(list) });
        }
    }

    close(): void {
        this.subscriptions.unsubscribe();
        this.request.stop();
        this.shares.stop();
        this.listeners.clear();
        this.dependencies.list.close();
    }

    private send(toRequest: (list: RoomMoveList) => RoomMoveRequest): void {
        const { list, ownChange } = this.state;
        if (list !== null && ownChange === null && this.view.status === 'playing') {
            this.request.forgetEarlier();
            this.update({
                ...this.state,
                refusal: null,
                ownChange: { request: toRequest(list), afterNumber: list.lastNumber, isUnanswered: false }
            });
        }
    }

    private update(state: RoomMatchState): void {
        this.state = endLapsedWishes({
            ...state,
            ...this.readRoom(),
            isSocketOpen: this.dependencies.isSocketOpen()
        }, this.rules);
        this.request.setDue(resolveRoomMatchChange(this.state, this.rules));
        this.shares.setDue(resolveDueShare(this.state, this.rules));
        const view = computeRoomMatchView(this.state, this.rules);
        if (!jsonEquals(view, this.view)) {
            this.view = view;
            this.listeners.forEach((listener) => notifyListener(listener, view));
        }
    }

    private readRoom(): Pick<
        RoomMatchState,
        | 'principalId'
        | 'isPresentPlayer'
        | 'isWatching'
        | 'presentPlayerIds'
        | 'capacity'
        | 'isFull'
        | 'hasEnoughPlayers'
    > {
        const session = this.dependencies.session();
        const principalId = session?.clientId;
        const observed = this.dependencies.readSnapshot();
        const nowEpochMs = this.dependencies.nowEpochMs();
        if (observed === undefined || nowEpochMs === undefined) {
            // The browser forgets a room that it has not heard of for a minute, and the page keeps what it showed.
            const { isWatching, presentPlayerIds, capacity } = this.state;
            return {
                principalId,
                isPresentPlayer: false,
                isWatching,
                presentPlayerIds,
                capacity,
                isFull: false,
                hasEnoughPlayers: false
            };
        }
        const snapshot = toObservedRoomPresence(observed, nowEpochMs);
        const { group } = snapshot;
        const players = computePresentRoomPlayers(snapshot, nowEpochMs);
        const playerCount = players.length;
        const isFull = playerCount === group.maxMembers;
        const { minimumPlayers } = this.rules;
        return {
            principalId,
            isPresentPlayer: session !== undefined && isPresentRoomPlayer(
                snapshot,
                { roomRef: group, principalId: session.clientId, sessionId: session.sessionId },
                nowEpochMs
            ),
            isWatching: isGroupSpectator(snapshot.members.find((member) => member.principalId === principalId)),
            presentPlayerIds: players.map((member) => member.principalId),
            capacity: group.maxMembers ?? 0,
            isFull,
            hasEnoughPlayers: minimumPlayers === undefined
                ? isFull
                : playerCount >= minimumPlayers && hasEnoughRoomPlayers(group, playerCount)
        };
    }

    /**
     * A page that is not back in the room yet sends its change again. After a `number-conflict` the list shows which move
     * has the number, and that can be this one after a lost answer. After `pass-closed` the list shows this player's
     * earlier pass. After `list-in-use` the unfinished match goes on, because one of its players is back. Another refusal is
     * final for a change and a start.
     */
    private updateRefused(code: RoomMoveListChange.Refusal): void {
        const { isStarting, ownChange, nextListId } = this.state;
        if (code === 'not-present-player') {
            this.updateUnansweredChange();
        }
        else if (code === 'list-in-use' && nextListId !== null) {
            this.update({ ...this.state, nextListId: null });
        }
        else if (code !== 'number-conflict' && (isStarting || ownChange)) {
            this.update({
                ...this.state,
                isStarting: false,
                ownChange: null,
                refusal: code === 'pass-closed' ? null : code
            });
        }
    }

    private updateUnansweredChange(): void {
        const { ownChange } = this.state;
        if (ownChange) {
            this.update({ ...this.state, ownChange: { ...ownChange, isUnanswered: true } });
        }
    }
}

function toNextPlace(
    { listId, lastNumber }: RoomMoveList
): Pick<RoomMoveListChange.Deal, 'listId' | 'expectedNumber'> {
    return { listId, expectedNumber: lastNumber + 1 };
}

/** The `rallar` object fits as the browser. */
export function createRallarRoomMatch(
    browser: RallarRoomMoveList.Browser,
    room: GroupRef,
    { place, ...rules }: RallarRoomMatch.Options
): RallarRoomMatch {
    const roomRef = explicitRoomRef(room);
    return new RallarRoomMatch({
        list: new RallarRoomMoveList(browser, roomRef, { place }),
        timers: createDefaultTimers(),
        session: () => browser.session(),
        readSnapshot: () => browser.rooms.session(roomRef).snapshot(),
        nowEpochMs: () => browser.deadlineAfter(0),
        isSocketOpen: () => browser.ws.status().isOpen,
        onRoomChange: (listener) => {
            const subscriptions = new SubscriptionScope()
                .add(browser.rooms.onChange(listener, { emitCurrent: false }))
                .add(browser.ws.onLifecycle(listener, { emitCurrent: false }));
            return () => subscriptions.unsubscribe();
        }
    }, rules);
}
