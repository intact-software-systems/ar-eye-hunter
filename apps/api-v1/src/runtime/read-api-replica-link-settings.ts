import { readFileSync } from 'node:fs';

import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';
import type { ApiReplicaLinkSettings } from './start-api-replica-links.ts';

/** Reads the link's certificate, key and authority once, at composition: a missing file stops the start. */
export function readApiReplicaLinkSettings(
    configuration: ApiV1Configuration['replicaLink']
): ApiReplicaLinkSettings | undefined {
    if (configuration.mode === 'disabled') {
        return undefined;
    }
    return {
        listenHostname: configuration.listenHostname,
        listenPort: configuration.listenPort,
        advertisedAddress: configuration.advertisedAddress,
        tls: {
            certificate: readFileSync(configuration.certificatePath, 'utf8'),
            privateKey: readFileSync(configuration.privateKeyPath, 'utf8'),
            certificateAuthority: readFileSync(configuration.certificateAuthorityPath, 'utf8')
        }
    };
}
