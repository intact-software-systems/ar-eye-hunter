import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';

export interface TestCertificateAuthority {
    /** A certificate of this authority for a host reached by `names` (IP addresses or DNS names). */
    issue(names: readonly string[]): ReplicaLinkTlsMaterial;
    /** The authority's own certificate, as PEM text. */
    readonly certificate: string;
    remove(): void;
}

/**
 * A private certificate authority made with the `openssl` command, as a deployment's would be: one authority,
 * one certificate per host, each naming the addresses the host is reached by and usable on both ends of a link.
 */
export function createTestCertificateAuthority(): TestCertificateAuthority {
    const directory = mkdtempSync(join(tmpdir(), 'replica-link-certificates-'));
    const path = (name: string): string => join(directory, name);
    runOpenssl([
        'req',
        '-x509',
        ...NEW_KEY,
        '-keyout',
        path('ca.key'),
        '-out',
        path('ca.crt'),
        '-subj',
        '/CN=test link authority',
        '-days',
        '2'
    ]);
    let issued = 0;
    return {
        certificate: readFileSync(path('ca.crt'), 'utf8'),
        issue: (names) => {
            issued += 1;
            const host = `host-${issued}`;
            const subjectNames = names.map((name) => (/^[\d.]+$/u.test(name) ? `IP:${name}` : `DNS:${name}`)).join(',');
            writeFileSync(
                path(`${host}.ext`),
                `subjectAltName=${subjectNames}\nextendedKeyUsage=serverAuth,clientAuth\n`
            );
            runOpenssl([
                'req',
                ...NEW_KEY,
                '-keyout',
                path(`${host}.key`),
                '-out',
                path(`${host}.csr`),
                '-subj',
                `/CN=${host}`
            ]);
            runOpenssl([
                'x509',
                '-req',
                '-in',
                path(`${host}.csr`),
                '-CA',
                path('ca.crt'),
                '-CAkey',
                path('ca.key'),
                '-CAcreateserial',
                '-out',
                path(`${host}.crt`),
                '-days',
                '2',
                '-extfile',
                path(`${host}.ext`)
            ]);
            return {
                certificate: readFileSync(path(`${host}.crt`), 'utf8'),
                privateKey: readFileSync(path(`${host}.key`), 'utf8'),
                certificateAuthority: readFileSync(path('ca.crt'), 'utf8')
            };
        },
        remove: () => rmSync(directory, { recursive: true, force: true })
    };
}

const NEW_KEY = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];

function runOpenssl(args: readonly string[]): void {
    const result = Bun.spawnSync({ cmd: ['openssl', ...args], stdout: 'pipe', stderr: 'pipe' });
    if (result.exitCode !== 0) {
        throw new Error(`openssl ${args[0]} failed: ${result.stderr.toString()}`);
    }
}
