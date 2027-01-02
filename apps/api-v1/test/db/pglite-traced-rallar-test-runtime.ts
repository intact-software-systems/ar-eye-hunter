import type { Hono } from 'hono';
import assert from 'node:assert/strict';
import type { DecodeApiV1ConfigurationInput } from '../../src/configuration/decode-api-v1-configuration-source.ts';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { readFreePort } from '@shared-test/read-free-port.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type {
    ConnectGroupPresenceSessionRequest,
    CreateGroupRequest,
    JoinGroupRequest
} from '@shared/api/state-types.ts';

import defaults from '../../resources/configuration/defaults-config.json' with { type: 'json' };
import type { ApiV1Runtime } from '../../src/composition/api-v1-runtime.ts';
import { createDefaultRallarServer } from '../../src/composition/create-default-rallar-server.ts';
import type { ApiV1Configuration } from '../../src/configuration/api-v1-configuration.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import {
    createDefaultApiV1DatabaseLifecycle,
    type ApiV1DatabaseLifecycle
} from '../../src/db/api-v1-database-lifecycle.ts';
import { readDatedWith } from '../../src/db/dated-database-read.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import type { ServeApiApplicationInput } from '../../src/runtime/serve-api-application.ts';
import { validDecodeApiV1ConfigurationInput } from '../configuration/api-v1-configuration-test-fixture.ts';
import {
    createTestCertificateAuthority,
    toReplicaLinkEnvironmentSource,
    writeTestTlsFiles
} from '../runtime/replica-link-test-certificates.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from './api-v1-test-pglite-database.ts';

/** The default server on an in-process app, with no listener. */
export interface TracedRallarServer extends ServeApiApplicationInput {
    readonly databaseLifecycle: ApiV1DatabaseLifecycle;
    readonly sql: PSqlSql;
    readonly stop: () => Promise<void>;
}

export interface PGliteTracedRallarServer extends TracedRallarServer {
    readonly sql: PGliteSql;
}

export interface TracedRequest {
    readonly path: string;
    readonly method: 'POST' | 'PUT';
    readonly traceId: string;
    readonly body: CreateGroupRequest | JoinGroupRequest | ConnectGroupPresenceSessionRequest;
}

export async function createPGliteTracedRallarServer(
    environmentSource: DecodeApiV1ConfigurationInput['environmentSource'] = {},
    toServerDatabase: (database: PGliteSql) => PGliteSql = (database) => database
): Promise<PGliteTracedRallarServer> {
    const server = await preparePGliteTracedRallarServer(environmentSource, toServerDatabase);
    server.rallar.mountRest(server.app);
    server.rallar.start();
    return server;
}

/** Embedders install their own handlers after shared setup and before sealing the app inbox. */
export async function preparePGliteTracedRallarServer(
    environmentSource: DecodeApiV1ConfigurationInput['environmentSource'],
    toServerDatabase: (database: PGliteSql) => PGliteSql = (database) => database,
    featureSecrets: Readonly<Record<string, string>> = {}
): Promise<PGliteTracedRallarServer> {
    const databaseLifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const { secretsSource } = validDecodeApiV1ConfigurationInput();
    const configuration = decodeTracedTestConfiguration({
        environmentSource,
        secretsSource: { ...Object(secretsSource), ...featureSecrets }
    });
    const database = toServerDatabase(databaseLifecycle.database);
    const server = await prepareTracedRallarServer(configuration, {
        ...databaseLifecycle,
        database,
        readDated: (read) => readDatedWith(database, read)
    });
    return { ...server, sql: databaseLifecycle.database };
}

/** The same server on the PostgreSQL that `DATABASE_URL` names when `RALLAR_POSTGRES_INTEGRATION=1`, else on PGlite. */
export async function prepareIntegrationRallarServer(
    environmentSource: DecodeApiV1ConfigurationInput['environmentSource'] & object
): Promise<TracedRallarServer> {
    if (process.env['RALLAR_POSTGRES_INTEGRATION'] !== '1') {
        return await preparePGliteTracedRallarServer(environmentSource);
    }
    const { secretsSource } = validDecodeApiV1ConfigurationInput();
    const authority = createTestCertificateAuthority();
    const linkFiles = writeTestTlsFiles(authority.issue(['127.0.0.1']));
    authority.remove();
    try {
        const configuration = decodeTracedTestConfiguration({
            environmentSource: {
                ...toReplicaLinkEnvironmentSource(linkFiles, readFreePort()),
                ...environmentSource,
                database: { mode: 'postgres', schemaInitialization: 'disabled', pubSub: 'postgres' }
            },
            secretsSource: { ...Object(secretsSource), databaseUrl: process.env['DATABASE_URL'] }
        });
        const databaseLifecycle = await createDefaultApiV1DatabaseLifecycle({
            database: configuration.database,
            pgliteEvidence: configuration.blackBox.pgliteEvidence,
            statementCensus: undefined
        });
        return await prepareTracedRallarServer(configuration, databaseLifecycle);
    }
    finally {
        // The server read them when it was composed.
        linkFiles.remove();
    }
}

function decodeTracedTestConfiguration(
    sources: Partial<Pick<DecodeApiV1ConfigurationInput, 'environmentSource' | 'secretsSource'>>
): ApiV1Configuration {
    return decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        ...sources,
        defaultsSource: { ...defaults, observability: { ...defaults.observability, timingLogs: false } }
    });
}

async function prepareTracedRallarServer(
    configuration: ApiV1Configuration,
    databaseLifecycle: ApiV1DatabaseLifecycle
): Promise<TracedRallarServer> {
    const engineStopped = Promise.withResolvers<void>();
    const rallar = await createDefaultRallarServer({
        configuration,
        databaseLifecycle: {
            ...databaseLifecycle,
            close: async () => {
                await engineStopped.promise;
                await databaseLifecycle.close();
            }
        }
    });
    const app = createTracedApiTestApp();
    rallar.installSystemTopics();
    rallar.installWebSocketLifecycle();
    await rallar.runtime.readiness;
    return {
        rallar,
        sql: databaseLifecycle.database,
        configuration,
        databaseLifecycle,
        app,
        stop: async () => {
            await rallar.runtime.wsQBoxServerService.dispose();
            const stoppingBackground = rallar.runtime.backgroundTasks.stop();
            await rallar.runtime.qboxEngine.stop();
            engineStopped.resolve();
            await stoppingBackground;
        }
    };
}

export async function issueTracedTestSession(runtime: ApiV1Runtime, clientId: string): Promise<AuthSession> {
    const issued = await runtime.appAuthInboxService.issueSession({
        requestId: `traced-test-session-${clientId}`,
        traceId: `trace-test-session-${clientId}`,
        clientId,
        username: clientId,
        authority: { kind: 'static-client', clientId, normalizedUsername: clientId },
        ttlMs: 3_600_000
    });
    assert.ok(issued.right, `the auth AppInbox issues the ${clientId} session`);
    return issued.right;
}

export async function writeTracedRequest(app: Hono, session: AuthSession, request: TracedRequest): Promise<void> {
    const response = await app.request(request.path, {
        method: request.method,
        headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${session.accessToken}`,
            'x-client-id': session.clientId,
            'x-request-id': request.traceId
        },
        body: JSON.stringify(request.body)
    });
    const body = await response.text();
    assert.ok(response.ok, `${request.method} ${request.path} answered ${response.status}: ${body}`);
}
