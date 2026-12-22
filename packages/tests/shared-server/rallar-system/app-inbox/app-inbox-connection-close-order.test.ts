import { describe, expect, it } from 'vitest';

import { dequeueNext } from './test-support/app-inbox-queue-entry-test-helpers.ts';
import {
    createAppInboxWsCloseHarness as createHarness,
    type AppInboxWsCloseHarness,
    type AuthorisedWsCloseFacts
} from './test-support/app-inbox-ws-close-test-harness.ts';
import { enqueueClientClose } from './test-support/app-inbox-ws-close-test-steps.ts';

const SCOPE = { applicationId: 'ar-eye-hunter', workspaceId: 'default' } as const;
const CLOSE_GUARDS_NAMESPACE = 'client-state:ws-connection-close-guards';
const EXPIRE_AT_EPOCH_MS = Date.now() + 60_000;

describe('closes and connects of one session\'s connections, dated by processes whose clocks differ', () => {
    it('admits ticket 13 after ticket 11 closed, though 11\'s process had the clock ahead', async () => {
        const harness = await createHarness();
        const older = connectionOf(harness, { ticket: 11, clockOffsetMs: 5_000 });
        const newer = connectionOf(harness, { ticket: 13, clockOffsetMs: -5_000 });
        await connect(harness, older);
        await close(harness, older);

        expect(await connect(harness, newer)).toBe('ok');

        expect(await readActiveGenerations(harness)).toEqual([newer.generationId]);
    });

    it('LATE: keeps a connection closed whose connect is processed after its own close', async () => {
        const harness = await createHarness();
        const dead = connectionOf(harness, { ticket: 11, clockOffsetMs: 0 });
        await close(harness, dead);

        expect(await connect(harness, dead)).toBe('inactive');

        expect(await readActiveGenerations(harness)).toEqual([]);
    });

    it('FROZEN: refuses an older connection that arrives after a newer one closed, though it started later', async () => {
        const harness = await createHarness();
        const older = connectionOf(harness, { ticket: 11, clockOffsetMs: 5_000 });
        const newer = connectionOf(harness, { ticket: 12, clockOffsetMs: -5_000 });
        await connect(harness, newer);
        await close(harness, newer);

        expect(await connect(harness, older)).toBe('inactive');

        expect(await readActiveGenerations(harness)).toEqual([]);
    });

    it.each([
        { committed: 'before', olderClose: 'first' },
        { committed: 'after', olderClose: 'last' }
    ])('leaves the newer connection active when the older one\'s close commits $committed its connect', async ({ olderClose }) => {
        const harness = await createHarness();
        const older = connectionOf(harness, { ticket: 11, clockOffsetMs: 5_000 });
        const newer = connectionOf(harness, { ticket: 12, clockOffsetMs: -5_000 });
        await connect(harness, older);
        if (olderClose === 'first') {
            await close(harness, older);
        }

        expect(await connect(harness, newer)).toBe('ok');
        if (olderClose === 'last') {
            await close(harness, older);
        }

        expect(await readActiveGenerations(harness)).toEqual([newer.generationId]);
    });
});

