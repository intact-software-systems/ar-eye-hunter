import assert from 'node:assert/strict';
import { test } from 'vitest';

import { applyBoardEvent } from '../src/multiplayer/workshop-record.ts';
import { WorkshopDrawing } from '../src/multiplayer/workshop-drawing.js';

const room = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
const ref = { applicationId: room.applicationId, workspaceId: room.workspaceId, scope: 'room',
    roomRef: room, documentType: 'dropworks-board-v1', documentId: '1' };
const seat = { sessionId: 'player-phone', principalId: 'player' };

function record(sequence, key, event) {
    return {
        document: ref,
        update: { expectedDirectorEpoch: 1, document: ref, updateId: key, payload: { operations: [{ kind: 'map.set', path: ['events'], key, value: event }] } },
        append: { ...seat, appendSequence: sequence }
    };
}

function documentPort() {
    return { ref, subscribe: () => () => {}, close: async () => {}, failedPendingUpdates: () => [] };
}

test('joining reads every committed page and keeps an unfinished reservation out of the ink', async () => {
    const log = [
        record(1, 'start', { kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] }),
        record(2, 'granted', { kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' }),
        record(3, 'finished', { kind: 'accepted', source: { ...seat, sequence: 1, updateId: 'evidence' },
            event: { kind: 'finish', attempt: 1, strokeId: 'ramp', style: 'chalk', packed: [100, 300] } })
    ];
    const observed = [];
    const drawing = new WorkshopDrawing(documentPort(), async request => {
        const records = log.slice(request.afterSequence, request.afterSequence + 1);
        return { document: ref, page: { records, hasMore: request.afterSequence + records.length < log.length } };
    }, state => observed.push(state.strokes.length), seat, { ...seat, epoch: 1 });
    try {
        await drawing.refresh();
        assert.deepEqual(drawing.state.strokes, [{ strokeId: 'ramp', owner: 'player', style: 'chalk', packed: [100, 300] }]);
        assert.equal(drawing.state.sequence, 3);
        assert.equal(observed.at(-1), 1);
    } finally {
        await drawing.close();
    }
});

test('a gap in durable history cannot advance the drawing or enable a drop', async () => {
    const drawing = new WorkshopDrawing(documentPort(), async () => ({
        document: ref,
        page: { records: [
            record(1, 'start', { kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] }),
            record(3, 'grant', { kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' })
        ], hasMore: false }
    }), () => {}, seat, { ...seat, epoch: 1 });
    try {
        await assert.rejects(drawing.refresh(), /history/i);
        assert.equal(drawing.state.sequence, 0);
    } finally {
        await drawing.close();
    }
});

test('local admission alone cannot confirm an edit that the server rejects', async () => {
    const document = documentPort();
    document.applyLocal = async () => ({ right: { updateId: 'not-committed' } });
    document.failedPendingUpdates = () => [{
        update: { updateId: 'not-committed' }, reason: 'The last slot is reserved', retryable: false
    }];
    const drawing = new WorkshopDrawing(document, async () => ({
        document: ref, page: { records: [], hasMore: false }
    }), () => {}, seat, { ...seat, epoch: 1 });
    try {
        await assert.rejects(drawing.edit({ kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] }), /last slot/);
        assert.equal(drawing.state.sequence, 0);
    } finally {
        await drawing.close();
    }
});

test('an append hint arriving during a read catches up past the older response', async () => {
    const beforeGrant = Promise.withResolvers();
    const drawing = new WorkshopDrawing(documentPort(), async () => {
        if (!drawing.state.sequence) return beforeGrant.promise;
        const records = [record(2, 'grant', { kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' })];
        return { document: ref, page: { records, hasMore: false } };
    }, () => {}, seat, { ...seat, epoch: 1 });
    try {
        const openRead = drawing.refresh();
        const acknowledged = drawing.refresh(2);
        beforeGrant.resolve({ document: ref, page: { hasMore: false,
            records: [record(1, 'start', { kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] })] } });
        await openRead;
        assert.equal((await acknowledged).reservations[0].strokeId, 'ramp');
    } finally {
        await drawing.close();
    }
});

test('only the named contributor’s committed finish can enter the owner board, once', async () => {
    const { acceptedContribution } = await import('../src/multiplayer/workshop-contributions.js');
    const { applyDrawingEvent, emptyDrawing } = await import('../src/drawing/drawing-model.ts');
    const owner = { principalId: 'owner', sessionId: 'host' };
    const state = applyDrawingEvent(applyDrawingEvent(emptyDrawing(), { kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] }, owner),
        { kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' }, owner);
    const event = { kind: 'finish', attempt: 1, strokeId: 'ramp', style: 'paint', packed: [40, 60] };
    const evidence = record(1, 'guest-write', { ...event, directorEpoch: 1 });
    const reference = { ...ref, documentType: 'dropworks-contribution-v1', documentId: JSON.stringify([1, seat.principalId]) };
    evidence.document = evidence.update.document = reference;
    const accepted = acceptedContribution(state, evidence, reference, seat, 1);
    assert.ok(accepted);
    const finished = applyBoardEvent(state, accepted, owner);
    assert.equal(finished.strokes[0].owner, seat.principalId);
    assert.equal(acceptedContribution(finished, evidence, reference, seat, 1), null);
    assert.equal(acceptedContribution(state, { ...evidence, append: { ...evidence.append, principalId: 'impostor' } }, reference, seat, 1), null);
    assert.equal(acceptedContribution(state, evidence, { ...reference, documentId: 'stale' }, seat, 1), null);
    assert.equal(acceptedContribution(state, evidence, reference, { ...seat, sessionId: 'new' }, 1), null);
    assert.equal(acceptedContribution(state, evidence, reference, seat, 2), null);
});

test('host recovery replays committed contributions after a lost notification and ignores repeated or forged receipts', async () => {
    const { WorkshopContributions } = await import('../src/multiplayer/workshop-contributions.js');
    const { emptyDrawing } = await import('../src/drawing/drawing-model.ts');
    const owner = { principalId: 'owner', sessionId: 'host' };
    const reference = { ...ref, documentType: 'dropworks-contribution-v1', documentId: JSON.stringify([1, seat.principalId]) };
    const finish = { kind: 'finish', attempt: 1, strokeId: 'ramp', style: 'chalk', packed: [30, 40] };
    const history = [record(1, 'forgery', { ...finish, owner: 'impostor' }), record(2, 'finish-ink', finish),
        record(3, 'undo-ink', { kind: 'undo', attempt: 1, strokeId: 'ramp' })];
    for (const item of history) {
        item.document = item.update.document = reference;
        item.update.payload.operations[0].value.directorEpoch = 1;
    }
    const writes = [];
    const board = { director: { epoch: 1 }, state: emptyDrawing(), async edit(entry) {
        this.state = applyBoardEvent(this.state, entry, owner);
        assert.ok(this.state);
        writes.push(entry);
    } };
    await board.edit({ kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] });
    await board.edit({ kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' });
    const contributions = new WorkshopContributions({ ref: reference }, 1, new AbortController().signal,
        async (document, after) => {
            assert.deepEqual(document, reference);
            return { records: history.slice(after, after + 1), hasMore: after + 1 < history.length };
        });
    await contributions.accept(board, seat, { sequence: 2, updateId: 'not-that-append' });
    assert.equal(writes.length, 2);
    await contributions.accept(board, seat);
    assert.deepEqual(writes.slice(2).map(entry => entry.source.updateId), ['finish-ink', 'undo-ink']);
    assert.deepEqual(board.state.strokes, []);
    await contributions.accept(board, seat);
    await contributions.accept(board, seat, { sequence: 3, updateId: 'undo-ink' });
    assert.equal(writes.length, 4);
});

test('board replay rejects an owner activation for a different generation and a record outside its room', async () => {
    const port = documentPort();
    const start = record(1, 'activate', { kind: 'activate', board: 'drawbridge', attempt: 9, seed: [] });
    const drawing = new WorkshopDrawing(port, async () => ({
        document: ref, page: { records: [start], hasMore: false }
    }), () => {}, seat, { ...seat, epoch: 1 });
    try {
        await assert.rejects(drawing.refresh(), /history/);
        assert.equal(drawing.state.sequence, 0);
        start.update.payload.operations[0].value.attempt = 1;
        start.document = { ...ref, roomRef: { ...room, groupId: 'neighbour' } };
        await assert.rejects(drawing.refresh(), /history/);
        assert.equal(drawing.state.sequence, 0);
    } finally {
        await drawing.close();
    }
});

test('a repeated owner append of accepted evidence cannot block board catch-up or move its frozen revision', async () => {
    const entry = { kind: 'accepted', source: { ...seat, sequence: 1, updateId: 'original' },
        event: { kind: 'finish', attempt: 1, strokeId: 'ramp', style: 'paint', packed: [40, 60] } };
    const log = [record(1, 'open', { kind: 'activate', board: 'drawbridge', attempt: 1, seed: [] }),
        record(2, 'grant', { kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' }),
        record(3, 'confirm', entry), record(4, 'freeze', { kind: 'freeze', attempt: 1, expectedSequence: 3 }),
        record(5, 'late-replay', entry)];
    const drawing = new WorkshopDrawing(documentPort(), async () => ({
        document: ref, page: { records: log, hasMore: false }
    }), () => {}, seat, { ...seat, epoch: 1 });
    try {
        await drawing.refresh();
        assert.equal(drawing.state.sequence, 5);
        assert.equal(drawing.state.frozenSequence, 4);
        assert.equal(drawing.state.strokes.length, 1);
    } finally {
        await drawing.close();
    }
});

test('a successor replays historical director strokes and rejects a record signed by another writer in its own epoch', async () => {
    const successor = { principalId: 'successor', sessionId: 'replacement', epoch: 2 };
    const seed = [{ strokeId: 'old', owner: 'artist', style: 'pencil', packed: [10, 30] }];
    const log = [record(1, 'start', { kind: 'activate', board: 'pottery', attempt: 1, seed }),
        record(2, 'reserved', { kind: 'reserve', attempt: 1, ...seat, strokeId: 'new' })];
    log[1].update.expectedDirectorEpoch = 2;
    const drawing = new WorkshopDrawing(documentPort(), async request => ({
        document: ref, page: { records: log.slice(request.afterSequence), hasMore: false }
    }), () => {}, successor, successor);
    try {
        await assert.rejects(drawing.refresh(), /invalid drawing history/);
        Object.assign(log[1].append, { principalId: successor.principalId, sessionId: successor.sessionId });
        await drawing.refresh();
        assert.equal(drawing.lastDirectorEpoch, 2);
        assert.deepEqual(drawing.state.strokes, seed);
        assert.equal(drawing.state.board, 'pottery');
    } finally { await drawing.close(); }
});
