import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { createManagedReplicaLinkEnvironment } from '@shared-test/black-box-runner/managed-api/create-managed-replica-link-environment.mts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';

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
});
