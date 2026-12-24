import type { ApiV1ReplicaLinkConfiguration } from '../../configuration/api-v1-configuration.ts';
import type { ApiV1ConfigurationValueDecoder } from '../../configuration/decode-api-v1-configuration-values.ts';

const SETTING_PATHS = [
    'replicaLink.listenHostname',
    'replicaLink.listenPort',
    'replicaLink.advertisedAddress',
    'replicaLink.certificatePath',
    'replicaLink.privateKeyPath',
    'replicaLink.certificateAuthorityPath'
] as const;
const MAX_PORT = 65_535;

/**
 * None of the six settings leaves the links off. Any of them asks for the links, and then each one missing is an
 * issue of its own: a process must not start half a link, and never one without its certificate.
 */
export function decodeApiV1ReplicaLink(decoder: ApiV1ConfigurationValueDecoder): ApiV1ReplicaLinkConfiguration {
    const given = SETTING_PATHS.filter((path) => decoder.hasValue(path));
    if (given.length === 0) {
        return { mode: 'disabled' };
    }
    for (const path of SETTING_PATHS.filter((candidate) => !given.includes(candidate))) {
        decoder.invariant(path, 'incomplete-replica-link', 'Replica links need all six of their settings, or none.');
    }
    if (given.length < SETTING_PATHS.length) {
        return { mode: 'disabled' };
    }
    const advertisedAddress = decoder.nonEmptyString('replicaLink.advertisedAddress');
    if (!URL.canParse(advertisedAddress) || new URL(advertisedAddress).protocol !== 'wss:') {
        decoder.invariant(
            'replicaLink.advertisedAddress',
            'replica-link-address-not-wss',
            'The advertised replica link address must be a wss: URL.'
        );
    }
    return {
        mode: 'mutual-tls',
        listenHostname: decoder.nonEmptyString('replicaLink.listenHostname'),
        listenPort: decoder.integer('replicaLink.listenPort', 1, MAX_PORT),
        advertisedAddress,
        certificatePath: decoder.nonEmptyString('replicaLink.certificatePath'),
        privateKeyPath: decoder.nonEmptyString('replicaLink.privateKeyPath'),
        certificateAuthorityPath: decoder.nonEmptyString('replicaLink.certificateAuthorityPath')
    };
}
