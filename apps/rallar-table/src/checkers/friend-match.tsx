import { useEffect, useEffectEvent, useMemo, useState } from 'react';

import { useRoomMatch, type PlayedRoomMatch } from '@shared-react/room-match/use-room-match.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { GameTable } from '../game-table.tsx';
import { EndGame } from '../kept-table/end-game.tsx';
import type { KeptTableProps } from '../kept-table/kept-table.ts';
import { useFriendDeparture } from '../kept-table/use-friend-departure.ts';
import { RememberOpponent } from '../opponents/remember-opponent.tsx';
import { toEndingStatus } from '../party/table-ending.ts';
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

export function FriendMatch(props: KeptTableProps) {
    const { table, started, onEnd } = props;
    const played = useFriendList(table);
    const game = useMemo(() => replayFriendCheckers(played?.view.moves ?? []), [played?.view.moves]);
    const seat = played?.view.seat ?? null;
    const hasStarted = seat !== null;
    useEffect(() => {
        if (hasStarted) {
            started();
        }
    }, [hasStarted]);
    useFriendDeparture(table, hasStarted || !!table.resuming, () => {
        const { result } = game.match;
        onEnd({
            title: table.game.name,
            result: result && seat !== null
                ? toResultLabel(result, toSide(game, seat)) + ' · ' + result.reason
                : undefined,
            status: hasStarted || table.resuming
                ? 'Your friend ended the game. The table has closed.'
                : toEndingStatus('', table.count)
        });
    });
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

interface BeforeGameProps extends Pick<KeptTableProps, 'table' | 'leave' | 'endGame'> {
    readonly played: PlayedRoomMatch | undefined;
}

function BeforeGame({ table, leave, endGame, played }: BeforeGameProps) {
    return (
        <main className="page lobby">
            <button className="link back" onClick={leave}>← Game library</button>
            <h1>{table.game.name}</h1>
            <p role="status">{toOpeningStatus(played?.view)}</p>
            <CheckersHelp />
            {played?.reconnect && <button onClick={played.reconnect}>Play here</button>}
            <TableInvitations table={table} />
            {table.resuming && <EndGame end={endGame} />}
        </main>
    );
}

function toOpeningStatus(view: RoomMatchView | undefined): string {
    if (!view?.isConnected) {
        return view?.error ?? 'Connecting to table…';
    }
    switch (view.status) {
        case 'waiting-for-players':
            return 'Waiting for your friend. The game starts when you are both here.';
        case 'rules-differ':
            return 'This game started with another version of Checkers. Reload the page.';
        default:
            return 'Setting up the board…';
    }
}

interface FriendBoardProps extends KeptTableProps {
    readonly played: PlayedRoomMatch;
    readonly game: FriendCheckers;
    readonly seat: number;
}

function FriendBoard({ table, leave, endGame, played, game, seat }: FriendBoardProps) {
    const { view, play, reconnect } = played;
    const { match, rematchFrom } = game;
    const side = toSide(game, seat);
    const isMyTurn = match.position.side === side;
    const canPlay = view.isConnected && view.ownMove === null;
    function submit(move: FriendCheckersMove) {
        play(move, resolveAlertSeats(game, seat, move));
    }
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
                    {match.result && <RememberFriend table={table} side={side} />}
                    <EndGame end={endGame} />
                </div>
            }
            pending={!canPlay || rematchFrom === seat}
            onLeave={leave}
            onResign={() => submit({ resign: true })}
            onRematch={askForRematch}
        />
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

function RememberFriend({ table, side }: { readonly table: TableRoom; readonly side: 0 | 1; }) {
    const [principals] = useState(() => {
        const me = rallar.session()?.clientId;
        const friend = table.room.snapshot()?.members.find(({ principalId }) => principalId !== me)?.principalId;
        return me && friend ? side === 0 ? [me, friend] : [friend, me] : undefined;
    });
    return principals && <RememberOpponent principals={principals} colours={colours} />;
}
