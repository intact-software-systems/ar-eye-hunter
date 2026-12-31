import { useState } from 'react';

import { seatColours } from '../party/seat-colours.ts';
import type { BoardProps } from '../table-match.ts';
import { legalSites, previewOrder, type Action, type Position } from './ridge-lines.ts';
import { computeIncome, computeSupply, ridges, sites, trails, type Post } from './trails.ts';
import './ridge-lines.css';

interface RidgeBoardProps extends BoardProps<Position, Action, number> {
    readonly lastMove?: string;
    readonly watching?: boolean;
}

const layouts = [
    [[11, 50], [89, 50], [], [], [22, 24], [78, 24], [22, 76], [78, 76], [50, 13], [50, 50], [50, 87]],
    [[11, 11], [89, 11], [50, 89], [], [30, 18], [70, 18], [50, 66], [], [17, 47], [50, 35], [83, 47]],
    [[11, 11], [89, 89], [89, 11], [11, 89], [27, 31], [73, 69], [73, 31], [27, 69], [50, 13], [50, 50], [50, 87]]
];

interface ChartProps {
    readonly board: readonly Post[];
    readonly count: number;
    readonly selected: number | undefined;
    readonly last: number;
    readonly list: boolean;
    readonly legal: readonly number[];
    readonly flip: boolean;
    select(site: number): void;
}

export function RidgeLinesBoard(props: RidgeBoardProps) {
    const { position, watching, lastMove } = props;
    const [list, setList] = useState(false);
    return (
        <div className="ridge-lines" role="group" aria-label="Ridge Lines board">
            <div className="ridge-scores">
                <b>Round {position.round}/8</b>
                {position.scores.map((score, index) => (
                    <b key={index} className={'colour' + index}>{seatColours[index]} {score}</b>
                ))}
                {!watching && <button onClick={() => setList(!list)}>{list ? 'Map' : 'Site list'}</button>}
            </div>
            <Order key={position.round + '-' + position.side} {...props} list={list} />
            {watching && lastMove && <span>{lastMove}</span>}
            {watching && position.result && <span>{position.result.reason}</span>}
        </div>
    );
}

function Order(
    { position, onTurn, disabled, ended, list, watching, orientation }: RidgeBoardProps & { readonly list: boolean; }
) {
    const [target, select] = useState<number>();
    const [supply, setSupply] = useState(2);
    const active = !disabled && !ended && !watching;
    const selected = active ? target : undefined;
    const action = selected === undefined ? undefined : selected + (supply - 1) * sites.length;
    const board = action === undefined ? position.board : previewOrder(position, action);
    const count = position.scores.length;
    const income = computeIncome(board, count);
    return (
        <>
            <Chart
                board={board}
                count={count}
                selected={selected}
                last={position.last}
                list={list}
                legal={active ? legalSites(position) : []}
                flip={orientation === 1}
                select={select}
            />
            {active && (
                <div className="ridge-orders">
                    <div aria-live="polite">
                        {selected === undefined
                            ? 'Choose a camp, pass or peak'
                            : 'Preview · ' + sites[selected] + ' · ' + describePost(board[selected])}
                        <div>
                            If scored now ·{' '}
                            {income.map((points, seat) => seatColours[seat] + ' +' + points).join(' · ')}
                        </div>
                    </div>
                    {[1, 2].map((amount) => (
                        <button
                            key={amount}
                            onClick={() => setSupply(amount)}
                            aria-pressed={supply === amount}
                        >
                            {amount} supply
                        </button>
                    ))}
                    <button disabled={action === undefined} onClick={() => action !== undefined && onTurn(action)}>
                        Send order
                    </button>
                </div>
            )}
        </>
    );
}

function describePost({ owner, strength }: Post) {
    return owner < 0 ? 'Open' : seatColours[owner] + ' ' + strength;
}

function Chart({ board, count, last, selected, list, legal, flip, select }: ChartProps) {
    const links = trails(count);
    const supply = computeSupply(board, count);
    const points = layouts[count - 2].map(([x, y]) => flip ? [100 - x, 100 - y] : [x, y]);
    return (
        <div className={list ? 'ridge-list' : 'ridge-map'}>
            {!list && <SupplyLines links={links} points={points} supply={supply} board={board} />}
            {links.map((adjacent, site) => {
                if (!adjacent.length) {
                    return null;
                }
                const [x, y] = points[site];
                const post = board[site];
                const state = describePost(post) +
                    (post.owner < 0 ? '' : supply.has(site) ? ' · supplied' : ' · cut off');
                const label = sites[site] + ' · ' + state + ' · links to ' +
                    adjacent.map((other) => sites[other]).join(', ');
                const icon = ridges.includes(site) ? '▲ ' : site < 4 ? '⚑ ' : '';
                return (
                    <button
                        key={site}
                        aria-label={label}
                        aria-pressed={selected === site}
                        disabled={!legal.includes(site)}
                        style={{ left: x + '%', top: y + '%' }}
                        className={'colour' + post.owner}
                        data-last={site === last}
                        data-isolated={post.owner >= 0 && !supply.has(site)}
                        onClick={() => select(site)}
                    >
                        {list ? label : (
                            <>
                                <span>{icon}{sites[site].split(' ')[0]}</span>
                                <b>{post.owner < 0 ? '–' : seatColours[post.owner][0] + post.strength}</b>
                            </>
                        )}
                    </button>
                );
            })}
        </div>
    );
}

interface SupplyLinesProps {
    readonly links: readonly (readonly number[])[];
    readonly points: readonly (readonly number[])[];
    readonly supply: ReadonlySet<number>;
    readonly board: readonly Post[];
}
function SupplyLines({ links, points, supply, board }: SupplyLinesProps) {
    return (
        <svg viewBox="0 0 100 100" aria-hidden="true">
            {links.map((adjacent, site) =>
                adjacent.filter((other) => other > site).map((other) => {
                    const joined = supply.has(site) && board[site].owner === board[other].owner;
                    return (
                        <line
                            key={site + '-' + other}
                            x1={points[site][0]}
                            x2={points[other][0]}
                            y1={points[site][1]}
                            y2={points[other][1]}
                            strokeDasharray={joined ? 'none' : '2 1'}
                            strokeWidth={joined ? 1.5 : .75}
                        />
                    );
                })
            )}
        </svg>
    );
}
