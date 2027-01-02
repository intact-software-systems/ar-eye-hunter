import {
    useMemo,
    type ComponentType,
    type ReactNode
} from 'react';

import { RoomMatchNotices, type RoomMatchWords } from '@shared-react/temporary-game/room-match-notices.tsx';
import type { RoomMatch, useRoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { TemporaryGameSeat } from '@shared-web/game/temporary-game-seat.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { toTableRulesId } from '../../../replayed-games.ts';
import { History, ResignControl } from '../../game-table.tsx';
import {
    toResultLabel,
    type BoardProps,
    type Match,
    type Seat,
    type TurnState
} from '../../table-match.ts';
import {
    computeMatchRanks,
    createMatchReplay,
    resignation,
    type ReplayGame
} from './create-match-replay.ts';

export interface ReplayCourtGame<P extends TurnState<number>, A extends ApiJsonValue> extends ReplayGame<P, A> {
    readonly colours: readonly string[];
    readonly Board: (props: BoardProps<P, A>) => ReactNode;
    readonly Help: ComponentType;
}

interface CourtTableProps extends Pick<RoomMatch, 'view' | 'play' | 'reconnect' | 'seatEnd'> {
    readonly name: string;
}

/** One game's court: how its match follows the room's move list, and the table that shows it. */
export interface ReplayCourt {
    readonly options: Parameters<typeof useRoomMatch>[1];
    readonly CourtTable: ComponentType<CourtTableProps>;
}

const words: RoomMatchWords = {
    away: 'Your opponent is away. The game waits for them, and your own move still counts.',
    endings: {
        reporting: 'Saving the result…',
        'report-missing': 'Waiting for your opponent’s page to confirm the result.',
        agreed: 'Both players confirmed the result.',
        disputed: 'You and your opponent have different results, so this game gives no points.'
    }
};

export function createReplayCourt<P extends TurnState<number>, A extends ApiJsonValue>(
    game: ReplayCourtGame<P, A>
): ReplayCourt {
    const { rules, turnKey, colours, Board, Help } = game;
    const replay = createMatchReplay(game);

    /** The board with what this player may do and what the page waits for. */
    function CourtTable({ name, view, play, reconnect, seatEnd }: CourtTableProps) {
        const match = useMemo(() => replay(view.moves), [view.moves]);
        const { position, result } = match;
        const seat = view.seat === null ? null : view.seat - 1 as Seat;
        const canPlay = view.status === 'playing' && view.isConnected && view.ownMove === null && seat !== null;
        return (
            <div className="table" data-game={rules.id}>
                <div className="play">
                    <Board
                        position={position}
                        seat={seat ?? 0}
                        orientation={seat ?? 0}
                        disabled={!canPlay || seat !== position.side}
                        ended={!!result}
                        onTurn={(action) => play({ [turnKey]: action })}
                    />
                </div>
                <aside>
                    <div className="table-head">
                        <h1>{name}</h1>
                    </div>
                    {(result || !seatEnd) && <p role="status">{toTurnLabel(view, match, name)}</p>}
                    <RoomMatchNotices view={view} reconnect={reconnect} seatEnd={seatEnd} words={words} />
                    {seat !== null && <p>You play {colours[seat]}</p>}
                    <History match={match} />
                    <Help />
                    {result
                        ? <p>{result.reason}</p>
                        : (
                            <div className="actions">
                                <ResignControl pending={!canPlay} onResign={() => play(resignation)} />
                            </div>
                        )}
                </aside>
            </div>
        );
    }

    return {
        options: { rulesId: toTableRulesId(rules), computeRanks: (moves) => computeMatchRanks(replay(moves)) },
        CourtTable
    };
}

function toTurnLabel(
    { status, seat }: RoomMatchView,
    { position, result }: Match<TurnState<number>>,
    name: string
): string {
    if (result) {
        return toResultLabel(result, seat === null ? null : seat - 1);
    }
    switch (status) {
        case 'waiting-for-players':
            return 'Waiting for opponent';
        case 'opening':
            return 'Setting up the board…';
        case 'rules-differ':
            return 'This game started with another version of ' + name + '. Reload the page.';
        default:
            return seat === position.side + 1 ? 'Your turn' : 'Opponent’s turn';
    }
}
