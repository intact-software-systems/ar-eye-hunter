import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

import { RoomMatchNotices, type RoomMatchWords } from '@shared-react/room-match/room-match-notices.tsx';
import { useRoomMatch, type RoomMatch } from '@shared-react/room-match/use-room-match.ts';
import {
    englishGameMessages,
    GameMessagesContext,
    type GameMessages
} from '@shared-react/temporary-game/game-messages.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { PrincipalId } from '@shared/api/group-types.ts';

import { GameTable } from '../game-table.tsx';
import { EndTable, type TableEnding } from '../kept-table/end-table.tsx';
import type { KeptTableProps } from '../kept-table/kept-table.ts';
import { useSeenTurnAlerts } from '../kept-table/turn-alerts/close-turn-alert-notifications.ts';
import { TappedTableChoice, TappedTableContext, useTapLeavesTable } from '../kept-table/turn-alerts/tapped-table.tsx';
import { TurnAlertControls } from '../kept-table/turn-alerts/turn-alert-controls.tsx';
import { useTurnAlerts } from '../kept-table/turn-alerts/use-turn-alerts.ts';
import { useLeaveAfterMove } from '../kept-table/use-leave-after-move.ts';
import { useTableEnd, type TableEnd } from '../kept-table/use-table-end.ts';
import { RememberOpponent } from '../opponents/remember-opponent.tsx';
import { useSessionEnd } from '../private/use-session-end.ts';
import { TableInvitations } from '../table-invitation.tsx';
import { toResultLabel } from '../table-match.ts';
import { reconnectTable, type TableRoom } from '../table-room.ts';
import { CheckersBoard } from './checkers-board.tsx';
import { CheckersHelp } from './checkers-game.tsx';
import { colours } from './checkers.ts';
import {
    replayFriendCheckers,
    resolveAlertSeats,
    toSide,
    type FriendCheckers,
    type FriendCheckersMove
} from './replay-friend-checkers.ts';

/** One list holds every game of the table, so it never gets a result, which would close it. */
const listOptions = { rulesId: 'checkers-friends.v1', computeRanks: () => null };

const words: RoomMatchWords = {
    game: 'Checkers',
    away: 'Your friend is away. The game waits for them, and your own move still counts.',
    endings: {}
};

const gameMessages: GameMessages = {
    ...englishGameMessages,
    gameTooLong:
        'Your move did not count, because this table has reached its longest length. End the game and open a new table.'
};

const endingStatus: Readonly<Record<TableEnd, string>> = {
    'friend-left': 'Your friend ended the game. The table has closed.',
    'friend-left-early': 'Your friend left before the game started. The table has closed.',
    closed: 'The table has closed. It was ended, or its time is over.'
};

export function FriendMatch(props: KeptTableProps) {
    const { table, signedOut, onEnd } = props;
    const played = useFriendList(table);
    useSeenTurnAlerts(table.room.roomRef.groupId);
    const game = useMemo(() => replayFriendCheckers(played?.view.moves ?? []), [played?.view.moves]);
    const seat = played?.view.seat ?? null;
    function end(cause: TableEnd) {
        const { result } = game.match;
        onEnd({
            title: table.game.name,
            result: result && seat !== null
                ? toResultLabel(result, toSide(game, seat)) + ' · ' + result.reason
                : undefined,
            status: endingStatus[cause]
        });
    }
    useTableEnd(table, played && resolveFriend(played.view), end);
    useSessionEnd(() => table.temporary ? end('closed') : signedOut());
    return played && seat !== null && played.view.status === 'playing'
        ? <FriendBoard {...props} played={played} game={game} seat={seat} />
        : <BeforeGame {...props} played={played} />;
}

/** Who holds the other seat; null before the game starts, and undefined while the page does not know whether it did. */
function resolveFriend({ isConnected, seat, list }: RoomMatchView): PrincipalId | null | undefined {
    if (seat !== null) {
        return list?.seats.find((other) => other.seat !== seat)?.principalId;
    }
    return isConnected && list === null ? null : undefined;
}

/** What this player can end now. Without a seat only a list that was just read says that there is no game to end. */
function resolveEnding({ isConnected, seat }: RoomMatchView): TableEnding | undefined {
    if (seat !== null) {
        return 'game';
    }
    return isConnected ? 'table' : undefined;
}

/**
 * The match follows the room's list, whose id is the same for every visit, so a page that comes back late cannot start
 * another over it. It opens only with both players, also when one leaves at that moment.
 */
function useFriendList({ room }: TableRoom) {
    const place = useMemo(() => ({
        roomRef: room.roomRef,
        sessionId: rallar.session()?.sessionId,
        matchId: null,
        rejoin: (signal: AbortSignal) => reconnectTable(room, signal),
        seatEnd: null
    }), [room]);
    return useRoomMatch(place, listOptions);
}

interface BeforeGameProps extends Pick<KeptTableProps, 'table' | 'leave' | 'endTable'> {
    readonly played: RoomMatch | undefined;
}

function BeforeGame({ table, leave, endTable, played }: BeforeGameProps) {
    useTapLeavesTable(table.room.roomRef.groupId, leave);
    const view = played?.view;
    const ending = view && resolveEnding(view);
    const isWaiting = ending === 'table' && view?.list === null;
    const hasCode = table.room.snapshot()?.group.joinMode === 'code';
    return (
        <main className="page lobby">
            <button className="link back" onClick={leave}>← Game library</button>
            <h1>{table.game.name}</h1>
            <p role="status">{toOpeningStatus(view, table.creator)}</p>
            <CheckersHelp />
            {played?.reconnect && <button onClick={played.reconnect}>Play here</button>}
            <TableInvitations table={table} />
            {isWaiting && table.creator && !table.invitation && hasCode && (
                <p>
                    Your friend can use the invitation you sent. If it is lost or too old, close this table and create a
                    new one.
                </p>
            )}
            <EndTable ending={ending} end={endTable} />
        </main>
    );
}

