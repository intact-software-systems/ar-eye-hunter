import { useState, type KeyboardEvent } from 'react';

import type { BoardProps } from '../table-match.ts';
import {
    colours,
    type Action,
    type Position
} from './go.ts';
import {
    computeGroup,
    computePlacement,
    resolveGrid,
    type GoGrid
} from './stones.ts';

interface IntersectionsProps extends BoardProps<Position, Action, number> {
    readonly order: readonly number[];
    readonly visible: boolean;
    readonly owners: Position['board'] | undefined;
}

export function Intersections({ position, disabled, ended, onTurn, order, visible, owners }: IntersectionsProps) {
    const grid = resolveGrid(position.board);
    const [focus, setFocus] = useState(Math.floor(grid.points.length / 2));
    return (
        <div
            className="go-points"
            style={{ gridTemplate: 'repeat(' + grid.size + ',1fr) / repeat(' + grid.size + ',1fr)' }}
            onKeyDown={(event) => moveFocus(event, grid)}
        >
            {order.map((point) => {
                const stone = position.board[point];
                const dead = position.dead.includes(point);
                const name = stone === null ? 'empty' : colours[stone];
                const issue = owners ? (stone === null && 'Choose a group') : computePlacement(position, point).left;
                const blocked = disabled || ended || !!issue;
                const owner = owners?.[point];
                const territory = owner != null && (dead || stone === null) ? colours[owner] : '';
                const label = grid.coordinate(point) + ', ' + name + (dead ? ', marked dead' : '') +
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

function moveFocus(event: KeyboardEvent<HTMLDivElement>, { size, neighbours }: GoGrid) {
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const slot = buttons.findIndex((button) => button === event.target);
    const offset = new Map([['ArrowLeft', -1], ['ArrowRight', 1], ['ArrowUp', -size], ['ArrowDown', size]]).get(
        event.key
    );
    if (offset === undefined) {
        return;
    }
    event.preventDefault();
    const next = slot + offset;
    if (neighbours[slot].includes(next)) {
        buttons[next].focus();
    }
}
