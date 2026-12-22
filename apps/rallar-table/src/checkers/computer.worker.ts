import type { SearchRequest } from '../computer-match.tsx';
import type { Position } from './checkers.ts';
import { chooseTurn } from './choose-turn.ts';

self.onmessage = ({ data }: MessageEvent<SearchRequest<Position>>) => {
    const { id, revision, position, level } = data;
    self.postMessage({ id, revision, seat: position.side, action: chooseTurn(position, level, Math.random()) });
};
