import type { SearchRequest } from '../computer-match.tsx';
import type { Turn } from '../table-match.ts';
import { chooseTurn } from './choose-turn.ts';
import type { Action, Position } from './morris.ts';

self.onmessage = function replyToTurn ({ data }: MessageEvent<SearchRequest<Position>>) {
    const { id, revision, position, level } = data;
    const action = chooseTurn(position, level, Math.random());
    if (action) {
        self.postMessage({ id, revision, seat: position.side, action } satisfies Turn<Action>);
    }
};
