import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { computePresentRoomPlayers } from '@shared/api/room-move-lists/present-room-players.ts';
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
    toRoomMatchState,
    type RoomMatchRules,
    type RoomMatchState
} from './match/room-match-state.ts';
import { RallarRoomMoveList } from './rallar-room-move-list.ts';

export namespace RallarRoomMatch {
    export interface Dependencies {
        readonly list: Pick<RallarRoomMoveList, 'open' | 'append' | 'report' | 'watch' | 'close'>;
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
 * One match of a full room, such as an event's court, over the room's move list. It opens the list once every player is
 * present, sends this player's moves until each is answered, and reports the result by itself. Any page may close or stand
 * still at any time: it shows the whole match when it is back. Close it when the page leaves the room.
 */
export class RallarRoomMatch {
    private readonly dependencies: RallarRoomMatch.Dependencies;
    private readonly rules: RoomMatchRules;
    private readonly request: RoomMatchRequest;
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
            onRefused: (code) => this.updateRefusedMove(code),
            onUnanswered: () => this.updateUnansweredMove()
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
     * Plays this player's move after the moves shown now. It does nothing while an earlier one is on its way. The server
     * tells the away players of `alertSeats` about it; without them it tells nobody.
     */
    play(value: ApiJsonValue, alertSeats: readonly RoomMoveList.Seat['seat'][] = []): void {
        const { list, ownMove } = this.state;
        if (list === null || ownMove !== null || this.view.status !== 'playing') {
            return;
        }
        this.update({
            ...this.state,
            refusal: null,
            ownMove: { value, alertSeats, expectedNumber: list.lastNumber + 1, isUnanswered: false }
        });
    }

    close(): void {
        this.subscriptions.unsubscribe();
        this.request.stop();
        this.listeners.clear();
        this.dependencies.list.close();
    }

    private update(state: RoomMatchState): void {
        const { session, isSocketOpen } = this.dependencies;
        this.state = {
            ...state,
            principalId: session()?.clientId,
            fullRoomPlayerCount: this.readFullRoomPlayerCount(),
            isSocketOpen: isSocketOpen()
        };
        this.request.setDue(resolveRoomMatchChange(this.state, this.rules));
        const view = computeRoomMatchView(this.state, this.rules);
        if (!jsonEquals(view, this.view)) {
            this.view = view;
            this.listeners.forEach((listener) => notifyListener(listener, view));
        }
    }

    private readFullRoomPlayerCount(): number | null {
        const snapshot = this.dependencies.readSnapshot();
        const nowEpochMs = this.dependencies.nowEpochMs();
        if (snapshot === undefined || nowEpochMs === undefined) {
            return null;
        }
        const players = computePresentRoomPlayers(toObservedRoomPresence(snapshot, nowEpochMs), nowEpochMs);
        return players.length === snapshot.group.maxMembers ? players.length : null;
    }

    /**
     * A page that is not back in the room yet sends its move again. After a `number-conflict` the list shows which move
     * has the number, and that can be this one after a lost answer. Another refusal is final.
     */
    private updateRefusedMove(code: RoomMoveListChange.Refusal): void {
        if (code === 'not-present-player') {
            this.updateUnansweredMove();
        }
        else if (code !== 'number-conflict' && this.state.ownMove) {
            this.update({ ...this.state, ownMove: null, refusal: code });
        }
    }

    private updateUnansweredMove(): void {
        const { ownMove } = this.state;
        if (ownMove) {
            this.update({ ...this.state, ownMove: { ...ownMove, isUnanswered: true } });
        }
    }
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
