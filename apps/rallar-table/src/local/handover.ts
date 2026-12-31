import type { Outcome } from '../table-match.ts';

export const layouts = ['Tabletop', 'Pass and play', 'Couch'] as const;
export type Layout = typeof layouts[number];

interface Handover {
    readonly layout: Layout;
    readonly previous: number | undefined;
    readonly next: number;
    readonly privateTurn: boolean;
    readonly result: Outcome<number> | undefined;
}

export function resolveHandover({ layout, previous, next, privateTurn, result }: Handover) {
    if (result) {
        return 'finished';
    }
    if (previous === next) {
        return 'play';
    }
    return privateTurn || (layout === 'Pass and play' && previous !== undefined) ? 'ready' : 'play';
}
