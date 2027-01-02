import { useEffect, useEffectEvent, useState } from 'react';

import {
    createRoomViewSender,
    type RallarRoomViewSender
} from '@shared-web/browser/rooms/viewing/rallar-room-view-sender.ts';
import { RallarRoomViewing } from '@shared-web/browser/rooms/viewing/rallar-room-viewing.ts';
import { readPresenceEpochMs } from '@shared-web/browser/rooms/viewing/read-presence-epoch-ms.ts';
import { computeRoomPlayers } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

/** What the hook needs of the browser object; the `rallar` object fits. */
type RoomViewingBrowser = RallarRoomViewing.Browser & RallarRoomViewSender.Browser;

interface UseRoomViewingInput<State> extends Pick<RallarRoomViewSender.Input<State>, 'room' | 'toView'> {
    readonly browser: RoomViewingBrowser;
    /**
     * What the players agree to show, by the app's own id, for example the match on this page. Null while the page cannot
     * show anything: it then sends nothing and takes no agreement, and an earlier one can still be taken back.
     */
    readonly subjectId: string | null;
    /** The newest state of that subject. A change is a new object. */
    readonly state: State;
}

/** What the page knows of the room's viewing. `RoomViewingPanel` shows it. */
export interface RoomViewingControls {
    /** Null until it is read. */
    readonly view: RoomViewing.Member | null;
    /** The player's own change that is on its way. */
    readonly underWay: RoomViewingChange['action'] | null;
    /** The player's own change whose answer was lost, until a read shows what became of it. */
    readonly unanswered: RoomViewingChange['action'] | null;
    /** True also while nothing can be read, when this player may have agreed. */
    readonly canWithdraw: boolean;
    readonly error: string | null;
    /** What the page shows now; the players may have agreed to something else. */
    readonly subjectId: string | null;
    /** False for a spectator, and for anybody else who is no player of the room. */
    readonly isPlayer: boolean;
    readonly agree: () => void;
    readonly withdraw: () => void;
}

/** How often the page looks whether this is a player: a guest's seat begins and ends by a clock it may learn late. */
const PLAYER_CHECK_MS = 1_000;

interface Decision {
    readonly action: RoomViewingChange['action'];
    readonly subjectId: string | null;
    /** What the page had read when the player decided. */
    readonly seen: RoomViewing.Member | null;
}

interface KnownViewing {
    readonly state: ReturnType<RallarRoomViewing['getState']>;
    /** Stays when a later read fails. */
    readonly lastView: RoomViewing.Member | null;
    /** The last one, until it is known what became of it. */
    readonly decision: Decision | null;
    readonly isPlayer: boolean;
}

const NOTHING_KNOWN: KnownViewing = {
    state: { view: null, busy: false, retryPending: false, error: null },
    lastView: null,
    decision: null,
    isPlayer: false
};

interface OpenedViewing<State> {
    readonly viewing: RallarRoomViewing;
    readonly sender: RallarRoomViewSender<State>;
}

/**
 * Owns the agreement to show this room and sends its public view while it is open. Use it once, in the component that
 * lives as long as the player is in the room: closing the panel must not stop the view.
 */
export function useRoomViewing<State>(
    { browser, room, toView, subjectId, state }: UseRoomViewingInput<State>
): RoomViewingControls {
    const { applicationId, workspaceId, groupId } = room;
    const toNewestView = useEffectEvent(toView);
    const [opened, setOpened] = useState<OpenedViewing<State>>();
    const [known, setKnown] = useState(NOTHING_KNOWN);
    useEffect(() => {
        const roomRef = { applicationId, workspaceId, groupId };
        const viewing = new RallarRoomViewing(browser, roomRef);
        const sender = createRoomViewSender<State>({
            browser,
            room: roomRef,
            viewing,
            toView: (shown) => toNewestView(shown)
        });
        setKnown(NOTHING_KNOWN);
        const subscriptions = new SubscriptionScope()
            .add(
                viewing.onChange((state) =>
                    setKnown((known) => computeKnownViewing(known, state, isRoomPlayer(browser, roomRef)))
                )
            )
            .add(startRepeating({
                timers: createDefaultTimers(),
                intervalMs: PLAYER_CHECK_MS,
                firstRun: 'after-interval',
                run() {
                    const isPlayer = isRoomPlayer(browser, roomRef);
                    setKnown((known) => known.isPlayer === isPlayer ? known : { ...known, isPlayer });
                }
            }));
        setOpened({ viewing, sender });
        void viewing.start();
        return () => {
            subscriptions.unsubscribe();
            sender.stop();
            viewing.stop();
        };
    }, [browser, applicationId, workspaceId, groupId]);
    useEffect(
        () => subjectId === null ? opened?.sender.hide() : opened?.sender.show(subjectId, state),
        [opened, subjectId, state]
    );
    function noteDecision(action: RoomViewingChange['action']): void {
        setKnown((known) => ({ ...known, decision: { action, subjectId, seen: known.lastView } }));
    }
    function agree(): void {
        if (subjectId !== null) {
            noteDecision('agree');
            void opened?.viewing.agree(subjectId);
        }
    }
    function withdraw(): void {
        noteDecision('withdraw');
        void opened?.viewing.withdraw();
    }
    return { ...toShownViewing(known), subjectId, agree, withdraw };
}

function computeKnownViewing(known: KnownViewing, state: KnownViewing['state'], isPlayer: boolean): KnownViewing {
    const { decision, lastView } = known;
    const isSettled = state.retryPending && state.view !== null && decision !== null &&
        isSettledDecision(decision, state.view);
    return { state, isPlayer, decision: isSettled ? null : decision, lastView: state.view ?? lastView };
}

/**
 * Whether the view tells what became of a decision without an answer. With another `choiceToken`, or another subject than
 * the one it was to replace, the server refuses an agreement that is still on its way.
 */
function isSettledDecision({ action, subjectId, seen }: Decision, view: RoomViewing.Member): boolean {
    const isPast = view.choiceToken !== seen?.choiceToken;
    if (action === 'withdraw') {
        return isPast && !view.agreed;
    }
    return isPast || (view.subjectId === subjectId ? view.agreed : view.subjectId !== seen?.subjectId);
}

type ShownViewing = Omit<RoomViewingControls, 'subjectId' | 'agree' | 'withdraw'>;

function toShownViewing({ state, lastView, decision, isPlayer }: KnownViewing): ShownViewing {
    const { view, busy, retryPending, error } = state;
    const action = decision?.action ?? null;
    const unanswered = retryPending ? action : null;
    const mayHaveAgreed = lastView === null ? error !== null && isPlayer : lastView.agreed;
    return {
        view,
        isPlayer,
        underWay: busy ? action : null,
        unanswered,
        canWithdraw: busy || unanswered !== null || mayHaveAgreed,
        // What went wrong with a change is no news any more once a read shows what became of it.
        error: retryPending && action === null && view !== null ? null : error
    };
}

function isRoomPlayer(browser: RoomViewingBrowser, room: GroupRef): boolean {
    const snapshot = browser.rooms.session(room).snapshot();
    const principalId = browser.session()?.clientId;
    return snapshot !== undefined &&
        computeRoomPlayers(snapshot, readPresenceEpochMs(browser))
            .some(({ member }) => member.principalId === principalId);
}
