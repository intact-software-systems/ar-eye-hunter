import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { installFormationPressure, readFormationPressure } from './formation-pressure.ts';
import { installHeartbeatObservation } from './heartbeat/observe-heartbeats.ts';
import { observeApiSockets } from './observe-api-sockets.ts';
import { enableQueueObservation, installQueueObservation } from './postgres-wait-queue.ts';
import { readLivenessCapture } from './read-liveness-capture.ts';
import type { RenewalReservationMode } from './renewal-pool-reservation.ts';
import { successfulEnqueueTime } from './successful-enqueue-time.ts';
import { observeTopologyHealth } from './topology-health/observe-topology-health.ts';
import { createRenewalHold } from './topology-health/renewal-hold.ts';

export async function replayRtcSchedulingDelay(
    directory: string,
    mode: string,
    reserve: RenewalReservationMode
): Promise<void> {
    const dispatchMode = mode === 'dispatch-control' || mode === 'sustained';
    const { PORT, RALLAR_BLACK_BOX_STORAGE_DIR: storage, VITE_RALLAR_API_BASE_URL: primary } = process.env;
    if (
        !storage || !PORT || !primary || !/^http:\/\/127\.0\.0\.1:\d+$/.test(primary) ||
        process.env.RALLAR_API_BASE_URL !== 'http://127.0.0.1:' + PORT ||
        directory !== join(storage, 'api-' + PORT) || !process.env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE ||
        process.env.RALLAR_SQL_BACKEND !== 'postgres' || process.env.RALLAR_BLACK_BOX_WRITE_PRESSURE !== undefined ||
        (mode !== 'control' && mode !== 'stall' && !dispatchMode)
    ) {
        throw new Error('Scheduling treatment requires one isolated local PostgreSQL fleet');
    }
    const formation = readFormationPressure(process.env);
    const heartbeatDelay = formation ? installFormationPressure(directory, storage, formation) : undefined;
    const capture = readLivenessCapture(process.env);
    const isPrimary = PORT === new URL(primary).port;
    if (!isPrimary && mode !== 'dispatch-control') {
        return;
    }
    if (dispatchMode) {
        installQueueObservation();
    }
    const { connectDisposablePostgres } = await import('./connect-disposable-postgres.ts');
    const { sql } = await connectDisposablePostgres('rtc-scheduling-delay');
    await sql.end();
    if (capture) {
        await installLivenessObservation(directory, storage);
        installHeartbeatObservation(directory, heartbeatDelay?.wait.bind(heartbeatDelay));
    }
    if (dispatchMode) {
        enableQueueObservation(reserve);
        const { ALInboundAdmittedDelivery } = await import(
            '../../../../packages/shared/alm/inbound/al-inbound-admitted-delivery.ts'
        );
        const { observeRtcDispatch, readRtcDispatchFloors } = await import('./observe-rtc-dispatch.ts');
        const floors = readRtcDispatchFloors(process.env, process.env.RALLAR_API_BASE_URL);
        observeRtcDispatch(ALInboundAdmittedDelivery.prototype, floors, console.info);
        if (!isPrimary) {
            return;
        }
        const { delayFirstAnswer, readAnswerDelayMode } = await import('./answer-delay.ts');
        const treatment = readAnswerDelayMode();
        if (treatment) {
            delayFirstAnswer(ALInboundAdmittedDelivery.prototype, storage, treatment);
        }
        return;
    }
    replayFirstEnqueue(directory, mode);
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

function replayFirstEnqueue(directory: string, mode: 'control' | 'stall'): void {
    const signal = new Int32Array(new SharedArrayBuffer(4));
    const logger = console.info;
    let armed = true;
    // createConsoleRallarTimingSink captures this function by reference before any signaling.
    console.info = (...messages) => {
        logger(...messages);
        if (!armed || typeof messages[0] !== 'string') {
            return;
        }
        const triggerAtEpochMs = successfulEnqueueTime(messages[0]);
        if (triggerAtEpochMs === undefined) {
            return;
        }
        armed = false;
        const observedAtEpochMs = Date.now();
        console.info = logger;
        const startedAtEpochMs = Date.now();
        const lag = startedAtEpochMs - triggerAtEpochMs;
        const status = lag < 0 || lag > 100 ? 'late-trigger' : 'completed';
        const start = performance.now();
        if (status === 'completed') {
            Atomics.wait(signal, 0, 0, mode === 'stall' ? 1000 : 0);
        }
        const heldMs = status === 'completed' ? performance.now() - start : 0;
        const finishedAtEpochMs = Date.now();
        const report = {
            mode,
            status,
            triggerAtEpochMs,
            observedAtEpochMs,
            startedAtEpochMs,
            finishedAtEpochMs,
            heldMs
        };
        writeFileSync(join(directory, 'rtc-scheduling-delay.json'), JSON.stringify(report), {
            flag: 'wx',
            mode: 0o600
        });
    };
}
