import { chooseTurn, type SearchRequest } from './search.ts';

self.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
    const { id, revision, position, level } = data;
    self.postMessage({ id, revision, seat: position.side, action: chooseTurn(position, level, Math.random()) });
};
