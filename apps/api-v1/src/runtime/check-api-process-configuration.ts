import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';
import { readApiReplicaLinkSettings } from './read-api-replica-link-settings.ts';

export interface CheckApiProcessConfigurationInput {
    /** The server's own configuration reader, so the check refuses exactly what the start refuses. */
    readonly readConfiguration: () => Promise<Pick<ApiV1Configuration, 'replicaLink'>>;
    readonly wallClockEpochMs: () => number;
}

/**
 * Says why a server would refuse to start with this process's configuration and link certificate, or `undefined`
 * when it would not. A rollout asks before it stops the running servers. It opens no database and no port.
 */
export async function checkApiProcessConfiguration(
    input: CheckApiProcessConfigurationInput
): Promise<string | undefined> {
    try {
        const settings = readApiReplicaLinkSettings((await input.readConfiguration()).replicaLink);
        if (settings !== undefined) {
            createReplicaLinkCertificateIdentity({
                tls: settings.tls,
                advertisedAddress: settings.advertisedAddress,
                wallClockEpochMs: input.wallClockEpochMs
            });
        }
        return undefined;
    }
    catch (error) {
        return toError(error).message;
    }
}

/** The outcome as a process: exit code 1 and the reason on stderr when the configuration is refused. */
export async function runApiProcessConfigurationCheck(
    readConfiguration: CheckApiProcessConfigurationInput['readConfiguration']
): Promise<void> {
    const refusal = await checkApiProcessConfiguration({ readConfiguration, wallClockEpochMs: Date.now });
    if (refusal === undefined) {
        console.log('The configuration is accepted.');
        return;
    }
    console.error(refusal);
    process.exitCode = 1;
}
