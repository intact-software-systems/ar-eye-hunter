import { useEffect, useState } from 'react';

import { useCountdown } from '@shared-react/room-event/use-countdown.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { BackgammonBoard } from '../backgammon/backgammon-board.tsx';
import * as Backgammon from '../backgammon/backgammon.ts';
import { BattleshipBoard, PublicWaters } from '../battleship/battleship-board.tsx';
import type { View } from '../battleship/battleship.ts';
import { battleship } from '../battleship/battleship.ts';
import { BlackHoleBoard } from '../black-hole/black-hole-board.tsx';
import * as BlackHole from '../black-hole/black-hole.ts';
import { RaceBoard } from '../board/race-board.tsx';
import { CheckersBoard } from '../checkers/checkers-board.tsx';
import * as Checkers from '../checkers/checkers.ts';
import { ChessBoard } from '../chess/chess-board.tsx';
import * as Chess from '../chess/chess.ts';
import { ChineseCheckersBoard } from '../chinese-checkers/chinese-checkers-board.tsx';
import { chineseCheckers } from '../chinese-checkers/chinese-checkers.ts';
import { DominoesBoard } from '../dominoes/dominoes-board.tsx';
import { dominoes } from '../dominoes/dominoes.ts';
import { FestivalFacesBoard } from '../festival-faces/festival-faces-board.tsx';
import { FourInARowBoard } from '../four-in-a-row/four-in-a-row-board.tsx';
import * as FourInARow from '../four-in-a-row/four-in-a-row.ts';
import { History } from '../game-table.tsx';
import { GoBoard } from '../go/go-board.tsx';
import * as Go from '../go/go.ts';
import { HarborTilesBoard } from '../harbor-tiles/harbor-tiles-board.tsx';
import * as HarborTiles from '../harbor-tiles/harbor-tiles.ts';
import { HexBoard } from '../hex/hex-board.tsx';
import * as Hex from '../hex/hex.ts';
import { HnefataflBoard } from '../hnefatafl/hnefatafl-board.tsx';
import * as Hnefatafl from '../hnefatafl/hnefatafl.ts';
import { SaveTable } from '../install/save-table.tsx';
import { LanternCaseBoard } from '../lantern-case/lantern-case-board.tsx';
import { LudoBoard } from '../ludo/ludo-board.tsx';
import { ludo } from '../ludo/ludo.ts';
import { MancalaBoard } from '../mancala/mancala-board.tsx';
import * as Mancala from '../mancala/mancala.ts';
import { MistPatrolBoard } from '../mist-patrol/mist-patrol-board.tsx';
import * as MistPatrol from '../mist-patrol/mist-patrol.ts';
import { MorrisBoard } from '../morris/morris-board.tsx';
import * as Morris from '../morris/morris.ts';
import { NightMarketBoard } from '../night-market/night-market-board.tsx';
import { seatColours } from '../party/seat-colours.ts';
import { ReversiBoard } from '../reversi/reversi-board.tsx';
import * as Reversi from '../reversi/reversi.ts';
import { RidgeLinesBoard } from '../ridge-lines/ridge-lines-board.tsx';
import { ShogiBoard } from '../shogi/shogi-board.tsx';
import * as Shogi from '../shogi/shogi.ts';
import { SignalRunsBoard } from '../signal-runs/signal-runs-board.tsx';
import * as SignalRuns from '../signal-runs/signal-runs.ts';
import * as Stigespill from '../stigespill/stigespill.ts';
import * as Sugoroku from '../sugoroku/sugoroku.ts';
import type { BoardProps, TurnState } from '../table-match.ts';
import { WaypointsBoard } from '../waypoints/waypoints-board.tsx';
import { WordFerriesBoard } from '../word-ferries/word-ferries-board.tsx';
import { XiangqiBoard } from '../xiangqi/xiangqi-board.tsx';
import * as Xiangqi from '../xiangqi/xiangqi.ts';
import {
    nightGames,
    timeExpired,
    type PublicPositions,
    type RoundView
} from './round.ts';
import { useRound, type RoundConnection } from './use-round.ts';

interface RoundTableProps extends RoundConnection {
    onBack(): void;
}

const sides = {
    dominoes: dominoes.colours(2),
    ludo: ludo.colours(2),
    backgammon: Backgammon.colours,
    'chinese-checkers': chineseCheckers.colours(2),
    'lantern-case': seatColours,
    'word-ferries': seatColours,
    'night-market': seatColours,
    waypoints: seatColours,
    'festival-faces': seatColours,
    'ridge-lines': seatColours,
    'mist-patrol': MistPatrol.colours,
    'signal-runs': SignalRuns.colours,
    'harbor-tiles': HarborTiles.colours,
    sugoroku: Sugoroku.colours,
    stigespill: Stigespill.colours,
    'stigespill-tactical': Stigespill.colours,
    'black-hole': BlackHole.colours,
    checkers: Checkers.colours,
    xiangqi: Xiangqi.colours,
    shogi: Shogi.colours,
    chess: Chess.colours,
    battleship: battleship.colours(2),
    go: Go.colours,
    'go-13': Go.colours,
    'go-19': Go.colours,
    hex: Hex.colours,
    'nine-mens-morris': Morris.colours,
    mancala: Mancala.colours,
    hnefatafl: Hnefatafl.colours,
    reversi: Reversi.colours,
    'four-in-a-row': FourInARow.colours
};

