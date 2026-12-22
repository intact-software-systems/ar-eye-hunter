import type { Position } from './checkers.ts';
import { chooseTurn, type Difficulty } from './search.ts';

export interface SearchRequest {
    readonly id: string;
    readonly revision: number;
    readonly position: Position;
    readonly level: Difficulty;
}
self.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
    const { id, revision, position, level } = data;
    self.postMessage({ id, revision, seat: position.side, action: chooseTurn(position, level, Math.random()) });
};
