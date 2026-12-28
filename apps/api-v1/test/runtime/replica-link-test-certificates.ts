import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';

import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';

/** The key of a test certificate: the curve or the size a deployment might pick. */
export type TestKeyKind = 'ec-p256' | 'ec-p384' | 'rsa-2048' | 'rsa-3072' | 'ed25519';

export interface TestCertificateOptions {
    /** The host's key; an EC P-256 key when absent, as the deploy scripts are to issue. */
    readonly key?: TestKeyKind;
    /** Marks the certificate as one that may issue others (`CA:TRUE`), which a host's certificate must never be. */
    readonly mayIssue?: boolean;
    /** What the certificate may be used for, in `openssl` names; both ends of a connection when absent, `[]` for a certificate that does not say. */
    readonly uses?: readonly ('serverAuth' | 'clientAuth')[];
}

export interface TestCertificateAuthority {
    /** A certificate of this authority for a host reached by `names` (IP addresses or DNS names). */
    issue(names: readonly string[], options?: TestCertificateOptions): ReplicaLinkTlsMaterial;
    /** A certificate for `names` signed with the key of `signer`, a certificate this authority issued, not with the authority's. */
    issueSignedBy(signer: ReplicaLinkTlsMaterial, names: readonly string[]): ReplicaLinkTlsMaterial;
    /** The authority's own certificate, as PEM text. */
    readonly certificate: string;
    remove(): void;
}

const KEY_ARGUMENTS: Readonly<Record<TestKeyKind, readonly string[]>> = {
    'ec-p256': ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'],
    'ec-p384': ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:secp384r1'],
    'rsa-2048': ['-newkey', 'rsa:2048'],
    'rsa-3072': ['-newkey', 'rsa:3072'],
    ed25519: ['-newkey', 'ed25519']
};

/**
 * A private certificate authority made with the `openssl` command, as a deployment's would be: one authority,
 * one certificate per host, each naming the addresses the host is reached by and usable on both ends of a link.
 */
export function createTestCertificateAuthority(key: TestKeyKind = 'ec-p256'): TestCertificateAuthority {
    const directory = mkdtempSync(join(tmpdir(), 'replica-link-certificates-'));
    const path = (name: string): string => join(directory, name);
    runOpenssl([
        'req',
        '-x509',
        ...KEY_ARGUMENTS[key],
        '-nodes',
        '-keyout',
        path('ca.key'),
        '-out',
        path('ca.crt'),
        '-subj',
        '/CN=test link authority',
        '-days',
        '2'
    ]);
    const certificateAuthority = readFileSync(path('ca.crt'), 'utf8');
    let issued = 0;
    const issueWith = (
        signer: { readonly certificatePath: string; readonly keyPath: string; },
        names: readonly string[],
        options: TestCertificateOptions
    ): ReplicaLinkTlsMaterial => {
        issued += 1;
        const host = `host-${issued}`;
        const subjectNames = names.map((name) => (isIP(name) === 0 ? `DNS:${name}` : `IP:${name}`)).join(',');
        const uses = options.uses ?? ['serverAuth', 'clientAuth'];
        writeFileSync(
            path(`${host}.ext`),
            `subjectAltName=${subjectNames}\n` +
                (uses.length === 0 ? '' : `extendedKeyUsage=${uses.join(',')}\n`) +
                (options.mayIssue === true ? 'basicConstraints=critical,CA:TRUE\n' : '')
        );
        runOpenssl([
            'req',
            ...KEY_ARGUMENTS[options.key ?? 'ec-p256'],
            '-nodes',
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
            signer.certificatePath,
            '-CAkey',
            signer.keyPath,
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
            certificateAuthority
        };
    };
    return {
        certificate: certificateAuthority,
        issue: (names, options = {}) =>
            issueWith({ certificatePath: path('ca.crt'), keyPath: path('ca.key') }, names, options),
        issueSignedBy: (signer, names) => {
            writeFileSync(path('signer.crt'), signer.certificate);
            writeFileSync(path('signer.key'), signer.privateKey);
            return issueWith({ certificatePath: path('signer.crt'), keyPath: path('signer.key') }, names, {});
        },
        remove: () => rmSync(directory, { recursive: true, force: true })
    };
}

function runOpenssl(args: readonly string[]): void {
    const result = Bun.spawnSync({ cmd: ['openssl', ...args], stdout: 'pipe', stderr: 'pipe' });
    if (result.exitCode !== 0) {
        throw new Error(`openssl ${args[0]} failed: ${result.stderr.toString()}`);
    }
}

export interface TestTlsFiles {
    readonly certificatePath: string;
    readonly privateKeyPath: string;
    readonly certificateAuthorityPath: string;
    remove(): void;
}

/** The material as three files, as the `RALLAR_REPLICA_LINK_*_PATH` settings name them. */
export function writeTestTlsFiles(tls: ReplicaLinkTlsMaterial): TestTlsFiles {
    const directory = mkdtempSync(join(tmpdir(), 'replica-link-files-'));
    const files = {
        certificatePath: join(directory, 'link.crt'),
        privateKeyPath: join(directory, 'link.key'),
        certificateAuthorityPath: join(directory, 'link-ca.crt')
    };
    writeFileSync(files.certificatePath, tls.certificate);
    writeFileSync(files.privateKeyPath, tls.privateKey);
    writeFileSync(files.certificateAuthorityPath, tls.certificateAuthority);
    return { ...files, remove: () => rmSync(directory, { recursive: true, force: true }) };
}

/** The six settings, as a deployment's environment gives them, of a server that links over loopback at `port`. */
export function toReplicaLinkEnvironmentSource(files: Omit<TestTlsFiles, 'remove'>, port: number) {
    return readApiV1ConfigurationEnvironment({
        RALLAR_REPLICA_LINK_LISTEN_HOSTNAME: '127.0.0.1',
        RALLAR_REPLICA_LINK_LISTEN_PORT: String(port),
        RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS: `wss://127.0.0.1:${port}`,
        RALLAR_REPLICA_LINK_CERTIFICATE_PATH: files.certificatePath,
        RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH: files.privateKeyPath,
        RALLAR_REPLICA_LINK_CA_PATH: files.certificateAuthorityPath
    }).environmentSource;
}