export function turnLabel({ game, seat, match, paused, interrupted }: RoundView) {
    if (interrupted) {
        return 'Round interrupted · no winner';
    }
    if (!match) {
        return 'Waiting for opponent';
    }
    const winner = match.result?.winner;
    if (winner === 'draw') {
        return 'Draw';
    }
    if (winner !== undefined && seat === null) {
        return sides[game][winner] + ' won';
    }
    if (winner !== undefined) {
        return seat === winner ? 'You won' : 'You lost';
    }
    if (paused) {
        return 'Waiting for reconnect…';
    }
    if (seat === null) {
        return sides[game][match.position.side] + ' to move';
    }
    return seat === match.position.side ? 'Your turn' : 'Opponent’s turn';
}

export function OtherTableStatus(props: Omit<RoundConnection, 'watch'>) {
    const round = useRound({ ...props, watch: true });
    return <RoundStatus round={round} mode="summary" />;
}

interface RoundStatusProps {
    readonly round: ReturnType<typeof useRound>;
    readonly mode: 'summary' | 'watch' | 'play';
}

const connectionLabels = {
    offline: 'Connection lost',
    gone: 'Round unavailable. Reopen the lobby to check your table.',
    denied: 'Could not verify access.',
    joining: 'Connecting…',
    pending: 'Sending…'
};

function TurnClock({ deadline }: { readonly deadline: number; }) {
    const remaining = useCountdown(deadline);
    return (
        <span className="turn-clock" role="timer" aria-label="Turn clock">
            {remaining === undefined
                ? 'Waiting for server time'
                : remaining === 0
                ? 'Checking result…'
                : remaining + 's to move'}
        </span>
    );
}

function RoundStatus({ round, mode }: RoundStatusProps) {
    const { view, status, retry } = round;
    const player = view?.seat != null ? 'You · ' + sides[view.game][view.seat] : 'Player';
    const label = status === 'online' ? view && turnLabel(view) : connectionLabels[status];
    return (
        <>
            <div className="round-status" role="status">
                <span>{mode === 'play' ? player : 'Watching'}</span>
                <strong>{label}</strong>
            </div>
            {view?.turnDeadline !== undefined && <TurnClock key={view.turnDeadline} deadline={view.turnDeadline} />}
            {view?.match?.result?.reason === timeExpired && <p>{timeExpired}</p>}
            {status === 'gone' && <button onClick={() => location.reload()}>Reopen lobby</button>}
            {(status === 'offline' || status === 'denied') && (
                <button onClick={retry}>{mode === 'summary' ? 'Reconnect table status' : 'Reconnect'}</button>
            )}
        </>
    );
}

export function Broadcast(props: Omit<RoundConnection, 'watch' | 'setInterrupted'> & { finished(): void; }) {
    const { finished } = props;
    const round = useRound({ ...props, watch: true });
    const result = round.view?.match?.result;
    useEffect(() => {
        if (result) {
            finished();
        }
    }, [result, finished]);
    return (
        <div data-game={props.game} className="night-round">
            <RoundSurface round={round} mode="watch" ended={!!result || !!round.view?.interrupted} />
        </div>
    );
}

export function RoundTable(props: RoundTableProps) {
    const round = useRound(props);
    const { view, status, send } = round;
    const [confirm, setConfirm] = useState(false);
    const match = view?.match;
    const ended = !!(match?.result || view?.interrupted);
    return (
        <section aria-label={nightGames[props.game] + ' round'} data-game={props.game} className="night-round">
            <RoundSurface round={round} mode={props.watch ? 'watch' : 'play'} ended={ended} />
            {match && <History match={match} />}
            {ended && !props.watch && <p>Once the host releases the table, choose Play next to queue again.</p>}
            {(props.watch || ended) && <button onClick={props.onBack}>Back to lobby</button>}
            {!props.watch && match && !ended && (confirm
                ? (
                    <>
                        <p>Leave this round without a winner?</p>
                        <button disabled={status !== 'online'} onClick={() => send()}>Confirm leave</button>
                        <button onClick={() => setConfirm(false)}>Cancel</button>
                    </>
                )
                : <button onClick={() => setConfirm(true)}>Leave round</button>)}
            {match?.result && !props.watch && <SaveTable />}
            {ended && props.watch && <p>The host can now release the table for the next pair.</p>}
        </section>
    );
}

interface RoundSurfaceProps {
    readonly round: ReturnType<typeof useRound>;
    readonly mode: 'play' | 'watch';
    readonly ended: boolean;
}

