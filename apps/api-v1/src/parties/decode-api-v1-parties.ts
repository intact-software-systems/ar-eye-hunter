import type { ApiV1Configuration, ApiV1PartiesConfiguration } from '../configuration/api-v1-configuration.ts';
import type { ApiV1ConfigurationValueDecoder } from '../configuration/decode-api-v1-configuration-values.ts';

export function decodeApiV1Parties(decoder: ApiV1ConfigurationValueDecoder): ApiV1PartiesConfiguration {
    return {
        testOffers: decoder.boolean('parties.testOffers'),
        maxInvitations: decoder.integer('parties.maxInvitations', 1, 256),
        invitationLifetimeMs: decoder.integer('parties.invitationLifetimeMs', 1000, 86400000),
        rateLimit: {
            windowMs: decoder.integer('parties.rateLimit.windowMs', 1, 3600000),
            requests: decoder.replicaLimitShare('parties.rateLimit.requests', 1, 10000)
        }
    };
}

export function collectPartyOfferIssues(
    collector: ApiV1ConfigurationValueDecoder,
    configuration: ApiV1Configuration
): void {
    if (
        configuration.parties.testOffers &&
        (configuration.profile.name !== 'dev' || !configuration.stateApi.strictReadAuthorization)
    ) {
        collector.invariant(
            'parties.testOffers',
            'unsafe-party-offers',
            'Test party offers require the dev profile and strict state reads.'
        );
    }
}
