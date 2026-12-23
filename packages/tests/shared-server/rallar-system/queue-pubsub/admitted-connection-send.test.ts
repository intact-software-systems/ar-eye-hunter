import { describe, expect, it } from 'vitest';

import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALOutboundAdmittedConnection } from '@shared/alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts';

import { createFrozenProcessCluster, createUnpublishedProcess, toNamedGenerations, type TestConnection } from './frozen-process-cluster-fixture.ts';

const OLD: TestConnection = { sessionId: 'session-1', generationId: 'generation-old', generationVersion: 11 };
const NEW: TestConnection = { sessionId: 'session-1', generationId: 'generation-new', generationVersion: 25 };
const toMessageId = (frame: string): string => decodePersistedALMessage(frame).id.msgId;
const OLD_FRAME = [['session-1:generation-old']];
const NEW_FRAME = [['session-1:generation-new']];

function naming(connection: TestConnection, generationVersion = connection.generationVersion!): Readonly<Record<string, ALOutboundAdmittedConnection>> {
    return { [connection.sessionId]: { generationId: connection.generationId, generationVersion } };
}

describe('a row that names the connection its producer admitted (D1136 part a, D1154)', () => {
    it('reaches the named connection and not the session\'s older socket on another process', async () => {
        const cluster = await createFrozenProcessCluster();
        const oldSocket = cluster.frozen.connect(OLD);
        const newSocket = cluster.surviving.connect(NEW);
        const row = cluster.createSnapshotRow(NEW, 'names-new');
        cluster.setAdmittedConnections(row, naming(NEW));

        await cluster.deliverFromSurvivingProcess(row);

        expect({ old: oldSocket.sent.length, new: newSocket.sent.map(toNamedGenerations) }).toEqual({ old: 0, new: NEW_FRAME });
    });

    it('reaches both sockets of the session when it names none, as a row of an older release', async () => {
        const cluster = await createFrozenProcessCluster();
        const oldSocket = cluster.frozen.connect(OLD);
        const newSocket = cluster.surviving.connect(NEW);

        await cluster.deliverFromSurvivingProcess(cluster.createSnapshotRow(NEW, 'names-none'));

        expect({ old: oldSocket.sent.length, new: newSocket.sent.length }).toEqual({ old: 1, new: 1 });
    });

    it.each([
        ['a newer socket than the row names', NEW, naming(OLD)],
        ['the named socket under a larger number, as an HTTP repair of its row leaves it', OLD, naming(OLD, 40)],
        ['a socket its server gave no number', { ...OLD, generationVersion: undefined }, naming(NEW)],
        ['a socket whose session the row does not name', OLD, { 'session-2': { generationId: 'other', generationVersion: 99 } }]
    ])('reaches %s', async (_case, connection, connections) => {
        const cluster = await createFrozenProcessCluster();
        const socket = cluster.surviving.connect(connection);
        const row = cluster.createSnapshotRow(connection, 'still-delivered');
        cluster.setAdmittedConnections(row, connections);

        await cluster.deliverFromSurvivingProcess(row);

        expect(socket.sent.map(toNamedGenerations)).toEqual(connection === NEW ? NEW_FRAME : OLD_FRAME);
    });

    it('waits for a named connection admitted here but not open, past the older socket still open', async () => {
        const cluster = await createFrozenProcessCluster();
        const oldSocket = cluster.surviving.connect(OLD);
        cluster.surviving.socketServer.expectedConnections.expect({ ...NEW, id: NEW.sessionId, expiresAtEpochMs: Date.now() + 60_000 });
        const row = cluster.createSnapshotRow(NEW, 'names-unopened');
        cluster.setAdmittedConnections(row, naming(NEW));

        await cluster.deliverFromSurvivingProcess(row);
        const newSocket = cluster.surviving.connect(NEW, { opens: false });
        newSocket.open();

        await expect.poll(() => newSocket.sent.map(toNamedGenerations)).toEqual(NEW_FRAME);
        expect(oldSocket.sent).toEqual([]);
    });

    it('keeps waiting for the named connection when an older awaited one opens first', async () => {
        const cluster = await createFrozenProcessCluster();
        const between: TestConnection = { ...OLD, generationId: 'generation-between', generationVersion: 18 };
        const expiresAtEpochMs = Date.now() + 60_000;
        cluster.surviving.connect(OLD);
        for (const { sessionId, generationId } of [between, NEW]) {
            cluster.surviving.socketServer.expectedConnections.expect({ id: sessionId, generationId, expiresAtEpochMs });
        }
        const row = cluster.createSnapshotRow(NEW, 'names-second-awaited');
        cluster.setAdmittedConnections(row, naming(NEW));

        await cluster.deliverFromSurvivingProcess(row);
        const betweenSocket = cluster.surviving.connect(between, { opens: false });
        betweenSocket.open();
        await new Promise((resolve) => setTimeout(resolve, 20));
        const newSocket = cluster.surviving.connect(NEW, { opens: false });
        newSocket.open();

        await expect.poll(() => newSocket.sent.map(toNamedGenerations)).toEqual(NEW_FRAME);
        expect(betweenSocket.sent).toEqual([]);
    });

    it('sends held rows in their order when an older awaited connection opens while they wait', async () => {
        const cluster = await createFrozenProcessCluster(() => new Promise((resolve) => setTimeout(resolve, 50)));
        const between: TestConnection = { ...OLD, generationId: 'generation-between', generationVersion: 18 };
        const expiresAtEpochMs = Date.now() + 60_000;
        cluster.surviving.connect(OLD);
        for (const { sessionId, generationId } of [between, NEW]) {
            cluster.surviving.socketServer.expectedConnections.expect({ id: sessionId, generationId, expiresAtEpochMs });
        }
        const rows = ['held-1', 'held-2', 'held-3'].map((commandId) => {
            const row = cluster.createSnapshotRow(NEW, commandId);
            cluster.setAdmittedConnections(row, naming(NEW));
            return row;
        });

        await cluster.deliverFromSurvivingProcess(rows[0]);
        await cluster.deliverFromSurvivingProcess(rows[1]);
        cluster.surviving.connect(between, { opens: false }).open();
        await cluster.deliverFromSurvivingProcess(rows[2]);
        await new Promise((resolve) => setTimeout(resolve, 200));
        const newSocket = cluster.surviving.connect(NEW, { opens: false });
        newSocket.open();

        await expect.poll(() => newSocket.sent.length).toBe(3);
        expect(newSocket.sent.map(toMessageId)).toEqual(rows.map((row) => toMessageId(row.resource)));
    });

    it('reaches nobody when the named connection never opens', async () => {
        const cluster = await createFrozenProcessCluster();
        const oldSocket = cluster.surviving.connect(OLD);
        const { expectedConnections } = cluster.surviving.socketServer;
        expectedConnections.expect({ id: NEW.sessionId, generationId: NEW.generationId, expiresAtEpochMs: Date.now() + 60_000 });
        const row = cluster.createSnapshotRow(NEW, 'never-opens');
        cluster.setAdmittedConnections(row, naming(NEW));

        await cluster.deliverFromSurvivingProcess(row);
        expectedConnections.release({ id: NEW.sessionId, generationId: NEW.generationId });
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(oldSocket.sent).toEqual([]);
        expect(expectedConnections.hasExpectations()).toBe(false);
    });

    it('sends once to a socket newer than the named connection that is still awaited', async () => {
        const cluster = await createFrozenProcessCluster();
        const newest = { ...NEW, generationId: 'generation-new', generationVersion: 30 };
        const socket = cluster.surviving.connect(newest);
        cluster.surviving.socketServer.expectedConnections.expect({ id: OLD.sessionId, generationId: OLD.generationId, expiresAtEpochMs: Date.now() + 60_000 });
        const row = cluster.createSnapshotRow(newest, 'names-older-awaited');
        cluster.setAdmittedConnections(row, naming(OLD));

        await cluster.deliverFromSurvivingProcess(row);
        cluster.surviving.socketServer.expectedConnections.release({ id: OLD.sessionId, generationId: OLD.generationId });
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(socket.sent.map(toNamedGenerations)).toEqual(NEW_FRAME);
    });
});

