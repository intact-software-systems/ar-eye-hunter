import { expect, it } from 'vitest';
import type { Proposal, Revision } from '../../../../apps/fjordfall/src/multiplayer/room-document.ts';
import { RoomEdits, type RoomChange } from '../../../../apps/fjordfall/src/multiplayer/room-edits.ts';
import { unpackWorld } from '../../../../apps/fjordfall/src/multiplayer/world-packet.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('shared');
function editor() {
    const messages: RoomChange[] = [];
    const proposals: Proposal[] = [];
    let head: Revision = { world, revision: 1, author: 'seed' };
    const edits = new RoomEdits(() => head, async (proposal) => {
        proposals.push(proposal);
    }, (change) => messages.push(change));
    return {
        edits,
        messages,
        proposals,
        receive(entry: Revision) {
            head = entry;
            edits.receive(entry);
        }
    };
}
it('rebases rapid local changes even when the server skips a visible revision', async () => {
    const { edits, messages, proposals, receive } = editor();
    const first = { ...world, name: 'Workshop' };
    edits.edit(first);
    edits.edit({ ...first, name: 'Workshop 2' });
    await expect.poll(() => proposals.length).toBe(1);
    const other = { ...first, sketch: { ...first.sketch, depth: 3 } };
    receive({ world: other, revision: 3, author: 'other' });
    expect(messages).toHaveLength(0);
    edits.verdict({ id: proposals[0].id, error: '', revision: 2 });
    await expect.poll(() => proposals.length).toBe(2);
    expect(proposals[1].base).toBe(3);
    expect((await unpackWorld(proposals[1].data)).right).toEqual({ ...other, name: 'Workshop 2' });
    expect(messages[0].resetHistory).toBe(true);
});
it('rolls back refused edits to the latest accepted revision and ignores a stale response', async () => {
    const { edits, messages, proposals, receive } = editor();
    edits.edit({ ...world, name: 'Mine' });
    await expect.poll(() => proposals.length).toBe(1);
    const other = { ...world, name: 'Theirs' };
    receive({ world: other, revision: 2, author: 'other' });
    const result = { id: proposals[0].id, error: 'Conflict', revision: 2 };
    edits.verdict(result);
    edits.edit({ ...other, name: 'Again' });
    edits.verdict(result);
    expect(messages).toEqual([{ world: other, notice: 'Conflict', resetHistory: true }]);
    edits.expire(Infinity);
    expect(edits.saving).toBe(false);
    expect(messages.at(-1)?.world).toBe(other);
});
