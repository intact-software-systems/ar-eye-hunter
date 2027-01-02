import { useState } from 'react';

import { usePrivateDraft } from '../local/private-turn.ts';
import { toSeatRows } from '../party/to-seat-rows.ts';
import type { BoardProps } from '../table-match.ts';
import {
    computeBuild,
    goals,
    routes,
    toTiles
} from './routes.ts';
import {
    colours,
    type Action,
    type View
} from './signal-runs.ts';
import './signal-runs.css';

interface SignalBoardProps extends BoardProps<View, Action, number> {
    readonly lastMove?: string;
}
interface SignalRowProps {
    readonly tiles: readonly string[];
    readonly selected: readonly string[];
    readonly disabled: boolean;
    select(tile: string): void;
}

export function SignalRunsBoard(props: SignalBoardProps) {
    const { position, lastMove, ended } = props;
    const [zoom, setZoom] = useState(false);
    return (
        <div role="group" aria-label="Signal Runs board" className="signals" data-zoom={zoom}>
            <div className="signal-scores">
                {!ended && position.rack.length > 0 && (
                    <button onClick={() => setZoom(!zoom)}>{zoom ? 'Fit board' : 'Zoom in'}</button>
                )}
                {toSeatRows(position.scores, props.orientation).map(([index, score]) => (
                    <b key={index} className={'colour' + index}>
                        {colours[index]} · {score} pts · {position.counts[index]} left
                    </b>
                ))}
            </div>
            <div className="signal-goals">
                {goals.map((goal, index) => <span key={goal}>{goal} · {colours[position.goals[index]] ?? '+5'}</span>)}
            </div>
            {lastMove && <div>{lastMove}</div>}
            {position.result && <div>{position.result.reason}</div>}
            {ended || !position.rack.length
                ? (
                    <div className="signal-public">
                        {position.routes.map((route) => (
                            <div key={route}>
                                {toTiles(route).map((tile) => <b key={tile} data-line={tile[0]}>{tile}</b>)}
                            </div>
                        ))}
                    </div>
                )
                : <Draft {...props} key={position.side + '-' + position.stockCount + '-' + position.passes} />}
        </div>
    );
}

function Draft({ position, disabled, onTurn }: SignalBoardProps) {
    const [{ routes: edits }, save] = usePrivateDraft();
    const { undo, selected } = edits ?? { undo: [], selected: [] };
    const draft = undo.at(-1) ?? position.routes;
    const rack = position.rack.filter((tile) => !draft.some((route) => route.includes(tile))).toSorted();
    const build = computeBuild(position, draft, position.side);
    const row = {
        disabled,
        selected,
        select(tile: string) {
            const next = selected.includes(tile) ? selected.filter((value) => value !== tile) : [...selected, tile];
            save({ routes: { undo, selected: next } });
        }
    };
    function move(index: number) {
        save({ routes: { undo: [...undo, moveTiles(draft, selected, index)], selected: [] } });
    }
    function submit(action: Action) {
        save({});
        onTurn(action);
    }
    return (
        <>
            <RouteRows {...row} draft={draft} move={move} />
            <div>Supply · {position.stockCount} &nbsp; Your rack</div>
            <div className="signal-row" role="group" aria-label="Your rack">
                <SignalRow {...row} tiles={rack} />
            </div>
            <div aria-live="polite">
                {build
                    ? 'Ready · +' + build.points + ' points'
                    : undo.length
                    ? 'Keep valid routes and add a rack tile.'
                    : 'Select 3+ in sequence or with matching numbers.'}
            </div>
            <div className="signal-actions">
                <button disabled={disabled || !selected.length} onClick={() => move(draft.length)}>New route</button>
                <button
                    disabled={disabled || !undo.length}
                    onClick={() => {
                        save({ routes: { undo: undo.slice(0, -1), selected: [] } });
                    }}
                >
                    Undo
                </button>
                <button disabled={disabled || !build} onClick={() => submit(draft)}>Commit table</button>
                <button disabled={disabled} onClick={() => submit(position.stockCount ? 'draw' : 'pass')}>
                    {position.stockCount ? 'Draw tile' : 'Pass'}
                </button>
            </div>
        </>
    );
}

interface RouteRowsProps extends Omit<SignalRowProps, 'tiles'> {
    readonly draft: readonly string[];
    move(index: number): void;
}
function RouteRows({ draft, move, ...row }: RouteRowsProps) {
    return (
        <div className="signal-lines">
            {draft.map((route, index) => (
                <div className="signal-row" key={index}>
                    <SignalRow {...row} tiles={toTiles(route)} />
                    <button disabled={row.disabled || !row.selected.length} onClick={() => move(index)}>
                        Add to {index + 1}
                    </button>
                    {!routes.has(route) && <span>Needs repair</span>}
                </div>
            ))}
            {!draft.length && <span>Open the first route</span>}
        </div>
    );
}

function SignalRow({ tiles, selected, disabled, select }: SignalRowProps) {
    return tiles.map((tile) => (
        <button
            key={tile}
            data-line={tile[0]}
            disabled={disabled}
            aria-pressed={selected.includes(tile)}
            onClick={() => select(tile)}
        >
            {tile}
        </button>
    ));
}

function moveTiles(draft: readonly string[], selected: readonly string[], index: number) {
    const next = draft.map((route, i) => {
        const left = toTiles(route).filter((tile) => !selected.includes(tile));
        return (i === index ? [...left, ...selected].sort() : left).join('');
    });
    if (index === draft.length) {
        next.push(selected.toSorted().join(''));
    }
    return next.filter(Boolean);
}
