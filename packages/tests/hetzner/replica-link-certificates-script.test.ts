import { execFileSync, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';
import { writeInstallWithoutOwners } from './write-install-without-owners.ts';

const script = path.resolve(__dirname, '../../../scripts/hosted-rallar/controller/rallar-replica-link.sh');
const DAY_MS = 24 * 60 * 60 * 1000;

interface CertificateHost {
    readonly authorityDir: string;
    readonly linkDir: string;
    readonly ensure: (environment?: Readonly<Record<string, string>>) => Promise<OwnedTestProcessOutcome>;
    readonly status: () => Promise<string>;
    /** The status as a user outside the service group reads it. */
    readonly statusOfOtherUser: () => Promise<string>;
    readonly readFiles: () => Promise<Readonly<Record<string, string>>>;
    readonly readCertificate: () => Promise<X509Certificate>;
}

/** A host's two certificate directories. */
async function createCertificateHost(context: TestContext): Promise<CertificateHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-replica-link-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const bin = path.join(directory, 'bin');
    const authorityDir = path.join(directory, 'authority');
    const linkDir = path.join(directory, 'link');
    await mkdir(bin);
    await writeInstallWithoutOwners(bin, path.join(directory, 'owners.log'));
    const run = async (command: string, environment: Readonly<Record<string, string>> = {}, prefix: readonly string[] = []) =>
        await runOwnedTestProcess(context, {
            executable: '/usr/bin/env',
            args: [...prefix, 'bash', '-c', `set -Eeuo pipefail; source "$1"; export PATH="${bin}:$PATH"; ${command}`, 'replica-link', script],
            options: {
                env: {
                    PATH: process.env.PATH,
                    RALLAR_REPLICA_LINK_AUTHORITY_DIR: authorityDir,
                    RALLAR_REPLICA_LINK_DIR: linkDir,
                    ...environment
                }
            }
        });
    const readFiles = async () => {
        const paths = [path.join(authorityDir, 'ca.key'), path.join(authorityDir, 'ca.crt')].concat(
            ['ca.crt', 'link.key', 'link.crt'].map((name) => path.join(linkDir, name))
        );
        return Object.fromEntries(
            await Promise.all(paths.map(async (file) => [path.relative(directory, file), await readFile(file, 'utf8')] as const))
        );
    };
    return {
        authorityDir,
        linkDir,
        ensure: async (environment) => await run('ensure_rallar_replica_link_certificates', environment),
        status: async () => (await run('print_rallar_replica_link_certificate_status')).stdout,
        statusOfOtherUser: async () => {
            const isRoot = process.getuid?.() === 0;
            if (!isRoot) {
                await chmod(linkDir, 0o000);
            }
            const prefix = isRoot ? ['setpriv', '--reuid=65534', '--regid=65534', '--clear-groups'] : [];
            const { stdout } = await run('print_rallar_replica_link_certificate_status', {}, prefix);
            await chmod(linkDir, 0o750);
            return stdout;
        },
        readFiles,
        readCertificate: async () => new X509Certificate(await readFile(path.join(linkDir, 'link.crt')))
    };
}

/** Puts a certificate of the host's own authority in place of the one it has, for `days` and `subjectName`. */
function replaceCertificate(host: CertificateHost, days: number, subjectName: string): void {
    execFileSync('bash', [
        '-c',
        `openssl req -new -key "$2/link.key" -subj /CN=test |
			openssl x509 -req -CA "$1/ca.crt" -CAkey "$1/ca.key" -set_serial 7 -days "$3" \
			-extfile <(echo "subjectAltName=$4") -out "$2/link.crt"`,
        'replace',
        host.authorityDir,
        host.linkDir,
        String(days),
        subjectName
    ], { stdio: 'ignore' });
}

/** The command itself, for a stand-in that is found first under the same name and must not call itself. */
function readCommandPath(command: string): string {
    return execFileSync('/usr/bin/env', ['bash', '-c', 'type -P "$1"', 'path', command], { encoding: 'utf8' }).trim();
}

