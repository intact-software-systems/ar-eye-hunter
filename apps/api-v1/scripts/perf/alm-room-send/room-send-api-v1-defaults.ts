import apiV1Defaults from '../../../resources/configuration/defaults-config.json' with { type: 'json' };
import type { ApiV1CircuitBreakerConfiguration } from '../../../src/configuration/api-v1-configuration.ts';

/** What the cell takes from the `defaults-config.json` the API starts from. */
export interface RoomSendApiV1Defaults {
    /** The most connections the application pool of an API instance opens. */
    readonly applicationPoolMaxConnections: number;
    readonly operationTimeoutMs: number;
    /** The circuit breaker of an API instance's queue reads. */
    readonly queueResilience: ApiV1CircuitBreakerConfiguration;
}

/** The measurement uses the committed defaults independently of deployment overrides. */
export const ROOM_SEND_API_V1_DEFAULTS: RoomSendApiV1Defaults = {
    applicationPoolMaxConnections: apiV1Defaults.database.applicationPool.maxConnections,
    operationTimeoutMs: apiV1Defaults.database.operationTimeoutMs,
    queueResilience: apiV1Defaults.topology.queueResilience
};
