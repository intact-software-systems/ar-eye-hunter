import { RtcTopologyDeliveryDatabaseUnreachableError } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import { Hono } from 'hono';

import defaults from '../../resources/configuration/defaults-config.json' with { type: 'json' };
import { createDefaultRallarServer } from '../../src/composition/create-default-rallar-server.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { serveApiApplication } from '../../src/runtime/serve-api-application.ts';
import { validDecodeApiV1ConfigurationInput } from '../configuration/api-v1-configuration-test-fixture.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';

/** An application that embeds the API, whose delivery fails with the named reason as soon as a request waits in it. */
const [reason, databaseClose, deadlineMs] = process.argv.slice(2);
const decoded = decodeApiV1Configuration({
    ...validDecodeApiV1ConfigurationInput(),
    defaultsSource: {
        ...defaults,
        observability: { ...defaults.observability, timingLogs: false },
        topology: {
            ...defaults.topology,
            delivery: { ...defaults.topology.delivery, heartbeatIntervalMs: 100 }
        }
    }
});
const configuration = {
    ...decoded,
    http: { ...decoded.http, hostname: '127.0.0.1', port: 0, shutdownDeadlineMs: Number(deadlineMs) }
};
const databaseLifecycle = await createApiV1TestPGliteDatabaseLifecycle();
const rallar = await createDefaultRallarServer({
    configuration,
    databaseLifecycle: {
        ...databaseLifecycle,
        close: async () => {
            await databaseLifecycle.close();
            if (databaseClose === 'fails') {
                throw new Error('The database did not close');
            }
            if (databaseClose === 'hangs') {
                await new Promise(() => undefined);
            }
        }
    }
});
const databaseLost = Promise.withResolvers<never>();
const app = new Hono();
app.get('/waits', async () => {
    if (reason === 'database-unreachable') {
        databaseLost.reject(new RtcTopologyDeliveryDatabaseUnreachableError('The database could not be reached'));
        return await new Promise<Response>(() => undefined);
    }
    await databaseLifecycle.database`
        update rtc_topology_delivery_stream set lease_expires_at = clock_timestamp() - interval '1 second'
    `;
    return await new Promise<Response>(() => undefined);
});
if (reason === 'database-unreachable') {
    // The real limit takes 30 s and more; what follows it is the subject here.
    Object.defineProperty(rallar.runtime, 'healthFailure', { value: databaseLost.promise });
}
const server = await serveApiApplication({ app, rallar, configuration });
console.log(`Listening on ${server.port}.`);
