import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { isLiveRoomSession } from '@shared/api/group-presence/is-live-room-session.ts';
import { computePresentRoomPlayers } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupRef, SessionId } from '@shared/api/group-types.ts';
import {
    decodeRoomView,
    ROOM_VIEW_MAX_BYTES,
    ROOM_VIEW_REPEAT_MS,
    ROOM_VIEW_TOPIC,
    type RoomView
} from '@shared/api/room-viewing/room-view.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type {
    RallarMessage,
    RallarMessageHandle,
    RallarTypedMessageChannel
} from '../../messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '../../messages/rallar-message-operations.ts';
import type { RallarConnectionOperations } from '../../rallar-connection-facade.ts';
import { explicitRoomRef } from '../../state-read/observed-room.ts';
import { toObservedRoomPresence } from '../../state-read/to-observed-room-presence.ts';
import type { RallarRoomSession } from '../rallar-room-contracts.ts';
import type { GroupSnapshot } from '../room-group-state-translation.ts';
import type { RallarRoomViewing } from './rallar-room-viewing.ts';
import { readPresenceEpochMs } from './read-presence-epoch-ms.ts';

/** The least time between two views, however often the game changes. The newest one wins. */
const VIEW_INTERVAL_MS = 250;

/** How often the page looks whether it is its turn and whether a repetition is due. */
const TURN_CHECK_MS = 1_000;

/** A page sends once every page before it was silent for this long: two repetitions, and a second for the way. */
const TAKE_OVER_AFTER_MS = 2 * ROOM_VIEW_REPEAT_MS + 1_000;

export namespace RallarRoomViewSender {
    /** What the sender needs of the browser object; the `rallar` object fits. */
    export interface Browser extends Pick<RallarConnectionOperations, 'deadlineAfter'> {
        session(): AuthSession | undefined;
        readonly messages: Pick<RallarMessagesOperations, 'room'>;
        readonly rooms: { session(room: GroupRef): Pick<RallarRoomSession, 'snapshot'>; };
    }

    export interface Dependencies<State> {
        readonly browser: Browser;
        readonly room: GroupRef;
        /** The room's agreement, started by the page. */
        readonly viewing: Pick<RallarRoomViewing, 'getState' | 'onChange'>;
        /**
         * What everybody may see of the state. Build it from nothing, field by field: what is copied as a whole shows a
         * stranger also what is added to the state later.
         */
        readonly toView: (state: State) => ApiJsonObject;
        /** Their clock counts elapsed time: one that is set back would stop the repetitions. */
        readonly timers: Timers;
        /** The time of day, for who is present and nothing else. */
        readonly nowEpochMs: () => number;
    }

    export type Input<State> = Omit<Dependencies<State>, 'timers' | 'nowEpochMs'>;
}

interface Shown<State> {
    readonly subjectId: string;
    readonly state: State;
}

type UnshownReason = 'not-made' | 'too-large';

/**
 * Sends the public view of a game to the people who watch it from outside the room. Every player's page has one, and the
 * pages need no vote: the page of the player who entered first sends, and the next one does once that one is silent. A
 * player's several pages have a fixed order too. Nothing is sent while the viewing is not open.
 */
export class RallarRoomViewSender<State> {
    private readonly dependencies: RallarRoomViewSender.Dependencies<State>;
    private readonly room: GroupRef;
    private readonly channel: RallarTypedMessageChannel<RoomView>;
    private readonly subscriptions = new SubscriptionScope();
    /** When each page last sent a view of the shown subject, as far as this one heard. */
    private readonly heardAtMs = new Map<SessionId, number>();
    private shown: Shown<State> | null = null;
    private openSinceMs: number | null = null;
    private sent: { readonly text: string; readonly atMs: number; } | null = null;
    private readonly reportedReasons = new Set<UnshownReason>();
    private sending: Pick<RallarMessageHandle, 'cancel'> | null = null;

    constructor(dependencies: RallarRoomViewSender.Dependencies<State>) {
        const { browser, room, viewing, timers } = dependencies;
        this.dependencies = dependencies;
        this.room = explicitRoomRef(room);
        this.channel = browser.messages.room<RoomView>({
            topicId: ROOM_VIEW_TOPIC,
            typeId: ROOM_VIEW_TOPIC,
            roomRef: this.room,
            purpose: 'live',
            access: 'members',
            publication: {
                cadenceMs: VIEW_INTERVAL_MS,
                retainNewest: 1,
                // One view goes at a time. The envelope around it takes some more.
                drain: { messages: 1, bytes: 2 * ROOM_VIEW_MAX_BYTES }
            }
        });
        this.subscriptions
            .add(this.channel.onWs((_, message) => this.hear(message)))
            .add(viewing.onChange(() => this.sendWhenDue()))
            .add(startRepeating({
                timers,
                intervalMs: TURN_CHECK_MS,
                firstRun: 'after-interval',
                run: () => this.sendWhenDue()
            }));
    }

    /** Takes the state that the page shows now. Call it after each change, with the subject that the players agree to. */
    show(subjectId: string, state: State): void {
        if (this.shown?.subjectId !== subjectId) {
            this.heardAtMs.clear();
            this.sent = null;
        }
        this.shown = { subjectId, state };
        this.sendWhenDue();
    }