export function RoundSurface({ round, mode, ended }: RoundSurfaceProps) {
    return (
        <>
            <RoundStatus round={round} mode={mode} />
            {round.view?.match && (
                <div className="play">
                    <RoundBoard
                        view={round.view}
                        send={round.status === 'online' ? round.send : undefined}
                        ended={ended}
                    />
                </div>
            )}
        </>
    );
}

interface RoundBoardProps {
    readonly view: RoundView | undefined;
    readonly ended: boolean;
    readonly send?: (action: ApiJsonValue) => void;
}

export function RoundBoard({ view, ended, send }: RoundBoardProps) {
    if (!view?.match) {
        return null;
    }
    const roundControls = toRoundControls(view, ended, send);
    const { display } = roundControls;
    switch (view.game) {
        case 'dominoes':
            return <DominoesBoard {...display} position={view.match.position} />;
        case 'lantern-case':
            return <LanternCaseBoard {...display} position={view.match.position} />;
        case 'word-ferries':
            return <WordFerriesBoard {...display} position={view.match.position} />;
        case 'waypoints':
            return <WaypointsBoard {...display} position={view.match.position} />;
        case 'festival-faces':
            return <FestivalFacesBoard {...display} position={view.match.position} />;
        case 'mist-patrol':
            return <MistPatrolBoard {...display} position={view.match.position} />;
        case 'signal-runs':
            return <SignalRunsBoard {...display} position={view.match.position} />;
        case 'battleship':
            return <NavalBoard {...display} position={view.match.position} />;
    }
    return <PublicBoard view={view} {...roundControls} />;
}

interface PublicBoardProps extends RoundControls {
    readonly view: Extract<RoundView, { game: keyof PublicPositions; match: object; }>;
}

function PublicBoard({ view, controls, display, dice }: PublicBoardProps) {
    switch (view.game) {
        case 'go':
        case 'go-13':
        case 'go-19':
            return <GoBoard {...controls} position={view.match.position} />;
        case 'ludo':
            return <LudoBoard {...dice} watching={display.watching || controls.ended} position={view.match.position} />;
        case 'chinese-checkers':
            return <ChineseCheckersBoard {...display} position={view.match.position} />;
        case 'backgammon':
            return <BackgammonBoard {...dice} position={view.match.position} />;
        case 'night-market':
            return <NightMarketBoard {...display} position={view.match.position} />;
        case 'ridge-lines':
            return <RidgeLinesBoard {...display} position={view.match.position} />;
        case 'harbor-tiles':
            return <HarborTilesBoard {...display} position={view.match.position} history={view.match.history} />;
        case 'black-hole':
            return <BlackHoleBoard {...controls} position={view.match.position} />;
        case 'chess':
            return <ChessBoard {...controls} position={view.match.position} />;
        case 'shogi':
            return <ShogiBoard {...controls} position={view.match.position} />;
        case 'xiangqi':
            return <XiangqiBoard {...controls} position={view.match.position} />;
        case 'checkers':
            return <CheckersBoard {...controls} position={view.match.position} />;
        case 'hex':
            return <HexBoard {...controls} position={view.match.position} />;
        case 'nine-mens-morris':
            return <MorrisBoard {...controls} position={view.match.position} />;
        case 'mancala':
            return <MancalaBoard {...display} position={view.match.position} />;
        case 'hnefatafl':
            return <HnefataflBoard {...controls} position={view.match.position} />;
        case 'reversi':
            return <ReversiBoard {...controls} position={view.match.position} />;
        case 'four-in-a-row':
            return <FourInARowBoard {...controls} position={view.match.position} />;
    }
    return <RaceBoard {...controls} match={view.match} watching={display.watching} />;
}

interface NavalBoardProps extends BoardProps<View | Omit<View, 'fleet'>, ApiJsonValue> {
    readonly watching: boolean;
}

function NavalBoard({ position, watching, ...controls }: NavalBoardProps) {
    if (watching || !('fleet' in position)) {
        return <PublicWaters position={position} ended={controls.ended} />;
    }
    return <BattleshipBoard {...controls} position={position} />;
}

type BoardControls = Pick<BoardProps<TurnState, ApiJsonValue>, 'seat' | 'disabled' | 'ended' | 'onTurn'>;

interface RoundControls {
    readonly controls: BoardControls;
    readonly display: BoardControls & { readonly watching: boolean; readonly lastMove: string | undefined; };
    readonly dice: BoardControls;
}

function toRoundControls(
    { seat, paused, match }: RoundView,
    ended: boolean,
    send: RoundBoardProps['send']
): RoundControls {
    const disabled = !send || paused || ended || seat !== match?.position.side;
    const controls = { seat: seat ?? 0, disabled, ended, onTurn: send ?? (() => {}) };
    const watching = seat === null;
    const display = { ...controls, watching, lastMove: watching ? match?.history.at(-1) : undefined };
    const dice = { ...controls, ended: ended && match?.result?.reason !== timeExpired };
    return { controls, display, dice };
}