// The API deploys by stopping every process, then starting the new build, while an auth session outlives it: a browser
// returns with a new ticket to a session whose rows the earlier build wrote in shapes this build does not read.
describe('rows an earlier build stored for a session that returns', () => {
    it('connects past a close guard that has no generation version', async () => {
        const harness = await createHarness();
        const principalId = harness.authSession.clientId;
        const sessionId = harness.authSession.sessionId;
        await harness.runtimeRepository.upsert({
            namespace: 'ws-session-close-high-water',
            key: ['client', SCOPE.applicationId, SCOPE.workspaceId, principalId, principalId, sessionId].join(':'),
            value: JSON.stringify({
                version: 3,
                status: 'closed',
                scope: { kind: 'client', ...SCOPE, principalId, clientInstanceId: principalId },
                sessionId,
                generationId: 'generation-before-deploy',
                generationStartedAtEpochMs: Date.now() + 5_000,
                disconnectedAtEpochMs: Date.now() + 6_000,
                reason: 'server-shutdown',
                expireAtEpochMs: EXPIRE_AT_EPOCH_MS
            }),
            expireAtTimestamp: EXPIRE_AT_EPOCH_MS
        });
        const returning = connectionOf(harness, { ticket: 13, clockOffsetMs: 0 });

        expect(await connect(harness, returning)).toBe('ok');

        expect(await readActiveGenerations(harness)).toEqual([returning.generationId]);
    });

    it('keeps an earlier build\'s holder record out of the walk that finds lost holders', async () => {
        const harness = await createHarness();
        await harness.runtimeRepository.upsert({
            namespace: 'client-state:ws-connection-holders',
            key: 'holder=process-before-deploy:session=owner-session:generation=generation-before-deploy',
            value: JSON.stringify({ version: 1, holderId: 'process-before-deploy' }),
            expireAtTimestamp: EXPIRE_AT_EPOCH_MS
        });

        expect(await harness.clientState.connectionHolders.readNextHolderId(null)).toBeNull();
    });

    it('does not connect past a malformed guard of this build', async () => {
        const harness = await createHarness();
        const older = connectionOf(harness, { ticket: 11, clockOffsetMs: 0 });
        await close(harness, older);
        const [guard] = await harness.runtimeRepository.findAllEntries(CLOSE_GUARDS_NAMESPACE);
        const { generationVersion: _generationVersion, ...unnumbered } = JSON.parse(guard!.value);
        await harness.runtimeRepository.upsert({
            namespace: CLOSE_GUARDS_NAMESPACE,
            key: guard!.key,
            value: JSON.stringify(unnumbered),
            expireAtTimestamp: guard!.expireAtTimestamp
        });
        const returning = connectionOf(harness, { ticket: 13, clockOffsetMs: 0 });

        await harness.startAuthorisedWsConnect(returning);
        await dequeueNext(harness.reader);

        const failed = (await harness.queue.readEntries()).filter((entry) => entry.status !== 'COMPLETED');
        expect(failed).toMatchObject([{ status: 'FAILED', dequeueAudit: { attempts: 1 } }]);
        expect(await readActiveGenerations(harness)).toEqual([]);
    });
});

interface ConnectionOfInput {
    readonly ticket: number;
    /** How far the clock of the process that holds the connection is from the test's. */
    readonly clockOffsetMs: number;
}

function connectionOf(harness: AppInboxWsCloseHarness, { ticket, clockOffsetMs }: ConnectionOfInput): AuthorisedWsCloseFacts {
    const connectedAtEpochMs = Date.now() + clockOffsetMs;
    return {
        authSession: harness.authSession,
        generationId: `generation-of-ticket-${ticket}`,
        ticketGenerationVersion: ticket,
        input: { ...SCOPE, connectedAtEpochMs, expiresAtEpochMs: connectedAtEpochMs + 60_000 },
        disconnectedAtEpochMs: connectedAtEpochMs + 1,
        reason: 'socket-closed'
    };
}

async function connect(harness: AppInboxWsCloseHarness, connection: AuthorisedWsCloseFacts): Promise<string | undefined> {
    await harness.startAuthorisedWsConnect(connection);
    await dequeueNext(harness.reader);
    return (await harness.readAuthorisedWsConnectResult(connection.generationId)).right?.status;
}

async function close(harness: AppInboxWsCloseHarness, connection: AuthorisedWsCloseFacts): Promise<void> {
    await enqueueClientClose(harness.client, connection);
    await dequeueNext(harness.secondReader);
}

async function readActiveGenerations(harness: AppInboxWsCloseHarness): Promise<readonly string[]> {
    const snapshot = await harness.clients.readSnapshot({ ...SCOPE, principalId: harness.authSession.clientId });
    return snapshot?.activeSessions.map((session) => session.generationId) ?? [];
}
