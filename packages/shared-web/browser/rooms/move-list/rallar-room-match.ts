import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef, PrincipalId } from '@shared/api/group-types.ts';
import type { RoomMoveRequest } from '@shared/api/room-move-lists/compute-requested-room-move.ts';
import { computePresentRoomPlayers } from '@shared/api/room-move-lists/present-room-players.ts';
import type { RoomDeal } from '@shared/api/room-move-lists/room-deal.ts';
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

    /** What the list learns of a move besides its value. */
    export type MoveFacts = Pick<RoomMoveListChange.Append, 'proof' | 'take' | 'roll'>;

    export type Options = RallarRoomMoveList.Options & RoomMatchRules;
}

/**
 * One match of a full room, such as an event's court, over the room's move list. It opens the list once every player is
 * present, sends this player's moves until each is answered, and reports the result by itself. Any page may close or stand
 * still at any time: it shows the whole match when it is back. Close it when the page leaves the room.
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
            onRefused: (code) => this.updateRefusedChange(code),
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
     * Plays this player's move after the moves shown now. `proof` says what it claims about this player's own share, and
     * the server refuses a false one. `take` moves values from a deal's pile into that share. `roll` asks the server for
     * dice, whose values come with the move as `rolled`. Like `deal` and `pass`, it does nothing while an earlier one is on
     * its way.
     */
    play(value: ApiJsonValue, facts: RallarRoomMatch.MoveFacts = {}): void {
        this.send((list) => ({ action: 'append', ...toNextPlace(list), value, ...facts }));
    }

    /** Deals the values. Another player's deal can come first, and then this one is dropped without a word. */
    deal(deal: RoomDeal): void {
        this.send((list) => ({ action: 'deal', ...toNextPlace(list), ...deal }));
    }

    /** Passes values of this player's share of a deal, whatever the other seats send meanwhile. */
    pass(deal: number, values: readonly string[]): void {
        this.send(({ listId }) => ({ action: 'pass', listId, deal, values }));
    }

    /** Opens the next list after a finished match, in a room that plays one match after another. */
    playAgain(): void {
        const { list } = this.state;
        if (this.rules.matchId === null && list !== null && list.result !== null) {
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
            this.update({
                ...this.state,
                refusal: null,
                ownChange: { request: toRequest(list), isUnanswered: false }
            });
        }
    }

    private update(state: RoomMatchState): void {
        const { session, isSocketOpen } = this.dependencies;
        const principalId = session()?.clientId;
        this.state = { ...state, principalId, ...this.readPlayers(principalId), isSocketOpen: isSocketOpen() };
        this.request.setDue(resolveRoomMatchChange(this.state, this.rules));
        this.shares.setDue(resolveDueShare(this.state, this.rules));
        const view = computeRoomMatchView(this.state, this.rules);
        if (!jsonEquals(view, this.view)) {
            this.view = view;
            this.listeners.forEach((listener) => notifyListener(listener, view));
        }
    }

    private readPlayers(
        principalId: PrincipalId | undefined
    ): Pick<RoomMatchState, 'capacity' | 'isFull' | 'isPlayer'> {
        const snapshot = this.dependencies.readSnapshot();
        const nowEpochMs = this.dependencies.nowEpochMs();
        if (snapshot === undefined || nowEpochMs === undefined) {
            return { capacity: 0, isFull: false, isPlayer: false };
        }
        const players = computePresentRoomPlayers(toObservedRoomPresence(snapshot, nowEpochMs), nowEpochMs);
        const { maxMembers } = snapshot.group;
        return {
            capacity: maxMembers ?? 0,
            isFull: players.length === maxMembers,
            isPlayer: players.some((player) => player.principalId === principalId)
        };
    }

    /**
     * A page that is not back in the room yet sends its move again. After a `number-conflict` the list shows which move
     * has the number, and that can be this one after a lost answer. After `pass-closed` the list shows this player's
     * earlier pass. Another refusal is final.
     */
    private updateRefusedChange(code: RoomMoveListChange.Refusal): void {
        if (code === 'not-present-player') {
            this.updateUnansweredChange();
        }
        else if (code !== 'number-conflict' && this.state.ownChange) {
            this.update({ ...this.state, ownChange: null, refusal: code === 'pass-closed' ? null : code });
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
): Pick<RoomMoveListChange.Append, 'listId' | 'expectedNumber'> {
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
