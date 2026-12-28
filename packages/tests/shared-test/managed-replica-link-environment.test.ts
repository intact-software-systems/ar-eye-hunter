import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { describe, expect, it, type TestContext } from 'vitest';

import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { createManagedReplicaLinkEnvironment } from '@shared-test/black-box-runner/managed-api/create-managed-replica-link-environment.mts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

const MANAGED_API = resolve(import.meta.dirname, '../../shared-test/black-box-runner/managed-api');

/** A temporary directory of its own, so that what a run leaves in it can be counted. */
async function createTemporaryDirectory(context: TestContext): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'managed-replica-links-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

function runBun(temporaryDirectory: string, args: readonly string[], searchPath = process.env.PATH) {
    return spawnSync('bun', args, {
        encoding: 'utf8',
        env: { ...process.env, TMPDIR: temporaryDirectory, PATH: searchPath }
    });
}

describe('the replica link settings of the managed API processes of a run', () => {
    it('let a process start whose clock a proof set back by the lifetime of a room guest', async (context) => {
        const artifactDir = await mkdtemp(join(tmpdir(), 'managed-replica-links-'));
        const settings = createManagedReplicaLinkEnvironment(artifactDir, {})(18_080);
        context.onTestFinished(async () => {
            await rm(artifactDir, { recursive: true, force: true });
            await rm(join(settings['RALLAR_REPLICA_LINK_CA_PATH']!, '..'), { recursive: true, force: true });
        });
        const readSetting = async (name: string): Promise<string> => await readFile(settings[name]!, 'utf8');
        const tls = {
            certificate: await readSetting('RALLAR_REPLICA_LINK_CERTIFICATE_PATH'),
            privateKey: await readSetting('RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH'),
            certificateAuthority: await readSetting('RALLAR_REPLICA_LINK_CA_PATH')
        };
        const startWithClockSetBackBy = (setBackMs: number) => () =>
            createReplicaLinkCertificateIdentity({
                tls,
                advertisedAddress: settings['RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS']!,
                wallClockEpochMs: () => Date.now() - setBackMs
            });

        expect(startWithClockSetBackBy(0)).not.toThrow();
        expect(startWithClockSetBackBy(ROOM_GUEST_LIFETIME_MS)).not.toThrow();
    });

    it('leave no key behind when the certificates cannot be made', async (context) => {
        const temporaryDirectory = await createTemporaryDirectory(context);
        const bin = join(temporaryDirectory, 'bin');
        const openssl = execFileSync('/usr/bin/env', ['bash', '-c', 'type -P openssl'], { encoding: 'utf8' }).trim();
        await mkdir(bin);
        await writeFile(
            join(bin, 'openssl'),
            `#!/usr/bin/env bash\nif [[ "$1" == ca ]]; then echo 'no space left' >&2; exit 1; fi\nexec ${openssl} "$@"\n`,
            { mode: 0o755 }
        );

        const { status, stderr } = runBun(
            temporaryDirectory,
            [join(MANAGED_API, 'print-managed-replica-link-environment.mts'), temporaryDirectory, '18080'],
            `${bin}${delimiter}${process.env.PATH}`
        );

        expect([status, stderr]).toEqual([1, expect.stringContaining('no space left')]);
        expect(await readdir(join(temporaryDirectory, 'rallar-managed-replica-links'))).toEqual([]);
    });

    it('last as long as the run that starts the processes, and its keys no longer', async (context) => {
        const temporaryDirectory = await createTemporaryDirectory(context);

        const { status, stdout } = runBun(temporaryDirectory, [
            '-e',
            `import { existsSync } from 'node:fs';
            import { configureManagedReplicaLinks } from '${MANAGED_API}/create-managed-replica-link-environment.mts';
            const plan = { port: 18080, baseUrl: '', logPath: '', env: { RALLAR_DB_PUBSUB: 'postgres' } };
            const [configured] = configureManagedReplicaLinks([plan], '${temporaryDirectory}', {});
            console.log(existsSync(configured.env.RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH));`
        ]);

        expect([status, stdout]).toEqual([0, 'true\n']);
        expect(await readdir(join(temporaryDirectory, 'rallar-managed-replica-links'))).toEqual([]);
    });
});
