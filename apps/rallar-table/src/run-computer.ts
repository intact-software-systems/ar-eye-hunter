import type { Difficulty, SearchRequest } from './computer-match.tsx';
import type { Turn, TurnState } from './table-match.ts';

export function runComputer<P extends TurnState<number>, A>(
    chooseTurn: (position: P, level: Difficulty, random: number) => A | undefined
) {
    self.onmessage = ({ data }: MessageEvent<SearchRequest<P>>) => {
        const { id, revision, position, level } = data;
        const action = chooseTurn(position, level, Math.random());
        if (action === undefined) {
            throw new Error('No legal computer turn');
        }
        self.postMessage({ id, revision, seat: position.side, action } satisfies Turn<A, number>);
    };
}
