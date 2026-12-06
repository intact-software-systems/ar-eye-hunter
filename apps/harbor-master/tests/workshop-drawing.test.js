import assert from 'node:assert/strict';
import { test } from 'vitest';

import { WorkshopDrawing } from '../src/multiplayer/workshop-drawing.js';

const room = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
const ref = { applicationId: room.applicationId, workspaceId: room.workspaceId, scope: 'room',
    roomRef: room, documentType: 'dropworks-drawing-v1', documentId: 'workshop.1' };
const seat = { sessionId: 'player-phone', principalId: 'player' };

function record(sequence, key, event) {
    return {
        document: ref,
        update: { document: ref, updateId: key, payload: { operations: [{ kind: 'map.set', path: ['events'], key, value: event }] } },
        append: { ...seat, appendSequence: sequence }
    };
}

function documentPort() {
    return { ref, subscribe: () => () => {}, close: async () => {}, failedPendingUpdates: () => [] };
}

test('joining reads every committed page and keeps an unfinished reservation out of the ink', async () => {
    const log = [
        record(1, 'start', { kind: 'activate', attempt: 1, seed: [] }),
        record(2, 'granted', { kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' }),
        record(3, 'finished', { kind: 'finish', attempt: 1, strokeId: 'ramp', style: 'chalk', packed: [100, 300] })
    ];
    const observed = [];
    const drawing = new WorkshopDrawing(documentPort(), async request => {
        const records = log.slice(request.afterSequence, request.afterSequence + 1);
        return { document: ref, page: { records, hasMore: request.afterSequence + records.length < log.length } };
    }, state => observed.push(state.strokes.length));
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
            record(1, 'start', { kind: 'activate', attempt: 1, seed: [] }),
            record(3, 'grant', { kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' })
        ], hasMore: false }
    }), () => {});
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
    }), () => {});
    try {
        await assert.rejects(drawing.edit({ kind: 'reserve', attempt: 1, ...seat, strokeId: 'ramp' }), /last slot/);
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
    }, () => {});
    try {
        const openRead = drawing.refresh();
        const acknowledged = drawing.refresh(2);
        beforeGrant.resolve({ document: ref, page: { hasMore: false,
            records: [record(1, 'start', { kind: 'activate', attempt: 1, seed: [] })] } });
        await openRead;
        assert.equal((await acknowledged).reservations[0].strokeId, 'ramp');
    } finally {
        await drawing.close();
    }
});
