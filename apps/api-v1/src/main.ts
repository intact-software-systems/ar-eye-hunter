import { Hono } from 'hono';

import { createDefaultRallarServer } from './composition/create-default-rallar-server.ts';
import { createApiV1ProcessConfigurationInput } from './configuration/create-api-v1-process-configuration-input.ts';
import { readApiV1Configuration } from './configuration/read-api-v1-configuration.ts';
import { reportApiV1Configuration } from './configuration/report-api-v1-configuration.ts';
import { createDefaultApiV1DatabaseLifecycle } from './db/api-v1-database-lifecycle.ts';
import { myServerId } from './runtime/runtime-identity.ts';
import { serveApiApplication } from './runtime/serve-api-application.ts';
import { installApiHttpMiddleware } from './services/install-api-http-middleware.ts';
import { createApiTimingSink, toTimingOnSink } from './services/timing-service.ts';

const configuration = await readApiV1Configuration(createApiV1ProcessConfigurationInput());
reportApiV1Configuration(configuration, console);
const timing = createApiTimingSink(configuration.observability);
const databaseLifecycle = await createDefaultApiV1DatabaseLifecycle({
    database: configuration.database,
    pgliteEvidence: configuration.blackBox.pgliteEvidence,
    statementCensus: configuration.observability.timingLogs ? { timing, serviceId: myServerId } : undefined
});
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
