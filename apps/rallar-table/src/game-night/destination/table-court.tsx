import {
    lazy,
    useEffect,
    useMemo,
    useState
} from 'react';

import { RoomMatchStatus } from '@shared-react/temporary-game/room-match-notices.tsx';
import {
    readSavedRoom,
    SeatedGame,
    useTemporaryGameNavigation
} from '@shared-react/temporary-game/temporary-game.tsx';
import { useRoomMatch, type RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import {
    readTemporaryGameCourt,
    type TemporaryGameEntry,
    type TemporaryGameSeat
} from '@shared-web/game/temporary-game-seat.ts';

import {
    isEventGame,
    nightGames,
    tableRulesId,
    type NightGame
} from '../../../public-description.ts';
import { CourtBoard } from '../../checkers/court-board.tsx';
import { computeCheckersRanks } from '../../checkers/replay-checkers-court.ts';
import { scope } from '../../table-participants.ts';
import { useRoundSocket } from '../use-round.ts';
import {
    computeCourtRanks,
    isFinalRefusal,
    nextCourtMove
} from './court-result.ts';
import { courtWords } from './court-words.ts';
import '../lobby.css';

const RoundSurface = lazy(async () => ({ default: (await import('../round-table.tsx')).RoundSurface }));

function readEntry(): TemporaryGameEntry | undefined {
    const launch = readTemporaryGameCourt();
    return launch === null ? undefined : launch ?? readSavedRoom(scope);
}

export function TableCourt() {
    const { entry } = useTemporaryGameNavigation(readEntry);
    const game = location.pathname === '/checkers-court' ? 'checkers' : location.pathname.slice('/table-court/'.length);
    return (
        <main className="page">
            {entry && isEventGame(game)
                ? (
                    <SeatedGame entry={entry} scope={scope}>
                        {(seat) =>
                            seat.court?.activity === game
                                ? <AssignedCourt seat={seat} game={game} matchId={seat.court.matchId} />
                                : <p role="alert">This seat belongs to a different game.</p>}
                    </SeatedGame>
                )
                : (
                    <>
                        <p role="alert">
                            Open {isEventGame(game) ? nightGames[game] : 'Table'} from your Game Night seat.
                        </p>
                        <a href="/">Back to Table</a>
                    </>
                )}
        </main>
    );
}

interface CourtProps {
    readonly game: NightGame;
    readonly seat: TemporaryGameSeat;
    readonly matchId: string;
}

function AssignedCourt(props: CourtProps) {
    const { seat, game } = props;
    const options = useMemo(() => ({
        rulesId: tableRulesId(game),
        computeRanks: game === 'checkers' ? computeCheckersRanks : computeCourtRanks
    }), [game]);
    const court = useRoomMatch(seat, options);
    if (!court) {
        return <p role="status">Checking your seat…</p>;
    }
    if (game === 'checkers') {
        return <CourtBoard {...court} />;
    }
    const { view } = court;
    return (
        <section className="night-round" data-game={game}>
            <h1>{nightGames[game]}</h1>
            <RoomMatchStatus {...court} words={courtWords} />
            {court.seatEnd ? null : view.status === 'rules-differ'
                ? <p role="alert">This game started with different rules. Reload the page.</p>
                : view.seat === null
                ? <p role="status">Waiting for opponent</p>
                : <RefereedCourt {...props} court={court} player={view.seat} />}
        </section>
    );
}

function RefereedCourt(
    { seat, game, matchId, court, player }: CourtProps & { readonly court: RoomMatch; readonly player: number; }
) {
    const { moves, status, ownMove, refusal, isConnected } = court.view;
    const [ticket] = useState(() => ({
        kind: 'destination' as const,
        game,
        groupId: seat.roomRef.groupId,
        matchId
    }));
    const round = useRoundSocket(ticket, { hasOpening: moves.length > 0 });
    const match = round.view?.match;
    const side = round.view?.seat;
    const opening = moves[0];
    useEffect(() => {
        if (!match || side == null || status !== 'playing' || ownMove || !isConnected || round.status !== 'online') {
            return;
        }
        const value = nextCourtMove(moves, { player, side, refusal }, match);
        if (value !== null) {
            court.play(value);
        }
    }, [court, isConnected, match, moves, ownMove, player, refusal, round.status, side, status]);
    if (match && opening && opening.value !== match.id) {
        return <p role="alert">The original round is unavailable. Return to Game Night.</p>;
    }
    if (moves.length >= 3 && !computeCourtRanks(moves)) {
        return <p role="alert">The finishes disagree. Return to Game Night to abandon the round.</p>;
    }
    if (status === 'playing' && isFinalRefusal(refusal)) {
        return <p role="alert">Could not save the round. Return to Game Night.</p>;
    }
    if (match && !opening && round.status === 'online') {
        return <p role="status">Setting up the board…</p>;
    }
    return (
        <>
            <RoundSurface
                mode="play"
                round={round}
                ended={!!match?.result || !!round.view?.interrupted || !isConnected || status !== 'playing'}
            />
            {match?.result && status === 'playing' && (
                <p role="status">Waiting for both players to confirm the result.</p>
            )}
        </>
    );
}
