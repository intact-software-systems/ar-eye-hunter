import type { FavouriteExchange } from '../../world/trick-preference.ts';

export interface ReactionFrame {
    readonly tick: number;
    readonly still?: boolean;
    readonly weight?: number;
}

interface TrickTiming {
    readonly elapsed: number;
    readonly duration: number;
}

export function performTrick(
    exchange: FavouriteExchange,
    { elapsed, duration }: TrickTiming,
    { still, weight = 1 }: ReactionFrame
) {
    if (elapsed < 0 || elapsed >= duration) {
        return;
    }
    const { moves } = exchange.trick;
    const index = still ? .5 : elapsed / duration * moves.length;
    const move = moves[Math.floor(index)];
    const t = still && move !== 'Hop' ? .125 : index % 1;
    const hop = move === 'Hop';
    const mass = Math.sqrt(Math.max(.6, Math.min(3, weight)));
    const dip = t < .17
        ? .16 * Math.sin(Math.PI * t / .17)
        : t > .81 && t < .96
        ? .14 * mass * Math.sin(Math.PI * (t - .81) / .15)
        : 0;
    return {
        lift: hop && t > .17 && t < .81 ? .38 * Math.sin(Math.PI * (t - .17) / .64) ** 2 / mass : 0,
        turn: move === 'Spin' ? 2 * Math.PI * t : 0,
        tilt: move === 'Wiggle' ? .32 * Math.sin(4 * Math.PI * t) : 0,
        nod: hop ? dip : 0
    };
}
