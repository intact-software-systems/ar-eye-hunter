import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { stigespillGames } from '../../public-description.ts';
import { BoardViewport } from '../board/board-viewport.tsx';
import type { BoardProps } from '../table-match.ts';
import {
    colours,
    destination,
    legalPawns,
    roll,
    routes,
    type Position
} from './stigespill.ts';
import './stigespill.css';

const [stigespillGame, stigespillTacticalGame] = stigespillGames;
const squares = Array.from({ length: 100 }, (_, index) => index + 1);
const routeLabels = Array.from(routes, ([from, to]) => from + (from < to ? ' climbs to ' : ' slides to ') + to);
const track = computeTrack(false);
const turnedTrack = computeTrack(true);

export function StigespillBoard(
    { position, disabled, ended, onTurn, orientation }: BoardProps<Position, number, number>
) {
    const [zoom, setZoom] = useState(false);
    const cells = orientation === 1 ? turnedTrack : track;
    const { pawns, die, side, choosing } = position;
    const game = pawns[0].length === 1 ? stigespillGame : stigespillTacticalGame;
    const moves = choosing && !ended ? legalPawns(position) : [];
    const actions = choosing ? moves : [roll];
    const targets = moves.map((pawn) => destination(pawns[side][pawn] + die));
    return (
        <div className="stigespill" role="group" aria-label={game.name + ' board'}>
            <div className="race-tools" aria-live="polite">
                {choosing && <b>{colours[side]} rolled {die}</b>}
                {!ended && actions.map((pawn, index) => (
                    <button
                        key={pawn}
                        disabled={disabled}
                        onClick={(event) => {
                            if (event.detail < 2) {
                                onTurn(pawn);
                            }
                        }}
                    >
                        {pawn === roll ? 'Roll die' : 'Pawn ' + (pawn + 1) + ' → ' + targets[index]}
                    </button>
                ))}
                <button onClick={() => setZoom(!zoom)}>{zoom ? 'Fit board' : 'Zoom in'}</button>
            </div>
            <BoardViewport className={zoom ? 'race-window zoom' : 'race-window'}>
                <Track position={position} cells={cells} targets={targets} />
            </BoardViewport>
            <Progress pawns={pawns} />
        </div>
    );
}

interface TrackProps {
    readonly position: Position;
    readonly cells: readonly Cell[];
    readonly targets: readonly number[];
}

function Track({ position, cells, targets }: TrackProps) {
    return (
        <svg
            viewBox="0 0 600 600"
            role="img"
            aria-label={'Race to 100. ' + routeLabels.join('. ')}
        >
            {squares.map((square) => (
                <Square
                    key={square}
                    cell={cells[square]}
                    position={position}
                    target={targets.includes(square)}
                />
            ))}
            {Array.from(routes, ([from, to]) => <Route key={from} from={cells[from]} to={cells[to]} />)}
            {position.pawns.flatMap((row, seat) =>
                row.map((square, pawn) => (
                    <Pawn
                        key={seat + '-' + pawn}
                        seat={seat}
                        pawn={pawn}
                        square={square}
                        position={position}
                        cells={cells}
                    />
                ))
            )}
        </svg>
    );
}

function Progress({ pawns }: Pick<Position, 'pawns'>) {
    return (
        <div className="race-progress">
            {pawns.map((row, seat) => (
                <span key={seat}>
                    <i className={'colour' + seat} />
                    {colours[seat]} {row.map((square, index) =>
                        row.length === 1
                            ? square
                            : colours[seat][0] + (index + 1) + ' on ' + square
                    ).join(' / ')}
                </span>
            ))}
        </div>
    );
}

interface Cell {
    readonly square: number;
    readonly x: number;
    readonly y: number;
}

function computeTrack(turned: boolean): Cell[] {
    // Square zero is the off-board starting point of the first roll animation.
    return [0, ...squares].map((square) => {
        const row = Math.max(0, Math.floor((square - 1) / 10));
        const offset = (square - 1) % 10;
        const column = row % 2 ? 9 - offset : offset;
        return { square, x: 60 * (turned ? 9 - column : column), y: 60 * (turned ? row : 9 - row) };
    });
}

interface SquareProps {
    readonly cell: Cell;
    readonly position: Position;
    readonly target: boolean;
}

