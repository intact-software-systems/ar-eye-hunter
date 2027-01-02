import { computeShuffledOrder } from '../../../../packages/shared/random/compute-shuffled-order.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import type {
    Outcome,
    TableRules,
    TurnState
} from '../table-match.ts';

export type Tile = readonly [number, number];
export type Placement = readonly [number, 'left' | 'right'];
export type Action = Placement | 'draw' | 'pass';

export interface Position extends TurnState {
    readonly deal: readonly Tile[];
    readonly chain: readonly Tile[];
    readonly hands: readonly (readonly Tile[])[];
    readonly stock: readonly Tile[];
    readonly passed: boolean;
}

export interface View extends TurnState {
    readonly chain: readonly Tile[];
    readonly hand: readonly Tile[];
    readonly opponentCount: number;
    readonly stockCount: number;
}

export interface PublicView extends TurnState {
    readonly chain: readonly Tile[];
    readonly counts: readonly number[];
    readonly stockCount: number;
}

const names = ['Ruby', 'Ivory'];
const doubleSix = Array.from({ length: 7 }, (_, low) => Array.from({ length: 7 - low }, (_, i): Tile => [low, low + i]))
    .flat();

function sample() {
    return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}

export const dominoes: PartyGame<Position, Action, View> = {
    ...serverGames.dominoes,
    colours: () => names,
    rules: () => createDominoes(sample),
    view: toView,
    isAction(value): value is Action {
        return value === 'draw' || value === 'pass' ||
            (Array.isArray(value) && value.length === 2 && Number.isInteger(value[0]) && value[0] >= 0 &&
                (value[1] === 'left' || value[1] === 'right'));
    }
};

export function createDominoes(random: () => number): TableRules<Position, Action> {
    return {
        ...serverGames.dominoes,
        initial() {
            return toOpening(computeShuffledOrder(doubleSix, random));
        },
        apply,
        describe(action, { side, hands }) {
            const name = names[side];
            if (action === 'draw') {
                return name + ' drew a tile';
            }
            if (action === 'pass') {
                return name + ' passed';
            }
            const [index, end] = action;
            return name + ' · ' + hands[side][index].join('–') + ' ' + end;
        }
    };
}

export function isDeal(value: unknown): value is readonly Tile[] {
    return Array.isArray(value) && value.length === doubleSix.length &&
        doubleSix.every(([low, high]) =>
            value.some((tile) => Array.isArray(tile) && tile.length === 2 && tile[0] === low && tile[1] === high)
        );
}

export function toOpening(deal: readonly Tile[]): Position {
    return {
        deal,
        side: 0,
        hands: [deal.slice(0, 7), deal.slice(7, 14)],
        stock: deal.slice(14),
        chain: [],
        passed: false
    };
}

export function toPublicView({ chain, hands, stock, side, result }: Position): PublicView {
    return { chain, side, result, counts: hands.map((hand) => hand.length), stockCount: stock.length };
}

function toView({ chain, hands, stock, side, result }: Position, seat: number): View {
    return { chain, side, result, hand: hands[seat], opponentCount: hands[1 - seat].length, stockCount: stock.length };
}

export function legalTurns({ chain, hand, result, stockCount }: View): Action[] {
    if (result) {
        return [];
    }
    const actions: Action[] = [];
    for (const [index, tile] of hand.entries()) {
        if (chain.length && tile.includes(chain[0][0])) {
            actions.push([index, 'left']);
        }
        if (!chain.length || tile.includes(chain[chain.length - 1][1])) {
            actions.push([index, 'right']);
        }
    }
    return actions.length ? actions : [stockCount ? 'draw' : 'pass'];
}

function apply(position: Position, action: Action): Either<string, Position> {
    const { side, hands, stock, passed, chain } = position;
    const legal = legalTurns(toView(position, side));
    if (
        !legal.some((move) =>
            move === action || typeof move !== 'string' && move[0] === action[0] && move[1] === action[1]
        )
    ) {
        return Either.ofLeft('Choose a matching tile, draw if blocked or pass when the stock is empty.');
    }

    const next = side === 0 ? 1 : 0;
    const hand = hands[side];
    if (action === 'draw') {
        return Either.ofRight({ ...position, hands: hands.with(side, [...hand, stock[0]]), stock: stock.slice(1) });
    }
    if (action === 'pass') {
        return Either.ofRight({
            ...position,
            side: next,
            passed: true,
            result: passed ? scoreBlock(hands) : undefined
        });
    }

    const [index, end] = action;
    const tile = hand[index];
    const extended = extend(chain, tile, end);
    const remaining = hand.toSpliced(index, 1);
    const result = remaining.length
        ? undefined
        : { winner: side, reason: names[side] + ' went out · ' + points(pips(hands[next])) };
    return Either.ofRight({
        ...position,
        side: next,
        chain: extended,
        hands: hands.with(side, remaining),
        passed: false,
        result
    });
}

export function extend(chain: readonly Tile[], tile: Tile, end: Placement[1]): readonly Tile[] {
    const [low, high] = tile;
    if (!chain.length) {
        return [tile];
    }
    if (end === 'left') {
        return [high === chain[0][0] ? tile : [high, low], ...chain];
    }
    return [...chain, low === chain[chain.length - 1][1] ? tile : [high, low]];
}

function scoreBlock(hands: Position['hands']): Outcome {
    const difference = pips(hands[1]) - pips(hands[0]);
    if (!difference) {
        return { winner: 'draw', reason: 'Blocked · Equal pips' };
    }
    const winner = difference > 0 ? 0 : 1;
    return { winner, reason: 'Blocked · ' + names[winner] + ' earns ' + points(Math.abs(difference)) };
}

function points(count: number) {
    return count + (count === 1 ? ' point' : ' points');
}

function pips(hand: readonly Tile[]) {
    return hand.reduce((sum, [low, high]) => sum + low + high, 0);
}
