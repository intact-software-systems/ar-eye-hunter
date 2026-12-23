import { BELL_RELAY_LAYOUTS } from './bell-relay.ts';

const HARD_PREFIX = 'one-line:';
const VERIFIED = new Set(['pancake', 'department', 'observatory', ...BELL_RELAY_LAYOUTS.map((layout) => layout.key)]);

export function hasOneLineChallenge(board: string): boolean {
    return VERIFIED.has(board);
}

export function isOneLine(board: string): boolean {
    return board.startsWith(HARD_PREFIX);
}

export function standardBoard(board: string): string {
    return isOneLine(board) ? board.slice(HARD_PREFIX.length) : board;
}

export function withDifficulty(board: string, hard: boolean): string {
    return hard && hasOneLineChallenge(board) ? HARD_PREFIX + board : board;
}

/** On a one-line board only the pen's holder may draw; every seat may on another board. */
export function mayDraw(
    round: { readonly board: string; readonly players: readonly string[]; readonly epoch: number; },
    seat: string
): boolean {
    return !isOneLine(round.board) || penHolder(round.players, round.epoch) === seat;
}

/** All seats use the host's published roster and attempt number. */
export function penHolder(players: readonly string[], attempt: number): string | undefined {
    return players[(attempt - 1) % players.length];
}