function Square({ cell, position, target }: SquareProps) {
    const { square, x, y } = cell;
    const last = position.last === square;
    const fill = square === 100 ? '#ffd461' : square % 2 ? '#fff2cb' : '#ead6ad';
    return (
        <g transform={`translate(${x} ${y})`}>
            <rect width="60" height="60" fill={fill} />
            {(last || target) && (
                <rect
                    x="2"
                    y="2"
                    width="56"
                    height="56"
                    fill="none"
                    stroke={target ? '#86296d' : '#193f48'}
                    strokeDasharray={target ? '7 3' : undefined}
                    strokeWidth="4"
                />
            )}
            <text x="5" y="22" fill="#302d23" fontWeight="700" fontSize="20">{square}</text>
        </g>
    );
}

interface RouteProps {
    readonly from: Cell;
    readonly to: Cell;
}

function Route({ from, to }: RouteProps) {
    const rising = to.square > from.square;
    return (
        <g
            transform={`translate(${from.x + 44} ${from.y + 30}) scale(1 ${to.y < from.y ? -1 : 1})`}
            fill={rising ? '#14614c' : '#ad3416'}
        >
            {rising
                ? (
                    <g stroke="#14614c">
                        <path d="M0 0V120" strokeWidth="14" strokeDasharray="4 9" />
                        <path d="M-7 0V120 M7 0V120" strokeWidth="4" />
                    </g>
                )
                : (
                    <path
                        d="M0 0 C-19 40 19 70 0 120"
                        fill="none"
                        stroke="#bd421f"
                        strokeWidth="10"
                        strokeLinecap="round"
                    />
                )}
            <path d="M-14 114h28l-14 18Z" />
        </g>
    );
}

interface PawnProps {
    readonly cells: readonly Cell[];
    readonly position: Position;
    readonly square: number;
    readonly seat: number;
    readonly pawn: number;
}

function usePawnMotion({ square, position, cells }: PawnProps) {
    const token = useRef<SVGGElement>(null);
    const previous = useRef(square);
    useLayoutEffect(() => {
        const start = previous.current;
        previous.current = square;
        if (!square || start === square || !token.current || matchMedia('(prefers-reduced-motion: reduce)').matches) {
            return;
        }
        const landing = start + position.die;
        if (destination(landing) !== square) {
            return;
        }
        const steps = Array.from({ length: position.die + 1 }, (_, step) => start + step);
        if (landing !== square) {
            steps.push(landing, square);
        }
        const frames = steps.map((step) => ({
            transform: `translate(${cells[step].x - cells[square].x}px, ${cells[step].y - cells[square].y}px)`
        }));
        const animation = token.current.animate(frames, { duration: steps.length * 90, easing: 'ease-out' });
        return () => animation.cancel();
    }, [square, cells, position.die]);
    return token;
}

function Pawn(props: PawnProps) {
    const { square, seat, pawn, position, cells } = props;
    const token = usePawnMotion(props);
    if (!square) {
        return null;
    }
    const { pawns } = position;
    const occupants = pawns.flatMap((row, index) =>
        row.flatMap((step, piece) => step === square ? [index * 2 + piece] : [])
    );
    const slot = occupants.indexOf(seat * 2 + pawn);
    const columns = occupants.length > 4 ? 4 : Math.min(occupants.length, 2);
    const rows = Math.ceil(occupants.length / columns);
    const size = Math.min(1, 1.6 / columns, 1.2 / rows);
    const left = cells[square].x + (slot % columns + 0.5) * 60 / columns;
    const top = cells[square].y + 23 + (Math.floor(slot / columns) + 0.5) * 34 / rows;
    const name = colours[seat][0] + (pawns[seat].length === 1 ? '' : pawn + 1);
    return (
        <g transform={`translate(${left} ${top})`}>
            <g ref={token}>
                <g transform={`scale(${size})`}>
                    <rect
                        x="-17"
                        y="-13"
                        width="34"
                        height="26"
                        rx="11"
                        className={'colour' + seat}
                        stroke="#fff7da"
                        strokeWidth="2"
                    />
                    <text textAnchor="middle" y="6" fill="white" fontSize="17" fontWeight="800">{name}</text>
                </g>
            </g>
        </g>
    );
}
