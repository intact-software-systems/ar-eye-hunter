import { drawInteger } from '../../random/draw-integer.ts';
import { requireExactKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';

/** What a move asks the server to roll: each of `dice` gives a number from one to `sides`. */
export interface RoomRoll {
    readonly dice: number;
    readonly sides: number;
}

export function computeRolledValues({ dice, sides }: RoomRoll, random: () => number): readonly number[] {
    return Array.from({ length: dice }, () => drawInteger(sides, random) + 1);
}

/** The shape of a roll; the change that asks for one also has its limits. */
export function decodeRoomRoll(value: unknown): RoomRoll {
    const roll = requireRecord(value, 'Room roll');
    requireExactKeys(roll, ['dice', 'sides'], 'Room roll');
    requirePositiveInteger(roll.dice, 'Number of dice of a room roll');
    requirePositiveInteger(roll.sides, 'Number of sides of a room roll');
    if (roll.sides < 2) {
        throw new TypeError('A room roll needs at least two sides');
    }
    return { dice: roll.dice, sides: roll.sides };
}

/** The values must be a possible answer to what was asked; without a roll there are none. */
export function decodeRolledValues(value: unknown, roll: RoomRoll | undefined): readonly number[] {
    if (roll === undefined || !Array.isArray(value) || value.length !== roll.dice) {
        throw new TypeError('Rolled values need the roll that was asked and one number for each of its dice');
    }
    return value.map((rolled): number => {
        requirePositiveInteger(rolled, 'Rolled value');
        if (rolled > roll.sides) {
            throw new TypeError('Rolled value is above the number of sides');
        }
        return rolled;
    });
}
