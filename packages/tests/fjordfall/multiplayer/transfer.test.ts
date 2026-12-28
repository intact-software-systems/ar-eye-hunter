import { expect, it } from 'vitest';
import { combineTransfer, ProposalInbox, splitTransfer } from '../../../../apps/fjordfall/src/multiplayer/publication/transfer.ts';
import { packetLimit } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
const data = 'a'.repeat(packetLimit) + 'b'.repeat(packetLimit) + 'c';
it('keeps the same lease on every chunk of a large creation edit', async () => {
    const inbox = new ProposalInbox();
    const { chunks, manifest } = await splitTransfer(data);
    const part = (index: number) => ({ base: 2, id: 'test', index, data: chunks[index], manifest, lease: 'original' });
    await inbox.add('a', part(0));
    await inbox.add('a', part(1));
    expect(await inbox.add('a', { ...part(2), lease: 'different' })).toBeUndefined();
    expect(await inbox.add('a', part(2))).toEqual({ base: 2, id: 'test', data, lease: 'original' });
});
it('rejects reordered, partial or corrupted revisions before replacement', async () => {
    const { manifest, chunks } = await splitTransfer(data);
    expect(chunks.length).toBe(3);
    expect(await combineTransfer(manifest, chunks)).toBe(data);
    expect(await combineTransfer(manifest, [chunks[1], chunks[0], chunks[2]])).toBeUndefined();
    expect(await combineTransfer(manifest, chunks.slice(1))).toBeUndefined();
    expect(await combineTransfer(manifest, [chunks[0], chunks[1], 'd'])).toBeUndefined();
});
it('does not mix senders, revisions or duplicate an already assembled proposal', async () => {
    const inbox = new ProposalInbox();
    const { chunks, manifest } = await splitTransfer(data);
    const part = (index: number) => ({ base: 2, id: 'test', index, data: chunks[index], manifest });
    expect(await inbox.add('a', part(0))).toBeUndefined();
    expect(await inbox.add('b', part(1))).toBeUndefined();
    expect(await inbox.add('a', part(2))).toBeUndefined();
    expect(await inbox.add('a', part(1))).toEqual({ base: 2, id: 'test', data });
    expect(await inbox.add('a', part(1))).toBeUndefined();
});
