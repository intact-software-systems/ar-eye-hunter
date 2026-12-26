import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';

import type { ApiV1Configuration } from '../../src/configuration/api-v1-configuration.ts';
import { checkApiProcessConfiguration } from '../../src/runtime/check-api-process-configuration.ts';
import {
    createTestCertificateAuthority,
    writeTestTlsFiles,
    type TestCertificateAuthority
} from './replica-link-test-certificates.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('the configuration check of a server process', () => {
    let authority: TestCertificateAuthority;
    let otherAuthority: TestCertificateAuthority;
    beforeAll(() => {
        authority = createTestCertificateAuthority();
        otherAuthority = createTestCertificateAuthority();
    });
    afterAll(() => {
        authority.remove();
        otherAuthority.remove();
    });

    it('accepts a process without links', async () => {
        expect(await check({ mode: 'disabled' })).toBeUndefined();
    });

    it('accepts a certificate a peer would take', async () => {
        expect(await checkFiles(authority.issue(['127.0.0.1']))).toBeUndefined();
    });

    it('gives the reader\'s own reason when it refuses the configuration', async () => {
        const refusal = await checkApiProcessConfiguration({
            readConfiguration: () => Promise.reject(new Error('RALLAR_REPLICA_LINK_CA_PATH is missing.')),
            wallClockEpochMs: Date.now
        });
        expect(refusal).toBe('RALLAR_REPLICA_LINK_CA_PATH is missing.');
    });

    it('names a certificate file it cannot read', async () => {
        const refusal = await check(
            toLinkConfiguration({ certificatePath: '/nowhere/link.crt', privateKeyPath: '/nowhere/link.key', certificateAuthorityPath: '/nowhere/ca.crt' })
        );
        expect(refusal).toContain('/nowhere/link.crt');
    });

    it('refuses a certificate for another host, from another authority, or past its end', async () => {
        const ownCertificate = authority.issue(['127.0.0.1']);
        expect(await checkFiles(authority.issue(['10.0.0.9']))).toContain('names IP Address:10.0.0.9, not 127.0.0.1');
        expect(await checkFiles({ ...ownCertificate, certificateAuthority: otherAuthority.certificate })).toContain(
            'not issued by a configured replica link authority'
        );
        expect(await checkFiles(ownCertificate, Date.now() + 3 * DAY_MS)).toContain('expired on');
    });
});

async function checkFiles(tls: ReplicaLinkTlsMaterial, nowEpochMs = Date.now()): Promise<string | undefined> {
    const files = writeTestTlsFiles(tls);
    try {
        return await check(toLinkConfiguration(files), nowEpochMs);
    }
    finally {
        files.remove();
    }
}

async function check(
    replicaLink: ApiV1Configuration['replicaLink'],
    nowEpochMs = Date.now()
): Promise<string | undefined> {
    return await checkApiProcessConfiguration({
        readConfiguration: () => Promise.resolve({ replicaLink }),
        wallClockEpochMs: () => nowEpochMs
    });
}

function toLinkConfiguration(files: {
    readonly certificatePath: string;
    readonly privateKeyPath: string;
    readonly certificateAuthorityPath: string;
}): ApiV1Configuration['replicaLink'] {
    return {
        mode: 'mutual-tls',
        listenHostname: '127.0.0.1',
        listenPort: 18180,
        advertisedAddress: 'wss://127.0.0.1:18180',
        certificatePath: files.certificatePath,
        privateKeyPath: files.privateKeyPath,
        certificateAuthorityPath: files.certificateAuthorityPath
    };
}