/** Puts a stand-in for `command` before the real one, which `script` names as REAL. */
async function writeStandIn(host: CertificateHost, command: string, script: string): Promise<void> {
    const body = `#!/usr/bin/env bash\n${script.replaceAll('REAL', readCommandPath(command))}\n`;
    await writeFile(path.join(path.dirname(host.linkDir), 'bin', command), body, { mode: 0o755 });
}

/** A `cat` that cannot write the text that holds `lost`, as on a full disk. */
function toCatThatLoses(lost: string): string {
    return `if (($#)); then exec REAL "$@"; fi
text="$(REAL)"
if [[ "$text" == *${lost}* ]]; then echo 'No space left on device' >&2; exit 1; fi
printf '%s\\n' "$text"`;
}

/** What a certificate may be used for, as openssl prints it, on one line. */
function readExtensions(certificatePath: string): string {
    return execFileSync('openssl', ['x509', '-in', certificatePath, '-noout', '-ext', 'basicConstraints,keyUsage'], { encoding: 'utf8' })
        .replace(/\s+/g, ' ').trim();
}

/** Puts another private key in place of the one in `keyPath`. */
function replaceKey(keyPath: string): void {
    execFileSync('openssl', ['genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-out', keyPath], { stdio: 'ignore' });
}

/** Whether a peer whose clock is `behindHours` behind takes the host's certificate and the authority it is given. */
function isTakenByClockBehind(host: CertificateHost, behindHours: number): boolean {
    const attime = String(Math.floor(Date.now() / 1_000) - behindHours * 3_600);
    return spawnSync('openssl', [
        'verify',
        '-attime',
        attime,
        '-CAfile',
        path.join(host.linkDir, 'ca.crt'),
        path.join(host.linkDir, 'link.crt')
    ]).status === 0;
}

function daysUntil(date: string): number {
    return Math.round((Date.parse(date) - Date.now()) / DAY_MS);
}

