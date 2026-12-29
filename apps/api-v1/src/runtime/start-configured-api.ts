import { Hono } from 'hono';

import { createDefaultRallarServer } from '../composition/create-default-rallar-server.ts';
import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';
import { createDefaultApiV1DatabaseLifecycle, type ApiV1DatabaseLifecycle } from '../db/api-v1-database-lifecycle.ts';
import { installApiHttpMiddleware } from '../services/install-api-http-middleware.ts';
import { createApiTimingSink, toTimingOnSink } from '../services/timing-service.ts';
import { myServerId } from './runtime-identity.ts';
import { serveApiApplication, type ServeApiApplicationInput } from './serve-api-application.ts';

export interface ConfiguredApi extends ServeApiApplicationInput {
    readonly databaseLifecycle: ApiV1DatabaseLifecycle;
}

export async function startConfiguredApi(configuration: ApiV1Configuration, install: (api: ConfiguredApi) => void) {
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
    install({ app, rallar, configuration, databaseLifecycle });
    return serveApiApplication({ app, rallar, configuration });
}
