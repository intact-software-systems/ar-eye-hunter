import {
    Chess,
    type Color,
    type Move,
    type Square
} from '@weshell/xiangqi.js';

export interface Threats {
    readonly forcing: boolean;
    readonly attacks: ReadonlyMap<Square, readonly Square[]>;
}

export function crossedRiver(color: Color, square: Square): boolean {
    return color === 'w' ? square[1] >= '5' : square[1] <= '4';
}

// Club Xiangqi advanced rules, https://www.clubxiangqi.com/rules.php.
// A check takes precedence over incidental chases on the same turn.
export function computeThreats(game: Chess, move: Move): Threats {
    const attacks = new Map<Square, Square[]>();
    if (move.isCheck) {
        const general = game.findPiece({ color: game.turn(), type: 'k' })[0];
        attacks.set(general, game.attackers(general, move.color));
        return { forcing: true, attacks };
    }

    const attack = new Chess(move.after.replace(' ' + game.turn() + ' ', ' ' + move.color + ' '));
    let forcing = false;
    for (const action of attack.moves()) {
        const from = action.slice(0, 2) as Square;
        const to = action.slice(2) as Square;
        const target = game.get(to);
        if (!target || target.type === 'p' && !crossedRiver(target.color, to)) {
            continue;
        }
        const attacker = game.get(from)!;
        if (!causesAttack(move, from, to)) {
            continue;
        }
        if (attacker.type === target.type && game.moves({ square: to }).includes(to + from)) {
            continue;
        }
        forcing = true;
        if (
            target.type === 'r' && (attacker.type === 'n' || attacker.type === 'c') ||
            !protectedAfterCapture(attack, from, to)
        ) {
            attacks.set(to, [...attacks.get(to) ?? [], from]);
        }
    }
    return { forcing, attacks };
}

function causesAttack(move: Move, from: Square, to: Square): boolean {
    if (from === move.to) {
        return move.piece !== 'p' && move.piece !== 'k';
    }
    // A stationary cannon must have acquired its line on this move.
    const before = new Chess(move.before);
    return before.get(from)?.type === 'c' && !before.moves({ square: from }).includes(from + to);
}

function protectedAfterCapture(attack: Chess, from: Square, to: Square): boolean {
    const capture = new Chess(attack.fen());
    capture.move({ from, to });
    return capture.moves().some((action) => action.endsWith(to));
}
