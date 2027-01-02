import { useEffect, useEffectEvent, useMemo, useState } from 'react';

import { useRoomMatch, type PlayedRoomMatch } from '@shared-react/room-match/use-room-match.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { GameTable } from '../game-table.tsx';
import { EndTable } from '../kept-table/end-table.tsx';
import type { KeptTableProps } from '../kept-table/kept-table.ts';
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
import { MatchNotices } from './match-notices.tsx';
import {
    replayFriendCheckers,
    resolveAlertSeats,
    toSide,
    type FriendCheckers,
    type FriendCheckersMove
} from './replay-friend-checkers.ts';

/** One list holds every game of the table, so it never gets a result, which would close it. */
const listOptions = { rulesId: 'checkers-friends.v1', computeRanks: () => null };

const endingStatus: Readonly<Record<TableEnd, string>> = {
    'friend-left': 'Your friend ended the game. The table has closed.',
    closed: 'The table has closed. It was ended, or its time is over.'
};

export function FriendMatch(props: KeptTableProps) {
    const { table, leave, onEnd } = props;
    const played = useFriendList(table);
    const game = useMemo(() => replayFriendCheckers(played?.view.moves ?? []), [played?.view.moves]);
    const seat = played?.view.seat ?? null;
    const [isSignedOut, setSignedOut] = useState(false);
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
    useTableEnd(table, seat === null ? undefined : played?.view.players.find((_, index) => index + 1 !== seat), end);
    useSessionEnd(() => table.temporary ? end('closed') : setSignedOut(true));
    if (isSignedOut) {
        return (
            <main className="page lobby">
                <button className="link back" onClick={leave}>← Game library</button>
                <h1>{table.game.name}</h1>
                <p role="alert">Your sign-in has ended. Return to the library and sign in to continue this game.</p>
            </main>
        );
    }
    return played && seat !== null && played.view.status === 'playing'
        ? <FriendBoard {...props} played={played} game={game} seat={seat} />
        : <BeforeGame {...props} played={played} />;
}

/** The list belongs to the room and never to one visit, so a page that comes back late cannot start another over it. */
function useFriendList({ room }: TableRoom) {
    const place = useMemo(() => ({
        roomRef: room.roomRef,
        sessionId: rallar.session()?.sessionId,
        matchId: room.roomRef.groupId,
        rejoin: (signal: AbortSignal) => reconnectTable(room, signal)
    }), [room]);
    return useRoomMatch(place, listOptions);
}

interface BeforeGameProps extends Pick<KeptTableProps, 'table' | 'leave' | 'endTable'> {
    readonly played: PlayedRoomMatch | undefined;
}

function BeforeGame({ table, leave, endTable, played }: BeforeGameProps) {
    const view = played?.view;
    const isWaiting = view?.isConnected === true && view.seat === null;
    return (
        <main className="page lobby">
            <button className="link back" onClick={leave}>← Game library</button>
            <h1>{table.game.name}</h1>
            <p role="status">{toOpeningStatus(view, table.creator)}</p>
            <CheckersHelp />
            {played?.reconnect && <button onClick={played.reconnect}>Play here</button>}
            <TableInvitations table={table} />
            {isWaiting && view.players.length === 0 && table.creator && !table.invitation && !table.temporary && (
                <p>
                    Your friend can use the invitation you sent. If it is lost or too old, close this table and create a
                    new one.
                </p>
            )}
            <EndTable isWaiting={isWaiting} end={() => endTable(isWaiting)} />
        </main>
    );
}

function toOpeningStatus(view: RoomMatchView | undefined, isCreator: boolean): string {
    if (!view?.isConnected) {
        return view?.error ?? 'Connecting to table…';
    }
    if (view.status === 'rules-differ') {
        return 'This game started with another version of Checkers. Reload the page.';
    }
    if (view.players.length > 0 && view.seat === null) {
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
    readonly played: PlayedRoomMatch;
    readonly game: FriendCheckers;
    readonly seat: number;
}

function FriendBoard({ table, leave, endTable, played, game, seat }: FriendBoardProps) {
    const { view, play, reconnect } = played;
    const { match, rematchFrom } = game;
    const side = toSide(game, seat);
    const isMyTurn = match.position.side === side;
    const canPlay = view.isConnected && view.ownMove === null;
    function submit(move: FriendCheckersMove) {
        play(move, resolveAlertSeats(game, seat, move));
    }
    const leaving = useLeaveAfterMove(view, leave);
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
                    <MatchNotices
                        view={view}
                        reconnect={reconnect}
                        tooLong="this table has reached its longest length. End the game and open a new table."
                        away="Your friend is away. The game waits for them, and your own move still counts."
                    />
                    {view.isConnected && view.isFull && '● Your friend is here'}
                    {rematchFrom !== null && <p role="status">{toOfferStatus(rematchFrom === seat)}</p>}
                    {match.result && (
                        <RememberOpponent
                            principals={side === seat - 1 ? view.players : view.players.toReversed()}
                            colours={colours}
                        />
                    )}
                    <EndTable isWaiting={false} end={() => endTable(false)} />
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

function MoveUnderway({ leave, stay }: { leave(): void; stay(): void; }) {
    return (
        <div role="status">
            <p>Your move is still on its way. The library opens once it has arrived.</p>
            <button onClick={leave}>Leave anyway</button>
            <button onClick={stay}>Stay</button>
        </div>
    );
}

/** When both players ask at the same moment, the later one meets the friend's offer and takes it without a second press. */
function useRematch({ view }: PlayedRoomMatch, { game, rematchFrom }: FriendCheckers, send: () => void) {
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
