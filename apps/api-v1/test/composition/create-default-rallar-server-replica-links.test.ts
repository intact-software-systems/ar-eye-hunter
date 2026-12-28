import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import { readFreePort } from '@shared-test/read-free-port.ts';

import { NO_DIRECT_MESSAGE_COUNTS, NO_RTC_SIGNAL_COUNTS } from '../../../../packages/tests/shared-server/rallar-system/communication/rtc-signaling-fixture.ts';
import { createDefaultRallarServer } from '../../src/composition/create-default-rallar-server.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { myRtcTopologyStreamId } from '../../src/runtime/runtime-identity.ts';
import { validDecodeApiV1ConfigurationInput } from '../configuration/api-v1-configuration-test-fixture.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import { createPGliteTracedRallarServer, issueTracedTestSession } from '../db/pglite-traced-rallar-test-runtime.ts';
import {
    createTestCertificateAuthority,
    toReplicaLinkEnvironmentSource,
    writeTestTlsFiles,
    type TestTlsFiles
} from '../runtime/replica-link-test-certificates.ts';

const NO_PROOF_REFUSALS = { 'not-a-certificate': 0, 'wrong-authority': 0, 'not-yet-valid': 0, expired: 0, 'bad-signature': 0 };
const NONE = { busy: 0, silent: 0, 'hello-refused': 0, 'unknown-peer': 0, 'proof-refused': 0, 'verifier-refused': 0, 'out-of-turn': 0, 'frame-too-large': 0 };

const authority = createTestCertificateAuthority();
afterAll(() => authority.remove());
const host = authority.issue(['127.0.0.1']);
const otherHost = authority.issue(['127.0.0.1']);

const stops: Array<() => Promise<void> | void> = [];
afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) {
        await stop();
    }
});

function writeFiles(tls = host): TestTlsFiles {
    const files = writeTestTlsFiles(tls);
    stops.push(files.remove);
    return files;
}

/** Composes the default server on a database of its own and answers how the composition ended. */
async function refusalOf(environmentSource: ReturnType<typeof toReplicaLinkEnvironmentSource>): Promise<string> {
    const databaseLifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    try {
        const server = await createDefaultRallarServer({
            configuration: decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), environmentSource }),
            databaseLifecycle
        });
        await server.runtime.backgroundTasks.stop();
        return 'the server was composed';
    }
    catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}

describe('the default server with the six replica link settings', () => {
    test('listens for links with the files the settings name, publishes its address, and its admin read says so', async () => {
        const port = readFreePort();
        const server = await createPGliteTracedRallarServer(toReplicaLinkEnvironmentSource(writeFiles(), port));
        stops.push(server.stop);
        const admin = await issueTracedTestSession(server.rallar.runtime, 'admin');

        const response = await server.app.request('/api/admin/operations/realtime', {
            headers: { authorization: `Bearer ${admin.accessToken}`, 'x-client-id': admin.clientId }
        });

        expect(response.status).toBe(200);
        const realtime = await response.json();
        expect(realtime.rtcSignals).toEqual({ counts: NO_RTC_SIGNAL_COUNTS, processLocal: true });
        expect(realtime.fastMessages).toEqual({ counts: NO_DIRECT_MESSAGE_COUNTS, processLocal: true });
        expect(realtime.replicaLinks).toEqual({
            mode: 'mutual-tls',
            links: [],
            refusals: NONE,
            proofRefusals: NO_PROOF_REFUSALS,
            notices: { sent: 0, dropped: { 'link-down': 0, 'link-full': 0 } },
            processLocal: true
        });
        expect(await server.sql`select stream_id::text as stream_id, link_address from rtc_topology_delivery_stream`).toEqual([
            { stream_id: myRtcTopologyStreamId, link_address: `wss://127.0.0.1:${port}` }
        ]);
    });

    test('refuses to be composed with the private key of another certificate', async () => {
        const files = writeFiles({ ...host, privateKey: otherHost.privateKey });

        expect(await refusalOf(toReplicaLinkEnvironmentSource(files, readFreePort()))).toBe(
            'The replica link private key is not the key of the replica link certificate.'
        );
    });

    test.each(['certificatePath', 'privateKeyPath', 'certificateAuthorityPath'] as const)(
        'refuses to be composed when the file of %s is missing, and names it',
        async (setting) => {
            const files = { ...writeFiles(), [setting]: '/nonexistent/replica-link-file' };

            expect(await refusalOf(toReplicaLinkEnvironmentSource(files, readFreePort()))).toContain('/nonexistent/replica-link-file');
        }
    );
});
