import {
    useCallback,
    useMemo,
    useState
} from 'react';

import { BoardViewport } from '../board/board-viewport.tsx';
import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import { computeArea, komi } from './area.ts';
import { Grid, loadScene } from './go-grid.tsx';
import type { Action, Position } from './go.ts';
import { Intersections } from './intersections.tsx';
import { resolveGrid, type Board } from './stones.ts';
import './go.css';

export function GoBoard(props: BoardProps<Position, Action, number>) {
    const { position, disabled, ended, onTurn } = props;
    const grid = resolveGrid(position.board);
    const [zoom, setZoom] = useState(false);
    const minWidth = zoom ? `max(125%, ${grid.size * 48}px)` : undefined;
    const scene = useCallback(() => loadScene(grid), [grid]);
    const scoring = position.passes === 2;
    const area = scoring ? computeArea(position) : undefined;
    const rotated = props.orientation === 1;
    const order = rotated ? grid.points.toReversed() : grid.points;
    const pieces = useMemo<Board>(
        () => position.board.map((stone) => stone === null ? null : stone === 0 ? 1 : 0),
        [position.board]
    );
    const { canvas, visible } = useBoardScene(pieces, scene);
    return (
        <div className="go" role="group" aria-label="Go board">
            <BoardViewport className={zoom ? 'go-window enlarged' : 'go-window'}>
                <div className="board-frame" style={{ minWidth }}>
                    <div className="board">
                        <Grid grid={grid} />
                        <canvas
                            ref={canvas}
                            hidden={!visible}
                            aria-hidden="true"
                            style={{ transform: rotated ? 'rotate(180deg)' : undefined }}
                        />
                        <Intersections {...props} order={order} visible={visible} owners={area?.owners} />
                    </div>
                </div>
            </BoardViewport>
            <div className="go-actions" aria-live="polite">
                {grid.size > 9 && <button onClick={() => setZoom(!zoom)}>{zoom ? 'Zoom out' : 'Zoom in'}</button>}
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