    /** The page has nothing to show. `show` goes on. */
    hide(): void {
        this.shown = null;
        this.withhold();
    }

    stop(): void {
        this.subscriptions.unsubscribe();
        this.hide();
    }

    private sendWhenDue(): void {
        const { shown } = this;
        const { view: agreement } = this.dependencies.viewing.getState();
        if (shown === null || !agreement?.open || agreement.subjectId !== shown.subjectId) {
            this.withhold();
            return;
        }
        const nowMs = this.dependencies.timers.nowMs();
        this.openSinceMs ??= nowMs;
        if (!this.isOwnTurn(nowMs, this.openSinceMs)) {
            return;
        }
        const made = this.makeView(shown);
        if (made !== null && (this.sent?.text !== made.text || this.sent.atMs + ROOM_VIEW_REPEAT_MS <= nowMs)) {
            this.sent = { text: made.text, atMs: nowMs };
            this.reportTooLarge(made.text);
            void this.send(made.roomView);
        }
    }

    /** Null when the app's function fails: a later state may well have a view. */
    private makeView(
        { subjectId, state }: Shown<State>
    ): { readonly roomView: RoomView; readonly text: string; } | null {
        try {
            const roomView = { subjectId, view: this.dependencies.toView(state) };
            return { roomView, text: JSON.stringify(roomView) };
        }
        catch (error) {
            // The app's message may quote what the state holds.
            this.reportUnshown('not-made', 'because it could not be made:', { name: toError(error).name });
            return null;
        }
    }

    /** The server refuses such a view without a word, and the viewers' picture would just go out. */
    private reportTooLarge(text: string): void {
        const bytes = computeUtf8ByteLength(text);
        if (bytes > ROOM_VIEW_MAX_BYTES) {
            this.reportUnshown('too-large', 'because it is too large:', { bytes, allowed: ROOM_VIEW_MAX_BYTES });
        }
    }

    /** Once for each reason: the same state comes again with every check. */
    private reportUnshown(reason: UnshownReason, cause: string, detail: object): void {
        if (!this.reportedReasons.has(reason)) {
            this.reportedReasons.add(reason);
            console.error(`A public view is not shown, ${cause}`, detail);
        }
    }

    /** Takes back what has not left the page yet, so nothing follows the end of the agreement. */
    private withhold(): void {
        this.openSinceMs = null;
        this.sent = null;
        this.heardAtMs.clear();
        this.sending?.cancel();
        this.sending = null;
    }

    private async send(roomView: RoomView): Promise<void> {
        const { shown } = this;
        try {
            const sending = await this.channel.send(roomView, { resourceId: 'view', strategy: 'ws' });
            if (this.openSinceMs === null || this.shown?.subjectId !== shown?.subjectId) {
                sending.cancel();
                return;
            }
            this.sending = sending;
        }
        catch {
            // A view that the page cannot send now is a lost one, and the next repetition makes up for it.
        }
    }

    /** Whether every page that comes before this one has been silent for long enough. */
    private isOwnTurn(nowMs: number, openSinceMs: number): boolean {
        const { browser, nowEpochMs } = this.dependencies;
        const snapshot = browser.rooms.session(this.room).snapshot();
        const session = browser.session();
        if (!snapshot || !session) {
            return false;
        }
        const pages = computeSendingOrder(snapshot, nowEpochMs());
        const own = pages.indexOf(session.sessionId);
        const before = pages.slice(0, Math.max(own, 0));
        const heardAtMs = Math.max(openSinceMs, ...before.map((page) => this.heardAtMs.get(page) ?? 0));
        return own === 0 || (own > 0 && heardAtMs + own * TAKE_OVER_AFTER_MS <= nowMs);
    }

    private hear({ senderId, payload, raw }: RallarMessage<RoomView>): void {
        const target = readALTargetGroupRef(raw);
        if (target && isSameGroupRef(target, this.room) && readSubjectId(payload) === this.shown?.subjectId) {
            this.heardAtMs.set(senderId, this.dependencies.timers.nowMs());
        }
    }
}

export function createRoomViewSender<State>(input: RallarRoomViewSender.Input<State>): RallarRoomViewSender<State> {
    return new RallarRoomViewSender({
        ...input,
        timers: createDefaultElapsedTimers(),
        nowEpochMs: () => readPresenceEpochMs(input.browser)
    });
}

/** The present players' pages, by when the player entered and then by session: every page computes the same order. */
function computeSendingOrder(snapshot: GroupSnapshot, nowEpochMs: number): readonly SessionId[] {
    const observed = toObservedRoomPresence(snapshot, nowEpochMs);
    return computePresentRoomPlayers(observed, nowEpochMs).flatMap(({ principalId }) =>
        observed.activeSessions
            .filter((session) => session.principalId === principalId && isLiveRoomSession(session, nowEpochMs))
            .map(({ sessionId }) => sessionId)
            .toSorted()
    );
}

function readSubjectId(payload: object): string | null {
    try {
        return decodeRoomView(payload).subjectId;
    }
    catch {
        return null;
    }
}
