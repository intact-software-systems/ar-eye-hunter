import { expect, it, vi } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { absentSender } from '../../../../apps/fjordfall/src/multiplayer/channels/room-protocol.ts';
import { RoomEdits, type RoomChange } from '../../../../apps/fjordfall/src/multiplayer/publication/room-edits.ts';
import { unpackWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import type { Proposal, Revision } from '../../../../apps/fjordfall/src/multiplayer/room-document.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import {
    openStudioView,
    updateStudioView,
    type StudioView
} from '../../../../apps/fjordfall/src/world/studio-view.ts';
import { receiveRoomView } from '../../../../apps/fjordfall/src/world/studio/receive-room-view.ts';

const world = createWorld('shared');
const nothingNew = () => ({ updates: 1, parts: 1 });
function editor(arrived = nothingNew) {
    const messages: RoomChange[] = [];
    const proposals: Proposal[] = [];
    let head: Revision = { world, revision: 1, author: 'seed' };
    const edits = new RoomEdits(
        () => head,
        async (proposal) => {
            proposals.push(proposal);
        },
        (change) => messages.push(change),
        arrived
    );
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
    expect(messages[0].resetHistory).toBe(false);
});
it('sends an edit again that could not reach the host, or came before the host saw its sender return', async () => {
    const messages: RoomChange[] = [];
    const sent: string[] = [];
    const head: Revision = { world, revision: 1, author: 'seed' };
    const edits = new RoomEdits(
        () => head,
        async (proposal) => {
            sent.push(proposal.id);
            if (sent.length === 1) {
                throw new Error('Edit not delivered.');
            }
        },
        (change) => messages.push(change),
        nothingNew
    );
    edits.edit({ ...world, name: 'Mine' });
    await expect.poll(() => sent.length).toBe(1);
    await Promise.resolve();
    edits.expire(performance.now());
    expect(sent.length).toBe(2);
    await Promise.resolve();
    edits.expire(performance.now());
    expect(sent.length).toBe(2);
    edits.verdict({ id: sent[0], error: absentSender, revision: 1 });
    edits.expire(performance.now());
    expect(sent).toEqual([sent[0], sent[0], sent[0]]);
    expect(messages).toEqual([]);
    expect(edits.saving).toBe(true);
    await Promise.resolve();
    edits.expire(Infinity);
    expect(messages.at(-1)?.notice).toContain('Edit unconfirmed');
});
it('waits until a large edit has gone out before it sends the edit again', async () => {
    const sends: PromiseWithResolvers<void>[] = [];
    let id = '';
    const edits = new RoomEdits(
        () => ({ world, revision: 1, author: 'seed' }),
        (proposal) => {
            id = proposal.id;
            sends.push(Promise.withResolvers<void>());
            return sends.at(-1)!.promise;
        },
        () => {},
        nothingNew
    );
    edits.edit({ ...world, name: 'Mine' });
    await expect.poll(() => sends.length).toBe(1);
    edits.verdict({ id, error: absentSender, revision: 1 });
    edits.expire(performance.now());
    expect(sends.length).toBe(1);
    sends[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    edits.expire(performance.now());
    expect(sends.length).toBe(2);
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
    expect(messages.filter((change) => change.world || change.resetHistory || change.notice)).toEqual([
        { world: other, notice: 'Conflict', resetHistory: true }
    ]);
    edits.expire(Infinity);
    expect(edits.saving).toBe(false);
    expect(messages.at(-1)?.world).toBe(other);
});

it('displays the accepted order while retaining a queued rename and an unplaced move', async () => {
    const { edits, messages, proposals, receive } = editor();
    const drawing = { ...world, sketch: createTrout() };
    const a = createObject(drawing, 'A', { x: -7, z: 3 });
    const b = createObject(drawing, 'B', { x: 7, z: 3 });
    const sent = { ...world, objects: [a, b] };
    const latest = { ...sent, name: 'Workshop' };
    edits.edit(sent);
    edits.edit(latest);
    const pending = { ...a, turns: 1, z: 5 };
    const view: StudioView = { ...openStudioView(latest), selected: a.id, tool: 'Move', placement: 'move', pending };
    await expect.poll(() => proposals.length).toBe(1);
    receive({ world: { ...sent, objects: [b, a] }, revision: 2, author: proposals[0].id });
    const shown = updateStudioView(view, receiveRoomView(view, messages[0]));
    expect(shown.world.objects.map((item) => item.id)).toEqual(['B', 'A']);
    expect(shown.world.name).toBe('Workshop');
    expect(shown.pending).toEqual(pending);
    await expect.poll(() => proposals.length).toBe(2);
    expect((await unpackWorld(proposals[1].data)).right).toEqual(shown.world);
});

it('keeps personal history on an independently accepted edit', () => {
    const { receive, messages } = editor();
    receive({ world: { ...world, name: 'A friend' }, revision: 2, author: 'guest' });
    expect(messages[0].resetHistory).toBe(false);
});

it('allows time for owner review only for the pending workshop submission', async () => {
    const { edits, proposals } = editor();
    const start = performance.now();
    edits.edit({ ...world, name: 'Guest draft' }, 'lease');
    await expect.poll(() => proposals.length).toBe(1);
    edits.reviewing([proposals[0].id]);
    edits.expire(start + 10000);
    expect(edits.saving).toBe(true);
    expect(edits.waitingForOwner).toBe(true);
    edits.reviewing([proposals[0].id]);
    edits.expire(start + 75000);
    expect(edits.saving).toBe(false);
    expect(edits.waitingForOwner).toBe(false);
});

it.each([
    { room: 'nothing of a small drawing arrives', parts: 1, arriving: false, afterS: 9 },
    { room: 'nothing of a large drawing arrives', parts: 100, arriving: false, afterS: 38 },
    { room: 'a large drawing keeps arriving', parts: 100, arriving: true, afterS: 120 }
])('tells a guest after $afterS s that an edit is unconfirmed while $room', async ({ parts, arriving, afterS }) => {
    let updates = 1;
    const { edits, messages, proposals } = editor(() => ({ updates: arriving ? updates++ : updates, parts }));
    edits.edit({ ...world, name: 'Mine' });
    await expect.poll(() => proposals.length).toBe(1);
    const start = performance.now();
    for (let second = 1; second < afterS; second++) {
        edits.expire(start + second * 1000 - 500);
    }
    expect(messages).toEqual([]);
    edits.expire(start + afterS * 1000 + 500);
    expect(messages.at(-1)?.notice).toContain('Edit unconfirmed');
});

it('gives a guest whose large edit went out slowly the whole time for its confirmation', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const sent = Promise.withResolvers<void>();
    const messages: RoomChange[] = [];
    let sending = false;
    const edits = new RoomEdits(
        () => ({ world, revision: 1, author: 'seed' }),
        () => {
            sending = true;
            return sent.promise;
        },
        (change) => messages.push(change),
        nothingNew
    );
    try {
        edits.edit({ ...world, name: 'Mine' });
        await vi.waitUntil(() => sending);
        vi.advanceTimersByTime(60_000);
        edits.expire(performance.now());
        sent.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        vi.advanceTimersByTime(8000);
        edits.expire(performance.now());
        expect(messages).toEqual([]);
        vi.advanceTimersByTime(1500);
        edits.expire(performance.now());
        expect(messages.at(-1)?.notice).toContain('Edit unconfirmed');
    }
    finally {
        vi.useRealTimers();
    }
});

it('confirms a workshop edit only when publication reaches its accepted version', async () => {
    const { edits, messages, proposals, receive } = editor();
    const submitted = { ...world, name: 'Updated' };
    edits.edit(submitted, 'lease');
    await expect.poll(() => proposals.length).toBe(1);
    const id = proposals[0].id;
    edits.reviewing([id]);
    edits.verdict({ id, revision: 3, error: '' });
    receive({ world, revision: 2, author: 'peer' });
    expect(messages.some((change) => change.notice)).toBe(false);
    receive({ world: submitted, revision: 3, author: id });
    expect(messages.at(-1)?.notice).toContain('accepted in shared version 3');
});
