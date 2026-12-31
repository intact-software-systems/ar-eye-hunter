import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import { forecast, legalOrders, nightMarket, salePrice, type Position } from './night-market.ts';

export function chooseTurn(position: Position, level: Difficulty, random: number) {
    if (position.result) {
        return;
    }
    const strategy = {
        legalTurns(current: Position) {
            const orders = legalOrders(current);
            if (level === 'Easy') {
                return orders;
            }
            const first = Math.floor(random * orders.length);
            return [...orders.slice(first), ...orders.slice(0, first)];
        },
        apply: nightMarket.rules(position.scores.length).apply,
        evaluate: level === 'Hard' || level === 'Expert' ? projectedMargin : cash,
        mediumNodes: 7,
        hardNodes: 90
    };
    return searchTurn({ position, level, random, strategy });
}

function cash(position: Position, side: number) {
    return position.scores[side] * 10 + Math.min(position.stock[side], 3);
}

function projectedMargin(position: Position, side: number) {
    const values = position.scores.map((score, seat) => score + futureSales(position, seat));
    return values[side] - Math.max(...values.filter((_, seat) => seat !== side));
}

function futureSales(position: Position, seat: number) {
    if (position.result) {
        return 0;
    }
    const { day, scores, stock, sellers } = position;
    const count = scores.length;
    const opener = (day - 1) % count;
    const pending = (seat + count - opener) % count >= (position.side + count - opener) % count;
    const prices = [];
    for (let date = pending ? day : day + 1; date <= forecast.length; date++) {
        const market = { ...position, day: date };
        let best = 0;
        for (let stall = 0; stall < sellers.length; stall++) {
            if (date !== day || sellers[stall] === -1) {
                best = Math.max(best, salePrice(market, stall, seat));
            }
        }
        prices.push(best);
    }
    // One day spent restocking replaces a sale and supplies the other three.
    const restocks = Math.max(0, Math.ceil((prices.length - stock[seat]) / 4));
    return prices.sort((a, b) => a - b).slice(restocks).reduce((sum, price) => sum + price, 0);
}
