import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { createBuildCheckout } from './create-build-checkout.ts';
import { runOwnedTestProcess } from './owned-test-process.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const roleHelper = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-controller-role.sh');
const replicaLink = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-replica-link.sh');
const bunRuntime = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-bun-runtime.sh');
const gamesProfile = path.join(repoRoot, 'scripts/hosted-rallar/controller/rallar-games-prod-profile.sh');

describe('Hetzner api replica units', () => {
    // The replicas share one executable, so only the identifier tells their raw journal lines apart.
    it('names each replica unit in the identifier of its journal lines', async (context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-replica-units-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const checkout = await createBuildCheckout(context);

        const outcome = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                '-c',
                'set -euo pipefail; source "$1"; source "$2"; source "$3"; apply_rallar_controller_role; write_rallar_api_replica_units; rallar_api_replica_services',
                'api-replica-units',
                roleHelper,
                bunRuntime,
                replicaLink
            ],
            options: {
                env: {
                    PATH: process.env.PATH,
                    RALLAR_CONTROLLER_ROLE: 'api',
                    RALLAR_SYSTEMD_UNIT_DIR: directory,
                    RALLAR_BUILD_DIR: checkout.directory,
                    RALLAR_API_STORE_FAILURE_FILE: '/etc/rallar/api-v1.store-failure'
                }
            }
        });

        const services = outcome.stdout.trim().split('\n');
        expect(services).toEqual(['rallar-api-v1.service', 'rallar-api-v1-2.service', 'rallar-api-v1-3.service']);
        const units = await Promise.all(services.map(async (service) => await readFile(path.join(directory, service), 'utf8')));
        expect(units.map((unit) => unit.match(/^SyslogIdentifier=(.*)$/m)?.[1])).toEqual([
            'rallar-api-v1',
            'rallar-api-v1-2',
            'rallar-api-v1-3'
        ]);
        expect(units.map((unit) => unit.match(/ PORT=(\d+)/)?.[1])).toEqual(['8080', '8081', '8082']);
        // The replicas share one certificate and each listens on a port of its own, which its address names.
        const readLinkSettings = (unit: string) => unit.match(/(?<=^Environment=RALLAR_REPLICA_LINK_).*$/gm);
        expect(units.map(readLinkSettings)).toEqual(['8180', '8181', '8182'].map((port) => [
            'LISTEN_HOSTNAME=127.0.0.1',
            `LISTEN_PORT=${port}`,
            `ADVERTISED_ADDRESS=wss://127.0.0.1:${port}`,
            'CERTIFICATE_PATH=/etc/rallar-replica-link/link.crt',
            'PRIVATE_KEY_PATH=/etc/rallar-replica-link/link.key',
            'CA_PATH=/etc/rallar-replica-link/ca.crt'
        ]));
    });

    // A replica that stated no build would tell no page of the rollout, so the unit is never written without one.
    it('writes no replica unit for a checkout whose commit it cannot read', async (context) => {
        const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-replica-no-build-'));
        context.onTestFinished(() => rm(directory, { recursive: true, force: true }));

        const outcome = runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                '-c',
                'set -euo pipefail; source "$1"; source "$2"; source "$3"; apply_rallar_controller_role; write_rallar_api_replica_units',
                'api-replica-no-build',
                roleHelper,
                bunRuntime,
                replicaLink
            ],
            options: {
                env: {
                    PATH: process.env.PATH,
                    RALLAR_CONTROLLER_ROLE: 'api',
                    RALLAR_SYSTEMD_UNIT_DIR: directory,
                    RALLAR_BUILD_DIR: directory,
                    RALLAR_API_STORE_FAILURE_FILE: '/etc/rallar/api-v1.store-failure'
                }
            }
        });

        await expect(outcome).rejects.toThrow(/not a git repository/);
        expect(await readdir(directory)).toEqual([]);
    });

    // The store-failure fence keeps every replica of the shared store down, whatever the replica list names.
    it('resolves the API store-failure fence for every replica the role lists', async (context) => {
        const outcome = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: [
                '-c',
                'set -euo pipefail; source "$1"; source "$2"; source "$3"; RALLAR_API_REPLICA_SERVICES=(rallar-api-v1.service rallar-api-v1-4.service); ' +
                'for service in $(rallar_api_replica_services); do printf "%s=%s\\n" "${service}" "$(rallar_role_service_failure_file "${service}")"; done',
                'api-replica-failure-file',
                roleHelper,
                bunRuntime,
                replicaLink
            ],
            options: { env: { PATH: process.env.PATH, RALLAR_API_STORE_FAILURE_FILE: '/etc/rallar/api-v1.store-failure' } }
        });

        expect(outcome.stdout).toBe(
            'rallar-api-v1.service=/etc/rallar/api-v1.store-failure\nrallar-api-v1-4.service=/etc/rallar/api-v1.store-failure\n'
        );
    });

    // A rollback or a shorter replica list must not leave a replica running AppInbox work on a swapped checkout.
    it('disables, stops and removes every api replica unit outside the current list, idempotently', async (context) => {
        const host = await createUnitHost(context, [
            'rallar-api-v1-2.service',
            'rallar-api-v1-3.service',
            'rallar-black-box-headless-worker.service'
        ]);

        const twoReplicas = 'RALLAR_API_REPLICA_SERVICES=(rallar-api-v1.service rallar-api-v1-2.service); RALLAR_API_REPLICA_PORTS=(8080 8081);';
        await installRoleUnits(context, host, { role: 'api', settings: twoReplicas });
        await installRoleUnits(context, host, { role: 'api', settings: twoReplicas });

        expect((await readdir(host.unitDirectory)).sort()).toEqual([
            'rallar-api-v1-2.service',
            'rallar-api-v1.service',
            'rallar-black-box-headless-worker.service'
        ]);
        await expect(readFile(host.systemctlLog, 'utf8')).resolves.toBe('disable --now rallar-api-v1-3.service\ndaemon-reload\ndaemon-reload\n');
    });

    // The API host ran the control server before the control role had a host of its own.
    it.for([
        { role: 'api', disabled: ['disable --now rallar-black-box-control.service'] },
        { role: 'control', disabled: [] },
        { role: 'games', disabled: [] }
    ])('removes the control server unit from a host of the role $role: $disabled', async ({ role, disabled }, context) => {
        const host = await createUnitHost(context, ['rallar-black-box-control.service', 'rallar-black-box-headless-worker.service']);

        await installRoleUnits(context, host, { role, settings: '' });
        await installRoleUnits(context, host, { role, settings: '' });

        const systemctlCalls = (await readFile(host.systemctlLog, 'utf8')).split('\n').filter((line) => line !== '');
        expect(systemctlCalls).toEqual([...disabled, 'daemon-reload', 'daemon-reload']);
        const units = await readdir(host.unitDirectory);
        expect(units.includes('rallar-black-box-control.service')).toBe(role !== 'api');
        expect(units).toContain('rallar-black-box-headless-worker.service');
        // The api role still reads the control server's settings file and data folder: the unit is all that is deleted.
        const stagedUnits = `-rf -- ${path.join(host.unitDirectory, '.rallar-new-units')}`;
        const deleted = (await readFile(host.deletionLog, 'utf8')).split('\n').filter((line) => line !== '' && line !== stagedUnits);
        expect(deleted).toEqual(role === 'api' ? [`-f ${path.join(host.unitDirectory, 'rallar-black-box-control.service')}`] : []);
    });
});

