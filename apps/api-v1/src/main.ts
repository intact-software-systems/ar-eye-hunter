import { Hono } from 'hono';
import { readFile } from 'node:fs/promises';

import { createDefaultRallarServer } from './composition/create-default-rallar-server.ts';
import { readApiV1Configuration } from './configuration/read-api-v1-configuration.ts';
import { reportApiV1Configuration } from './configuration/report-api-v1-configuration.ts';
import { createDefaultApiV1DatabaseLifecycle, type ApiV1DatabaseLifecycle } from './db/api-v1-database-lifecycle.ts';
import { startExperimentRtcSignalLink } from './db/experiment-rtc-signal-link.ts';
import { myServerId } from './runtime/runtime-identity.ts';
import { serveApiApplication } from './runtime/serve-api-application.ts';
import { installApiHttpMiddleware } from './services/install-api-http-middleware.ts';
import { createApiTimingSink, toTimingOnSink } from './services/timing-service.ts';

const configuration = await readApiV1Configuration({
    environment: process.env,
    hardwareConcurrency: navigator.hardwareConcurrency,
    readTextFile: (url) => readFile(url, 'utf8'),
    defaultsUrl: new URL('../resources/configuration/defaults-config.json', import.meta.url),
    profileUrls: {
        dev: new URL('../resources/configuration/dev-config.json', import.meta.url),
        prod: new URL('../resources/configuration/prod-config.json', import.meta.url),
        'prod-hardened': new URL('../resources/configuration/prod-hardened-config.json', import.meta.url),
        'prod-in-memory': new URL('../resources/configuration/prod-in-memory-config.json', import.meta.url)
    },
    staticClientsUrl: new URL('../resources/authorised-clients.json', import.meta.url)
});
reportApiV1Configuration(configuration, console);
const timing = createApiTimingSink(configuration.observability);
const databaseLifecycle = withExperimentRtcSignalLink(
    await createDefaultApiV1DatabaseLifecycle({
        database: configuration.database,
        pgliteEvidence: configuration.blackBox.pgliteEvidence,
        statementCensus: configuration.observability.timingLogs ? { timing, serviceId: myServerId } : undefined
    })
);
const rallar = await createDefaultRallarServer({
    configuration,
    databaseLifecycle
});
const app: Hono = new Hono();
installApiHttpMiddleware(app, {
    http: configuration.http,
    stateApi: configuration.stateApi,
    timing: toTimingOnSink(configuration.observability, timing)
});

await serveApiApplication({ app, rallar, configuration });
console.log(`Server started on port ${configuration.http.port}. http://localhost:${configuration.http.port}/api/docs`);

/** EXPERIMENT, NEVER MERGE: each process's link listens at its HTTP port + 1000; the variable lists all three. */
function withExperimentRtcSignalLink(lifecycle: ApiV1DatabaseLifecycle): ApiV1DatabaseLifecycle {
    const ports = process.env.RALLAR_EXPERIMENT_RTC_SIGNAL_LINK_PORTS;
    if (ports === undefined || lifecycle.notification === null) {
        return lifecycle;
    }
    const link = startExperimentRtcSignalLink({
        notification: lifecycle.notification,
        listenPort: configuration.http.port + 1000,
        peerPorts: ports.split(',').map(Number)
    });
    void link.connected.then(() => console.log('Experiment RTC signal link connected to every peer.'));
    return {
        ...lifecycle,
        notification: link.notification,
        close: async () => {
            await link.stop();
            await lifecycle.close();
        }
    };
}
