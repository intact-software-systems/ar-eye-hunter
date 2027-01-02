import { useEffect, useState } from 'react';

import { useCountdown } from '@shared-react/room-event/use-countdown.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { nightGames } from '../../public-description.ts';
import { BackgammonBoard } from '../backgammon/backgammon-board.tsx';
import { BattleshipBoard, PublicWaters } from '../battleship/battleship-board.tsx';
import type { View } from '../battleship/battleship.ts';
import { BlackHoleBoard } from '../black-hole/black-hole-board.tsx';
import { RaceBoard } from '../board/race-board.tsx';
import { CheckersBoard } from '../checkers/checkers-board.tsx';
import { ChessBoard } from '../chess/chess-board.tsx';
import { ChineseCheckersBoard } from '../chinese-checkers/chinese-checkers-board.tsx';
import { DominoesBoard } from '../dominoes/dominoes-board.tsx';
import { FestivalFacesBoard } from '../festival-faces/festival-faces-board.tsx';
import { FourInARowBoard } from '../four-in-a-row/four-in-a-row-board.tsx';
import { History } from '../game-table.tsx';
import { GoBoard } from '../go/go-board.tsx';
import { HarborTilesBoard } from '../harbor-tiles/harbor-tiles-board.tsx';
import { HexBoard } from '../hex/hex-board.tsx';
import { HnefataflBoard } from '../hnefatafl/hnefatafl-board.tsx';
import { SaveTable } from '../install/save-table.tsx';
import { LanternCaseBoard } from '../lantern-case/lantern-case-board.tsx';
import { LudoBoard } from '../ludo/ludo-board.tsx';
import { MancalaBoard } from '../mancala/mancala-board.tsx';
import { MistPatrolBoard } from '../mist-patrol/mist-patrol-board.tsx';
import { MorrisBoard } from '../morris/morris-board.tsx';
import { NightMarketBoard } from '../night-market/night-market-board.tsx';
import { ReversiBoard } from '../reversi/reversi-board.tsx';
import { RidgeLinesBoard } from '../ridge-lines/ridge-lines-board.tsx';
import { ShogiBoard } from '../shogi/shogi-board.tsx';
import { SignalRunsBoard } from '../signal-runs/signal-runs-board.tsx';
import type { BoardProps, TurnState } from '../table-match.ts';
import { WaypointsBoard } from '../waypoints/waypoints-board.tsx';
import { WordFerriesBoard } from '../word-ferries/word-ferries-board.tsx';
import { XiangqiBoard } from '../xiangqi/xiangqi-board.tsx';
import {
    timeExpired,
    type PublicPositions,
    type RoundView
} from './round.ts';
import { playerLabel, turnLabel } from './turn-label.ts';
import { useRound, type RoundConnection } from './use-round.ts';

interface RoundTableProps extends RoundConnection {
    onBack(): void;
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
    const label = status === 'online' ? view && turnLabel(view) : connectionLabels[status];
    return (
        <>
            <div className="round-status" role="status">
                <span>{mode === 'play' ? playerLabel(view) : 'Watching'}</span>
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