describe('the replica link certificates of a host', () => {
    it('issues a leaf for the loopback address and both ends of a link, from an authority that outlives it', async (context) => {
        const host = await createCertificateHost(context);
        const outcome = await host.ensure();

        const authority = new X509Certificate(await readFile(path.join(host.linkDir, 'ca.crt')));
        const certificate = await host.readCertificate();
        expect(certificate.checkIssued(authority) && certificate.verify(authority.publicKey)).toBe(true);
        expect([authority.ca, certificate.ca]).toEqual([true, false]);
        expect(certificate.subjectAltName).toBe('IP Address:127.0.0.1');
        expect(certificate.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1', '1.3.6.1.5.5.7.3.2']);
        expect([daysUntil(certificate.validTo), daysUntil(authority.validTo)]).toEqual([730, 3650]);
        expect(outcome.stdout + outcome.stderr).not.toContain('PRIVATE KEY');
        expect(readExtensions(path.join(host.linkDir, 'ca.crt'))).toBe(
            'X509v3 Basic Constraints: critical CA:TRUE, pathlen:0 X509v3 Key Usage: critical Certificate Sign'
        );
        expect(readExtensions(path.join(host.linkDir, 'link.crt'))).toBe(
            'X509v3 Basic Constraints: critical CA:FALSE X509v3 Key Usage: critical Digital Signature'
        );
    });

    it('is taken at once by a clock that is up to a day behind the one of the host that made it, and no further', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();

        expect([0, 1, 23, 25].map((hours) => isTakenByClockBehind(host, hours))).toEqual([true, true, true, false]);
    });

    it('keeps the authority key to root and lets only the service group read the link key', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();

        const mode = async (file: string) => ((await stat(file)).mode & 0o777).toString(8);
        expect(await mode(host.authorityDir)).toBe('700');
        expect(await mode(path.join(host.authorityDir, 'ca.key'))).toBe('600');
        expect(await mode(host.linkDir)).toBe('750');
        expect(await mode(path.join(host.linkDir, 'link.key'))).toBe('640');
        const owners = await readFile(path.join(path.dirname(host.linkDir), 'owners.log'), 'utf8');
        expect(owners).toContain(`-o root -g root ${host.authorityDir}\n`);
        expect(owners).toContain(`-o root -g rallar ${host.linkDir}\n`);
        expect(owners).toMatch(/-o root -g rallar \S+\/new\.\w+\n/);
        expect(owners).toMatch(/-o root -g rallar \S+\/new\.\w+\/link\n/);
        expect(owners).toMatch(/-o root -g rallar \S+\/new\.\w+\/link\/link\.key\n/);
        expect(await readdir(host.authorityDir)).toEqual(['ca.crt', 'ca.key']);
        expect(await readdir(host.linkDir)).toEqual(['ca.crt', 'link.crt', 'link.key']);
    });

    it('changes no file on a second run', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        const first = await host.readFiles();
        const longAgo = new Date('2026-01-02T03:04:05Z');
        const paths = Object.keys(first).map((name) => path.join(path.dirname(host.linkDir), name));
        for (const file of paths) {
            await utimes(file, longAgo, longAgo);
        }

        const outcome = await host.ensure();

        expect(await host.readFiles()).toEqual(first);
        // A copy that keeps the time keeps the owner and the group too, without which the servers cannot read the key.
        expect(await Promise.all(paths.map(async (file) => (await stat(file)).mtime))).toEqual(paths.map(() => longAgo));
        expect(outcome.stdout).toMatch(/authority kept: valid until .*\n.*certificate kept: valid until /);
    });

    it.for([
        { name: 'has less than a year left', days: 364, subjectName: 'IP:127.0.0.1' },
        { name: 'names another host', days: 730, subjectName: 'IP:10.0.0.9' }
    ])('issues a new leaf from the same authority when the present one $name', async ({ days, subjectName }, context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        const first = await host.readFiles();
        replaceCertificate(host, days, subjectName);

        await host.ensure();

        const renewed = await host.readFiles();
        expect(renewed['authority/ca.key']).toBe(first['authority/ca.key']);
        expect(renewed['link/ca.crt']).toBe(first['link/ca.crt']);
        expect(renewed['link/link.key']).not.toBe(first['link/link.key']);
        expect(daysUntil((await host.readCertificate()).validTo)).toBe(730);
    });

    it('keeps a leaf that has more than a year left', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        replaceCertificate(host, 366, 'IP:127.0.0.1');
        const present = await host.readFiles();

        await host.ensure();

        expect(await host.readFiles()).toEqual(present);
    });

    it('replaces an authority that would end before a new leaf, and the leaf with it', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        const first = await host.readFiles();
        execFileSync('openssl', [
            'req',
            '-x509',
            '-key',
            path.join(host.authorityDir, 'ca.key'),
            '-subj',
            '/CN=old authority',
            '-days',
            '700',
            '-out',
            path.join(host.authorityDir, 'ca.crt')
        ]);

        await host.ensure();

        const renewed = await host.readFiles();
        expect(renewed['authority/ca.key']).not.toBe(first['authority/ca.key']);
        expect(renewed['link/ca.crt']).toBe(renewed['authority/ca.crt']);
        const authority = new X509Certificate(renewed['link/ca.crt']!);
        expect((await host.readCertificate()).verify(authority.publicKey)).toBe(true);
    });

    it('repairs what an interrupted run left behind: a key without its certificate', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        replaceKey(path.join(host.linkDir, 'link.key'));

        expect((await host.ensure()).stdout).toContain('Replica link certificate issued');
        expect((await host.ensure()).stdout).toContain('Replica link certificate kept');
    });

    it('replaces an authority whose key does not match its certificate, and the leaf with it', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        const first = await host.readFiles();
        replaceKey(path.join(host.authorityDir, 'ca.key'));

        await host.ensure();

        const renewed = await host.readFiles();
        expect(renewed['authority/ca.crt']).not.toBe(first['authority/ca.crt']);
        expect(renewed['link/ca.crt']).toBe(renewed['authority/ca.crt']);
        const authority = new X509Certificate(renewed['link/ca.crt']!);
        expect((await host.readCertificate()).verify(authority.publicKey)).toBe(true);
    });

    it('removes only the folders that killed runs left, which hold copies of the keys', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        for (const name of ['new.killed', 'new.aB3xYz', 'new.other-file', 'renew.killed']) {
            await mkdir(path.join(host.linkDir, name, 'authority'), { recursive: true });
            await writeFile(path.join(host.linkDir, name, 'authority/ca.key'), 'a copy of the key');
        }

        await host.ensure();

        expect(await readdir(host.linkDir)).toEqual(['ca.crt', 'link.crt', 'link.key', 'new.other-file', 'renew.killed']);
    });

    it('puts a lost authority certificate back beside the leaf', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        await rm(path.join(host.linkDir, 'ca.crt'));

        await host.ensure();

        const repaired = await host.readFiles();
        expect(repaired['link/ca.crt']).toBe(repaired['authority/ca.crt']);
    });

    it('keeps the present pair when a renewal cannot write its last file', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        replaceCertificate(host, 100, 'IP:127.0.0.1');
        const present = await host.readFiles();
        const install = path.join(path.dirname(host.linkDir), 'bin/install');
        await writeFile(
            install,
            (await readFile(install, 'utf8')).replace(
                'exec ',
                `case "\${arguments[-1]}" in
*/link.crt) : >"\${arguments[-1]}"; echo 'No space left on device' >&2; exit 1 ;;
esac
exec `
            )
        );

        await expect(host.ensure()).rejects.toThrow('No space left on device');

        expect(await host.readFiles()).toEqual(present);
        expect(await readdir(host.linkDir)).toEqual(['ca.crt', 'link.crt', 'link.key']);
    });

    it.for([
        { name: 'the extensions of the authority were not written', command: 'cat', script: toCatThatLoses('CA:TRUE') },
        { name: 'the extensions of the leaf were not written', command: 'cat', script: toCatThatLoses('CA:FALSE') },
        { name: 'openssl says that it signed and wrote nothing', command: 'openssl', script: '[[ "$1" == ca ]] || exec REAL "$@"' }
    ])('installs nothing and says so when $name', async ({ command, script: standIn }, context) => {
        const host = await createCertificateHost(context);
        await writeStandIn(host, command, standIn);

        await expect(host.ensure()).rejects.toThrow('cannot be used');

        expect([await readdir(host.authorityDir), await readdir(host.linkDir)]).toEqual([[], []]);
    });

    it('replaces an authority that may not issue certificates, and the leaf with it', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        const first = await host.readFiles();
        execFileSync('bash', [
            '-c',
            `openssl req -new -key "$1/ca.key" -subj /CN=authority | openssl x509 -req -signkey "$1/ca.key" -days 3650 -out "$1/ca.crt"`,
            'replace',
            host.authorityDir
        ], { stdio: 'ignore' });

        await host.ensure();

        const renewed = await host.readFiles();
        expect(renewed['authority/ca.key']).not.toBe(first['authority/ca.key']);
        expect(new X509Certificate(renewed['link/ca.crt']!).ca).toBe(true);
    });

    it('warns in the status output when the certificate is missing or no rollout renewed it', async (context) => {
        const host = await createCertificateHost(context);
        expect(await host.status()).toContain('WARNING: no replica link certificate');
        await host.ensure();
        expect(await host.status()).toMatch(/^Replica link certificate: valid until /);
        replaceCertificate(host, 179, 'IP:127.0.0.1');
        expect(await host.status()).toContain('WARNING: the replica link certificate is valid until');
    });

    it('says in the status output that a certificate is damaged', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        const certificate = path.join(host.linkDir, 'link.crt');
        await writeFile(certificate, '');

        expect(await host.status()).toBe(
            `WARNING: the replica link certificate at ${certificate} is damaged; run 08-rollout-controller.sh, which replaces it.\n`
        );
    });

    it('asks another user to run the status as root, and does not say that there is no certificate', async (context) => {
        const host = await createCertificateHost(context);
        await host.ensure();
        await chmod(path.dirname(host.linkDir), 0o711);

        expect(await host.statusOfOtherUser()).toBe(`Replica link certificate: run this as root to read ${host.linkDir}/link.crt.\n`);
    });
});
