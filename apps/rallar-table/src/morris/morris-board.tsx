import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { BoardProps } from '../table-match.ts';

import type { MorrisScene } from './morris-scene.ts';
import {
    colours,
    legalTurns,
    points,
    type Action,
    type Position
} from './morris.ts';
import './morris.css';

interface Selection {
    readonly from: number | null;
    readonly to: number | undefined;
}

interface SurfaceProps {
    readonly board: Position['board'];
    readonly available: ReadonlySet<number | null>;
    readonly selected: number | undefined;
    readonly step: keyof Action;
    readonly disabled: boolean;
    readonly select: (index: number) => void;
}

const files = Array.from('abcdefg');
const centres = points.map((point) => ({ x: files.indexOf(point[0]) + 1, y: 8 - Number(point[1]) }));

export function MorrisBoard({ position, seat, disabled, onTurn }: BoardProps<Position, Action>) {
    const [preview, setPreview] = useState<Selection>();
    const locked = disabled || position.side !== seat || !!position.result;
    // Idle snapshots recreate the same position while the player is choosing a capture.
    const boardKey = position.board.join(',');
    useLayoutEffect(() => setPreview(undefined), [boardKey, position.side, position.reserves[seat], locked]);

    const turns = locked ? [] : legalTurns(position);
    const from = preview?.from ?? null;
    const to = preview?.to;
    const candidates = turns.filter((turn) => (!preview || turn.from === from) && (to === undefined || turn.to === to));
    const step = to !== undefined ? 'remove' : preview || position.reserves[seat] ? 'to' : 'from';
    const available = new Set(candidates.map((turn) => turn[step]));
    const { board, reserves } = computePreview(position, preview);

    function select(index: number) {
        const action = candidates.find((turn) => turn[step] === index);
        if (!action) {
            setPreview(undefined);
        }
        else if (step === 'from') {
            setPreview({ from: index, to: undefined });
        }
        else if (step === 'to' && action.remove !== null) {
            setPreview({ from, to: index });
        }
        else {
            setPreview(undefined);
            onTurn(action);
        }
    }

    return (
        <div className="morris">
            <div className="morris-frame">
                <Surface
                    board={board}
                    available={available}
                    selected={to ?? from ?? undefined}
                    step={step}
                    disabled={locked}
                    select={select}
                />
            </div>
            <div className="morris-guide">
                <p aria-live="polite">{!locked && computePrompt(position, preview)}</p>
                <span>In hand</span>
                {reserves.map((count, index) => (
                    <span key={index}>
                        <i className={'colour' + index} />
                        {colours[index]} {count}
                    </span>
                ))}
            </div>
        </div>
    );
}

function computePreview(position: Position, preview: Selection | undefined): Pick<Position, 'board' | 'reserves'> {
    if (preview?.to === undefined) {
        return position;
    }
    const board = [...position.board];
    const reserves: [number, number] = [...position.reserves];
    if (preview.from === null) {
        reserves[position.side]--;
    }
    else {
        board[preview.from] = null;
    }
    board[preview.to] = position.side;
    return { board, reserves };
}

function computePrompt(position: Position, preview: Selection | undefined) {
    if (preview?.to !== undefined) {
        return 'Mill! Remove a stone';
    }
    if (position.reserves[position.side]) {
        return 'Place a stone';
    }
    const flying = position.board.filter((piece) => piece === position.side).length === 3;
    if (!preview) {
        return flying ? 'Choose a stone to fly' : 'Choose a stone to slide';
    }
    return flying ? 'Fly to any empty point' : 'Slide to a linked point';
}

function Surface({ board, available, selected, step, disabled, select }: SurfaceProps) {
    const { canvas, visible } = useScene(board);
    return (
        <div className="morris-surface" role="group" aria-label="Nine Men’s Morris board">
            <svg aria-hidden="true" viewBox="0 0 8 8">
                <g fill="#6a4328" fontSize=".28" fontWeight="600" textAnchor="middle" dominantBaseline="central">
                    {files.map((file, index) => (
                        <g key={file}>
                            <text x={index + 1} y="7.73">{file}</text>
                            <text x=".27" y={7 - index}>{index + 1}</text>
                        </g>
                    ))}
                </g>
                <path
                    d="M1 1H7V7H1Z M2 2H6V6H2Z M3 3H5V5H3Z M1 4H3 M5 4H7 M4 1V3 M4 5V7"
                    strokeWidth=".043"
                    stroke="#402719"
                    fill="none"
                />
                <path d="M4 3.67L4.07 3.93L4.33 4L4.07 4.07L4 4.33L3.93 4.07L3.67 4L3.93 3.93Z" fill="#ac763d" />
                {centres.map(({ x, y }, index) => (
                    <circle key={index} cx={x} cy={y} r=".114" stroke="#b88c55" strokeWidth=".025" fill="#362315" />
                ))}
            </svg>
            <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
            {board.map((piece, index) => {
                const { x, y } = centres[index];
                const hint = available.has(index);
                const name = piece === null ? 'empty' : colours[piece];
                const mark = index === selected ? 'chosen' : hint ? step : '';
                return (
                    <button
                        key={index}
                        type="button"
                        disabled={disabled}
                        aria-label={points[index] + ' ' + name + (hint ? ' available' : '')}
                        style={{ left: x * 12.5 + '%', top: y * 12.5 + '%' }}
                        data-mark={mark}
                        onClick={() => select(index)}
                    >
                        {!visible && piece !== null && <i className={'colour' + piece} />}
                    </button>
                );
            })}
        </div>
    );
}

function useScene(board: Position['board']) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const scene = useRef<MorrisScene | undefined>(undefined);
    const [visible, setVisible] = useState(false);
    useLayoutEffect(() => {
        if (visible) {
            scene.current?.draw(board);
        }
    }, [visible, board]);

    useEffect(() => {
        const element = canvas.current!;
        const controller = new AbortController();
        const { signal } = controller;
        const lost = (event: Event) => {
            event.preventDefault();
            setVisible(false);
        };
        const restored = () => setVisible(true);
        void import('./morris-scene.ts').then(({ MorrisScene }) => {
            if (signal.aborted) {
                return;
            }
            scene.current = new MorrisScene(element, centres);
            element.addEventListener('webglcontextlost', lost, { signal });
            element.addEventListener('webglcontextrestored', restored, { signal });
            setVisible(true);
        }).catch(() => {
            if (!signal.aborted) {
                setVisible(false);
            }
        });
        return () => {
            controller.abort();
            scene.current?.dispose();
            scene.current = undefined;
        };
    }, []);
    return { canvas, visible };
}
