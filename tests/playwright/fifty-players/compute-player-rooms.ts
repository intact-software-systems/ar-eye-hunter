export type PlayedGame = 'grumpy-town' | 'dropworks' | 'rallar-table' | 'fjordfall';

/** One room of one game, and how many players sit in it. */
export interface PlayerRoom {
    readonly roomId: string;
    readonly game: PlayedGame;
    readonly players: number;
}

/** This machine's place among the machines that play together, counted from 1. */
export interface MachinePlace {
    readonly machine: number;
    readonly machineCount: number;
}

const SMALLEST_ROOM = 2;
const LARGEST_ROOMS: Readonly<Record<PlayedGame, number>> = {
    'grumpy-town': 4,
    dropworks: 4,
    'rallar-table': 2,
    fjordfall: 4
};
const GAMES: readonly PlayedGame[] = ['rallar-table', 'grumpy-town', 'dropworks', 'fjordfall'];

/**
 * Whole rooms for exactly this many players. Each game gets one pair first, so a small run still plays them all; after
 * that every full round of the four games adds to their largest rooms. 50 players are 3 rooms of 4 in Grumpy Town,
 * Dropworks and Fjordfall, and 7 tables of 2.
 */
export function computePlayerRooms(playerCount: number): readonly PlayerRoom[] {
    if (!Number.isInteger(playerCount) || playerCount < SMALLEST_ROOM || playerCount % 2 !== 0) {
        throw new Error(`The players sit in pairs, so their number must be even and at least 2: ${playerCount}.`);
    }
    const pairsByGame = computePairsByGame(playerCount / 2);
    return GAMES.flatMap((game) => {
        const pairsPerRoom = LARGEST_ROOMS[game] / 2;
        const pairs = pairsByGame[game];
        return Array.from({ length: Math.ceil(pairs / pairsPerRoom) }, (_, index) => ({
            roomId: `${game}-${index + 1}`,
            game,
            players: 2 * Math.min(pairsPerRoom, pairs - index * pairsPerRoom)
        }));
    });
}

function computePairsByGame(pairCount: number): Readonly<Record<PlayedGame, number>> {
    const pairsByGame = { 'rallar-table': 0, 'grumpy-town': 0, dropworks: 0, fjordfall: 0 };
    for (let pair = 0; pair < pairCount; pair++) {
        pairsByGame[GAMES[pair % GAMES.length]]++;
    }
    return pairsByGame;
}

/** The rooms this machine plays: whole rooms, the fullest dealt first, always to the machine with fewest players. */
export function computeMachineRooms(
    rooms: readonly PlayerRoom[],
    { machine, machineCount }: MachinePlace
): readonly PlayerRoom[] {
    if (!Number.isInteger(machine) || !Number.isInteger(machineCount) || machine < 1 || machine > machineCount) {
        throw new Error(`There is no machine ${machine} of ${machineCount}.`);
    }
    if (machineCount > rooms.length) {
        throw new Error(`${rooms.length} rooms do not fill ${machineCount} machines.`);
    }
    const machines = Array.from({ length: machineCount }, () => ({ players: 0, rooms: [] as PlayerRoom[] }));
    for (const room of rooms.toSorted((left, right) => right.players - left.players)) {
        const emptiest = machines.reduce((least, candidate) => candidate.players < least.players ? candidate : least);
        emptiest.rooms.push(room);
        emptiest.players += room.players;
    }
    return machines[machine - 1].rooms;
}