interface UnitHost {
    readonly unitDirectory: string;
    readonly binDirectory: string;
    readonly systemctlLog: string;
    readonly deletionLog: string;
}

/** A unit directory holding the named units, beside a systemctl that only logs its arguments and an rm that logs them first. */
async function createUnitHost(context: TestContext, units: readonly string[]): Promise<UnitHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-api-unit-host-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const unitDirectory = path.join(directory, 'system');
    const binDirectory = path.join(directory, 'bin');
    await mkdir(unitDirectory);
    await mkdir(binDirectory);
    await writeFile(path.join(binDirectory, 'systemctl'), '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >>"$SYSTEMCTL_LOG"\n');
    await chmod(path.join(binDirectory, 'systemctl'), 0o755);
    await writeFile(path.join(directory, 'systemctl.log'), '');
    await writeFile(path.join(binDirectory, 'rm'), '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >>"$DELETION_LOG"\nexec /bin/rm "$@"\n');
    await chmod(path.join(binDirectory, 'rm'), 0o755);
    await writeFile(path.join(directory, 'deletion.log'), '');
    for (const unit of units) {
        await writeFile(path.join(unitDirectory, unit), '[Service]\n');
    }
    return { unitDirectory, binDirectory, systemctlLog: path.join(directory, 'systemctl.log'), deletionLog: path.join(directory, 'deletion.log') };
}

interface RoleUnits {
    readonly role: string;
    /** Bash that changes the role's lists before its units are written. */
    readonly settings: string;
}

/** Puts the role's units in place as a deploy and a rollout do. */
async function installRoleUnits(context: TestContext, host: UnitHost, { role, settings }: RoleUnits): Promise<void> {
    const checkout = await createBuildCheckout(context);
    await runOwnedTestProcess(context, {
        executable: 'bash',
        args: [
            '-c',
            `set -euo pipefail; for file in "$@"; do source "\${file}"; done; ${settings} apply_rallar_controller_role; ` +
            'install_rallar_role_units "${RALLAR_ROLE_APP_SERVICES[@]}"',
            'install-role-units',
            roleHelper,
            bunRuntime,
            replicaLink,
            gamesProfile
        ],
        options: {
            env: {
                PATH: `${host.binDirectory}:${process.env.PATH}`,
                SYSTEMCTL_LOG: host.systemctlLog,
                DELETION_LOG: host.deletionLog,
                RALLAR_CONTROLLER_ROLE: role,
                RALLAR_SYSTEMD_UNIT_DIR: host.unitDirectory,
                RALLAR_BUILD_DIR: checkout.directory,
                RALLAR_API_STORE_FAILURE_FILE: path.join(host.binDirectory, '../api.store-failure'),
                RALLAR_RELIC_STORE_FAILURE_FILE: path.join(host.binDirectory, '../relic.store-failure'),
                RALLAR_AR_EYE_STORE_FAILURE_FILE: path.join(host.binDirectory, '../ar-eye.store-failure')
            }
        }
    });
}
