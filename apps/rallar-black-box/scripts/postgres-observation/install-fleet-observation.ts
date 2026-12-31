import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { installFormationPressure, readFormationPressure } from './formation-pressure.ts';
import { installHeartbeatObservation } from './heartbeat/observe-heartbeats.ts';
import { observeApiSockets } from './observe-api-sockets.ts';
import { enableQueueObservation, installQueueObservation } from './postgres-wait-queue.ts';
import { readLivenessCapture } from './read-liveness-capture.ts';
import type { RenewalReservationMode } from './renewal-pool-reservation.ts';
import { observeTopologyHealth } from './topology-health/observe-topology-health.ts';
import { createRenewalHold } from './topology-health/renewal-hold.ts';

/** Observes one API process of the experiment, after it is certain that the process runs in a fleet made for it. */
export async function installFleetObservation(
    directory: string,
    mode: string,
    reserve: RenewalReservationMode
): Promise<void> {
    const { PORT, RALLAR_BLACK_BOX_STORAGE_DIR: storage, VITE_RALLAR_API_BASE_URL: primary } = process.env;
    if (
        !storage || !PORT || !primary || !/^http:\/\/127\.0\.0\.1:\d+$/.test(primary) ||
        process.env.RALLAR_API_BASE_URL !== 'http://127.0.0.1:' + PORT ||
        directory !== join(storage, 'api-' + PORT) || !process.env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE ||
        process.env.RALLAR_SQL_BACKEND !== 'postgres' || mode !== 'dispatch-control'
    ) {
        throw new Error('Fleet observation requires dispatch-control in one isolated local PostgreSQL fleet');
    }
    const formation = readFormationPressure(process.env);
    const heartbeatDelay = formation ? installFormationPressure(directory, storage, formation) : undefined;
    const capture = readLivenessCapture(process.env);
    installQueueObservation();
    const { connectDisposablePostgres } = await import('./connect-disposable-postgres.ts');
    const { sql } = await connectDisposablePostgres('rtc-fleet-observation');
    await sql.end();
    if (capture) {
        await installLivenessObservation(directory, storage);
        installHeartbeatObservation(directory, Number(PORT), heartbeatDelay?.wait.bind(heartbeatDelay));
    }
    enableQueueObservation(reserve);
}

async function installLivenessObservation(directory: string, storage: string): Promise<void> {
    // Resolve the same adapter instance that the API copies into its Bun.serve options.
    const api = new URL('../../../api-v1/package.json', import.meta.url);
    const { websocket } = await import(import.meta.resolve('hono/bun', api.href));
    observeApiSockets(directory, websocket);
    const { PSqlRtcTopologyDeliveryRepository } = await import(
        '../../../../packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts'
    );
    const { readApiV1Configuration } = await import('../../../api-v1/src/configuration/read-api-v1-configuration.ts');
    const configuration = await readApiV1Configuration({
        environment: process.env,
        hardwareConcurrency: navigator.hardwareConcurrency,
        readTextFile: (url) => readFile(url, 'utf8'),
        defaultsUrl: new URL('./resources/configuration/defaults-config.json', api),
        profileUrls: {
            dev: new URL('./resources/configuration/dev-config.json', api),
            prod: new URL('./resources/configuration/prod-config.json', api),
            'prod-hardened': new URL('./resources/configuration/prod-hardened-config.json', api),
            'prod-in-memory': new URL('./resources/configuration/prod-in-memory-config.json', api)
        },
        staticClientsUrl: new URL('./resources/authorised-clients.json', api)
    });
    observeTopologyHealth({
        directory,
        repository: PSqlRtcTopologyDeliveryRepository.prototype,
        heartbeatIntervalMs: configuration.topology.delivery.heartbeatIntervalMs,
        hold: createRenewalHold(directory, storage)
    });
}
