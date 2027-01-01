import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../packages/shared/api/api-json-value.ts';
import {
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../../../../packages/shared/api/exact-object-decoding.ts';

import * as Dominoes from '../../src/dominoes/dominoes.ts';
import * as FestivalFaces from '../../src/festival-faces/festival-faces.ts';
import * as LanternCase from '../../src/lantern-case/lantern-case.ts';
import { tiles } from '../../src/signal-runs/routes.ts';
import { createSignalRuns } from '../../src/signal-runs/signal-runs.ts';
import { createMatch } from '../../src/table-match.ts';
import * as Waypoints from '../../src/waypoints/waypoints.ts';
import * as WordFerries from '../../src/word-ferries/word-ferries.ts';
import {
    computeRoundTurn,
    createRoundMatch,
    type RoundMatch
} from '../round-match.ts';
import type { Cup } from './cup.ts';
import {
    toRecordedAction,
    toRecordedDice,
    toRecordedDie
} from './to-recorded-action.ts';

interface MatchBinding {
    readonly slot: number;
    readonly attempt: number;
    readonly revision: number;
    readonly started: boolean;
}

export function decodePlay(value: ApiJsonObject, game: Cup['game'], binding: MatchBinding): RoundMatch {
    const match = requireRecord(value.match, 'Match');
    const { id, history } = match;
    requireString(id, 'Match ID');
    const revision = Number(id.split('/')[0]);
    requirePositiveInteger(revision, 'Match start');
    if (
        id !== [revision, binding.slot, binding.attempt].join('/') || !Array.isArray(history) ||
        !history.every((move): move is string => typeof move === 'string' && move.length > 0) ||
        revision + history.length >= binding.revision || (!binding.started && history.length > 0)
    ) {
        throw new TypeError('Invalid tournament match');
    }
    const { position } = match;
    if (!isApiJsonObject(position)) {
        throw new TypeError('Invalid position');
    }
    const orders = toPrivateOrders(game, position, history.length);
    const dice = toRecordedDice(game, position, history)?.values();
    const roll = () => {
        const face = dice?.next().value;
        if (face === undefined) {
            throw new TypeError('Missing recorded die');
        }
        return face;
    };
    let play = dice ? createRoundMatch(game, id, roll) : decodeOpening(game, position, id);
    for (const [revision, move] of history.entries()) {
        const action = orders ? orders[revision] : toRecordedAction(play, move);
        play = computeRoundTurn(
            play,
            { seat: play.match.position.side, id, revision, action },
            dice ? roll : () => toRecordedDie(move)
        );
        if (play.match.result || play.match.revision !== revision + 1) {
            throw new TypeError('Invalid active match history');
        }
    }
    if (dice && !dice.next().done) {
        throw new TypeError('Unused recorded dice');
    }
    return play;
}

function decodeOpening(game: Cup['game'], { deal }: ApiJsonObject, id: string): RoundMatch {
    const seats = [0, 1] as const;
    switch (game) {
        case 'dominoes':
            if (Dominoes.isDeal(deal)) {
                const rules = { ...Dominoes.dominoes.rules(2), initial: () => Dominoes.toOpening(deal) };
                return { game, match: createMatch(rules, id) };
            }
            break;
        case 'lantern-case':
            if (LanternCase.isDeal(deal)) {
                return { game, match: createMatch(LanternCase.createLanternCase(seats, () => deal), id) };
            }
            break;
        case 'word-ferries':
            if (WordFerries.isDeal(deal)) {
                return { game, match: createMatch(WordFerries.createWordFerries(seats, () => deal), id) };
            }
            break;
        case 'waypoints':
            if (Waypoints.isDeal(deal)) {
                return { game, match: createMatch(Waypoints.createWaypoints(seats, () => deal), id) };
            }
            break;
        case 'festival-faces':
            if (FestivalFaces.isDeal(deal)) {
                return { game, match: createMatch(FestivalFaces.createFestivalFaces(seats, () => deal), id) };
            }
            break;
        case 'signal-runs':
            if (Array.isArray(deal) && deal.length === tiles.length && tiles.every((tile) => deal.includes(tile))) {
                return { game, match: createMatch(createSignalRuns(seats, () => deal), id) };
            }
            throw new TypeError('Invalid signal deal');
        default:
            return createRoundMatch(game, id);
    }
    throw new TypeError('Invalid tournament deal');
}

function toPrivateOrders(
    game: Cup['game'],
    position: ApiJsonObject,
    count: number
): readonly ApiJsonValue[] | undefined {
    if (game === 'battleship') {
        const { fleets, attacks } = position;
        if (
            !Array.isArray(fleets) || fleets.length !== Math.min(2, count) ||
            !Array.isArray(attacks) || attacks.length !== 2 || !attacks.every(Array.isArray)
        ) {
            throw new TypeError('Invalid naval deployment');
        }
        const shots = count - fleets.length;
        const [navy, gold] = attacks;
        if (navy.length !== Math.ceil(shots / 2) || gold.length !== Math.floor(shots / 2)) {
            throw new TypeError('Invalid shot count');
        }
        const orders = [...fleets];
        for (let index = 0; index < shots; index++) {
            const shot = attacks[index % 2][Math.floor(index / 2)];
            const { cell } = requireRecord(shot, 'Shot');
            if (typeof cell !== 'number') {
                throw new TypeError('Invalid shot');
            }
            orders.push(cell);
        }
        return orders;
    }
    if (game === 'lantern-case' || game === 'mist-patrol' || game === 'festival-faces') {
        const { orders } = position;
        if (!Array.isArray(orders) || orders.length !== count) {
            throw new TypeError('Invalid order count');
        }
        return orders;
    }
}
