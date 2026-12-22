import {
    expect,
    it,
    vi
} from 'vitest';

import { morris, type Action } from '../../src/morris/morris.ts';
import type { Turn } from '../../src/table-match.ts';

it('returns a complete turn for the same match, revision and seat', async () => {
    const replies: Turn<Action>[] = [];
    const worker = {
        onmessage: (_event: MessageEvent) => {},
        postMessage(turn: Turn<Action>) {
            replies.push(turn);
        }
    };
    vi.stubGlobal('self', worker);
    try {
        await import('../../src/morris/computer.worker.ts');
        const position = morris.apply(morris.initial(), { from: null, to: 0, remove: null }).right!;
        worker.onmessage(new MessageEvent('message', { data: { position, level: 'Medium', id: 'first', revision: 1 } }));
        expect(replies).toEqual([{ id: 'first', revision: 1, seat: 1, action: { from: null, to: expect.any(Number), remove: null } }]);
    }
    finally {
        vi.unstubAllGlobals();
    }
});