function toOpeningStatus(view: RoomMatchView | undefined, isCreator: boolean): string {
    if (!view?.isConnected) {
        return view?.error ? 'Cannot reach the table. Trying again…' : 'Connecting to table…';
    }
    if (view.status === 'rules-differ') {
        return 'This game started with another version of Checkers. Reload the page.';
    }
    if (view.list !== null && view.seat === null) {
        return 'This table already has its two players.';
    }
    switch (view.status) {
        case 'waiting-for-players':
            return isCreator
                ? 'Waiting for your friend. The game starts when you are both here.'
                : 'Ask your friend to open the game. It starts when you are both here.';
        default:
            return 'Setting up the board…';
    }
}

interface FriendBoardProps extends KeptTableProps {
    readonly played: RoomMatch;
    readonly game: FriendCheckers;
    readonly seat: number;
}

function FriendBoard({ table, leave, endTable, played, game, seat }: FriendBoardProps) {
    const { view, play, reconnect, seatEnd } = played;
    const alerts = useTurnAlerts(table);
    const { match, rematchFrom } = game;
    const side = toSide(game, seat);
    const isMyTurn = match.position.side === side;
    const canPlay = view.isConnected && view.ownMove === null;
    function submit(move: FriendCheckersMove) {
        play(move, { alertSeats: resolveAlertSeats(game, seat, move) });
    }
    const leaving = useLeaveAfterMove(view, leave);
    useTapLeavesTable(table.room.roomRef.groupId, leaving.leave);
    const askForRematch = useRematch(played, game, () => submit({ rematch: true }));
    return (
        <GameTable
            key={match.id}
            gameId={table.game.id}
            title={table.game.name}
            match={match}
            seat={side}
            players={colours.map((colour, index) => (index === side ? 'You' : 'Friend') + ' · ' + colour)}
            status={isMyTurn ? 'Your turn' : 'Friend’s turn'}
            board={
                <CheckersBoard
                    position={match.position}
                    seat={side}
                    ended={!!match.result}
                    disabled={!canPlay || !isMyTurn || !!match.result}
                    onTurn={(path) => submit({ path })}
                />
            }
            controls={
                <div className="connection">
                    {/* The browser's own words for a failed request mean nothing to a player. */}
                    <GameMessagesContext.Provider value={gameMessages}>
                        <RoomMatchNotices
                            view={{ ...view, error: null }}
                            reconnect={reconnect}
                            seatEnd={seatEnd}
                            words={words}
                        />
                    </GameMessagesContext.Provider>
                    {view.isConnected && view.isFull && '● Your friend is here'}
                    <AfterGame view={view} game={game} seat={seat} />
                    <TurnAlertControls alerts={alerts} />
                    <EndTable ending="game" end={endTable} />
                    {view.refusal !== null && <TappedTableChoice open={leave} />}
                    {leaving.isWaiting && <MoveUnderway leave={leave} stay={leaving.stay} />}
                </div>
            }
            pending={!canPlay || rematchFrom === seat}
            onLeave={leaving.leave}
            onResign={() => submit({ resign: true })}
            onRematch={askForRematch}
        />
    );
}

function AfterGame({ view, game, seat }: Pick<FriendBoardProps, 'game' | 'seat'> & { readonly view: RoomMatchView; }) {
    const { match, rematchFrom } = game;
    const players = view.list?.seats.map(({ principalId }) => principalId) ?? [];
    return (
        <>
            {rematchFrom !== null && <p role="status">{toOfferStatus(rematchFrom === seat)}</p>}
            {match.result && (
                <RememberOpponent
                    principals={toSide(game, seat) === seat - 1 ? players : players.toReversed()}
                    colours={colours}
                />
            )}
        </>
    );
}

function MoveUnderway({ leave, stay }: { leave(): void; stay(): void; }) {
    const tapped = useContext(TappedTableContext);
    const stayButton = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        const opener = document.activeElement;
        stayButton.current?.focus();
        return () => {
            if (opener instanceof HTMLElement) {
                opener.focus();
            }
        };
    }, []);
    return (
        <fieldset>
            <legend>
                Your move is still on its way. {tapped?.visit ? 'The other game' : 'The library'}{' '}
                opens once it has arrived.
            </legend>
            <button
                ref={stayButton}
                onClick={() => {
                    tapped?.dismiss();
                    stay();
                }}
            >
                Stay
            </button>
            <button onClick={leave}>Leave anyway</button>
        </fieldset>
    );
}

/** When both players ask at the same moment, the later one meets the friend's offer and takes it without a second press. */
function useRematch({ view }: RoomMatch, { game, rematchFrom }: FriendCheckers, send: () => void) {
    const [askedIn, setAskedIn] = useState(0);
    const meetsOffer = askedIn === game && view.refusal === 'number-conflict' && rematchFrom !== null &&
        rematchFrom !== view.seat;
    const take = useEffectEvent(send);
    useEffect(() => {
        if (meetsOffer) {
            take();
        }
    }, [meetsOffer]);
    return () => {
        setAskedIn(game);
        send();
    };
}

function toOfferStatus(isOwn: boolean): string {
    return isOwn ? 'You asked for a rematch. It starts when your friend agrees.' : 'Your friend asks for a rematch.';
}
