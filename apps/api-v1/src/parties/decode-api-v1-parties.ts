import type { ApiV1PartiesConfiguration } from '../configuration/api-v1-configuration.ts';
import type { ApiV1ConfigurationValueDecoder } from '../configuration/decode-api-v1-configuration-values.ts';

export function decodeApiV1Parties(decoder: ApiV1ConfigurationValueDecoder): ApiV1PartiesConfiguration {
    return {
        maxInvitations: decoder.integer('parties.maxInvitations', 1, 256),
        invitationLifetimeMs: decoder.integer('parties.invitationLifetimeMs', 1000, 86400000),
        rateLimit: {
            windowMs: decoder.integer('parties.rateLimit.windowMs', 1, 3600000),
            requests: decoder.replicaLimitShare('parties.rateLimit.requests', 1, 10000)
        }
    };
}
