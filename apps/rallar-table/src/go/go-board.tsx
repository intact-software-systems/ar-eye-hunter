import { useState, type KeyboardEvent } from 'react';

import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import { computeArea, komi } from './area.ts';
import { colours, type Action, type Position } from './go.ts';
import { computeGroup, computePlacement, coordinate, neighbours, points, size } from './stones.ts';
import './go.css';

export function GoBoard(props: BoardProps<Position, Action, number>) {
    const { position, disabled, ended, onTurn } = props;
    const scoring = position.passes === 2;
    const area = scoring ? computeArea(position) : undefined;
    const pieces = position.board.map((stone) => stone === null ? null : stone === 0 ? 1 : 0);
    const { canvas, visible } = useBoardScene(pieces, loadScene);
    return (
        <div className="go" role="group" aria-label="Go board">
            <div className="board-frame">
                <div className="board">
                    <Grid />
                    <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
                    <Intersections {...props} visible={visible} owners={area?.owners} />
                </div>
            </div>
            <div className="go-actions" aria-live="polite">
                {area
                    ? (
                        <div>
                            <b>Black {area.black} · White {area.white}</b>
                            <p>{komi} komi included · {area.neutral} neutral</p>
                            {!ended && <p>{position.agreed ? 'One approval · ' : ''}Tap groups to mark or restore</p>}
                        </div>
                    )
                    : !ended && <span>{position.passes ? 'One pass · Pass to score' : 'Place a stone'}</span>}
                {!ended && (scoring
                    ? (
                        <div>
                            <button disabled={disabled} onClick={() => onTurn('agree')}>Agree score</button>
                            <button disabled={disabled} onClick={() => onTurn('resume')}>Resume play</button>
                        </div>
                    )
                    : <button disabled={disabled} onClick={() => onTurn('pass')}>Pass</button>)}
            </div>
        </div>
    );
}

interface IntersectionsProps extends BoardProps<Position, Action, number> {
    readonly visible: boolean;
    readonly owners: Position['board'] | undefined;
}

function Intersections({ position, disabled, ended, onTurn, visible, owners }: IntersectionsProps) {
    const [focus, setFocus] = useState(40);
    return (
        <div className="go-points" onKeyDown={moveFocus}>
            {position.board.map((stone, point) => {
                const dead = position.dead.includes(point);
                const name = stone === null ? 'empty' : colours[stone];
                const issue = owners ? (stone === null && 'Choose a group') : computePlacement(position, point).left;
                const blocked = disabled || ended || !!issue;
                const owner = owners?.[point];
                const territory = owner != null && (dead || stone === null) ? colours[owner] : '';
                const label = coordinate(point) + ', ' + name + (dead ? ', marked dead' : '') +
                    (territory ? ', ' + territory + ' territory' : '');
                return (
                    <button
                        key={point}
                        title={issue || label}
                        aria-label={label}
                        aria-description={stone === null ? issue || undefined : libertyDescription(position, point)}
                        aria-disabled={blocked}
                        tabIndex={point === focus ? 0 : -1}
                        onFocus={() => setFocus(point)}
                        onClick={blocked ? undefined : () => onTurn(point)}
                        data-stone={name}
                        data-flat={!visible}
                        data-territory={territory}
                    >
                        {dead ? <span aria-hidden="true">×</span> : !owners && point === position.last ? <i /> : null}
                    </button>
                );
            })}
        </div>
    );
}

function libertyDescription(position: Position, point: number) {
    const { liberties } = computeGroup(position.board, point);
    return liberties === 1 ? '1 liberty' : liberties + ' liberties';
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const point = buttons.findIndex((button) => button === event.target);
    const offset = new Map([['ArrowLeft', -1], ['ArrowRight', 1], ['ArrowUp', -size], ['ArrowDown', size]]).get(
        event.key
    );
    if (offset === undefined) {
        return;
    }
    event.preventDefault();
    const next = point + offset;
    if (neighbours[point].includes(next)) {
        buttons[next].focus();
    }
}

function Grid() {
    return (
        <svg viewBox="0 0 900 900" aria-hidden="true">
            {points.slice(0, size).map((line) => {
                const p = 50 + 100 * line;
                return <path key={line} d={`M50 ${p}h800 M${p} 50v800`} stroke="#4a2915" strokeWidth="2.6" />;
            })}
            {[20, 24, 40, 56, 60].map((point) => (
                <circle
                    key={point}
                    cx={50 + 100 * (point % size)}
                    cy={50 + 100 * Math.floor(point / size)}
                    r="9"
                    fill="#392419"
                />
            ))}
        </svg>
    );
}

async function loadScene() {
    const { MorrisScene } = await import('../morris/morris-scene.ts');
    // MorrisScene uses an eight-unit viewport and indexes ivory before onyx.
    const centres = points.map((point) => ({
        x: (point % size + .5) * 8 / size,
        y: (Math.floor(point / size) + .5) * 8 / size
    }));
    return (canvas: HTMLCanvasElement) => new MorrisScene(canvas, centres);
}