describe('the same rule on a process with no cluster publisher', () => {
    it('holds a named row past the older socket, and past an older awaited one that opens first', async () => {
        const lone = await createUnpublishedProcess();
        const between: TestConnection = { ...OLD, generationId: 'generation-between', generationVersion: 18 };
        const expiresAtEpochMs = Date.now() + 60_000;
        const oldSocket = lone.process.connect(OLD);
        for (const { sessionId, generationId } of [between, NEW]) {
            lone.process.socketServer.expectedConnections.expect({ id: sessionId, generationId, expiresAtEpochMs });
        }
        const row = lone.createSnapshotRow(NEW, 'lone-names-new');
        lone.setAdmittedConnections(row, naming(NEW));

        await lone.deliver(row);
        const betweenSocket = lone.process.connect(between, { opens: false });
        betweenSocket.open();
        await new Promise((resolve) => setTimeout(resolve, 20));
        const newSocket = lone.process.connect(NEW, { opens: false });
        newSocket.open();

        await expect.poll(() => newSocket.sent.map(toNamedGenerations)).toEqual(NEW_FRAME);
        expect({ old: oldSocket.sent, between: betweenSocket.sent }).toEqual({ old: [], between: [] });
    });

    it('still reaches the open socket the row names', async () => {
        const lone = await createUnpublishedProcess();
        const socket = lone.process.connect(OLD);
        const row = lone.createSnapshotRow(OLD, 'lone-names-open');
        lone.setAdmittedConnections(row, naming(OLD));

        await lone.deliver(row);

        expect(socket.sent.map(toNamedGenerations)).toEqual(OLD_FRAME);
    });
});
