import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

import { DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS } from '@shared-server/rallar-system/client-state/connection-holder/start-lost-ws-connection-holder-reconciliation.ts';
import { WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';

import { readApiV1Configuration } from '../../../../apps/api-v1/src/configuration/read-api-v1-configuration.ts';
import { toApiV1PostgresClient } from '../../../../apps/api-v1/src/db/api-v1-database-lifecycle.ts';
import { runManagedClusterProof } from '../cluster-proofs/run-managed-cluster-proof.mts';
import type { ReconnectDelayCase, ReconnectDelayConstants } from './compute-reconnect-delay-record.ts';
import { RECONNECT_DELAY_DATABASE_POLL_INTERVAL_MS } from './reconnect-delay-database-poll.mts';
import { runReconnectDelayScenario } from './reconnect-delay-scenario.mts';
import { runReconnectDelayStallScenario } from './reconnect-delay-stall-scenario.mts';

/** Index 0 issues tickets, 1 is the old owner, 2 the replica the session reconnects to. Every process runs queue workers. */
const OLD_INDEX = 1;
const PRELOAD = fileURLToPath(new URL('./reconnect-delay-preload.mts', import.meta.url));

/**
 * One run of one case on three API processes and a fresh migrated database, with the API's configured constants.
 * Writes the run's record to its artifact directory, to `RECONNECT_DELAY_OUT` when that names a file, and to stdout.
 */
export async function runReconnectDelayMeasurement(reconnectCase: ReconnectDelayCase): Promise<void> {
    let line = '';
    await runManagedClusterProof({
        applicationNamePrefix: `reconnect-delay-${reconnectCase}`,
        processEnvironment: ({ index, port, artifactDir }) => ({
            RALLAR_API_QUEUE_WORKERS: 'enabled',
            BUN_OPTIONS: '--preload=' + PRELOAD,
            RALLAR_RECONNECT_DELAY_EVENTS_FILE: toEventsFile(artifactDir, port),
            ...(index === OLD_INDEX ? { RALLAR_RECONNECT_DELAY_HOLD_FILE: join(artifactDir, 'hold-renewal') } : {})
        }),
        runScenario: async ({ plans, controls, databaseUrl, artifactDir }) => {
            const [ticketing, old, replacement] = plans;
            if (ticketing === undefined || old === undefined || replacement === undefined) {
                throw new Error('The reconnect delay measurement needs three API processes');
            }
            const constants = await readReconnectDelayConstants(old.env);
            const faultOffsetTargetMs = readFaultOffsetTargetMs(reconnectCase, constants);
            const client = toApiV1PostgresClient(postgres(databaseUrl, { max: 1 }), undefined);
            try {
                const record = await runReconnectDelayScenario({
                    case: reconnectCase,
                    runId: basename(artifactDir),
                    constants,
                    faultOffsetTargetMs,
                    ticketing,
                    old,
                    replacement,
                    controls,
                    sql: client,
                    holdFile: join(artifactDir, 'hold-renewal'),
                    oldProcessEventsFile: toEventsFile(artifactDir, old.port)
                });
                line = JSON.stringify(record);
                await writeFile(
                    join(artifactDir, `reconnect-delay-${reconnectCase}.json`),
                    JSON.stringify(record, null, 2)
                );
            }
            finally {
                await client.end();
            }
        }
    });
    await writeReconnectDelayLine(line);
}

/** `RECONNECT_DELAY_FAULT_OFFSET_MS`, gone only: the kill's offset after an answered renewal, below one heartbeat. */
function readFaultOffsetTargetMs(reconnectCase: ReconnectDelayCase, constants: ReconnectDelayConstants): number | null {
    const raw = process.env.RECONNECT_DELAY_FAULT_OFFSET_MS;
    if (raw === undefined || raw.length === 0) {
        return null;
    }
    const offsetMs = Number(raw);
    if (reconnectCase !== 'gone' || !Number.isFinite(offsetMs) || offsetMs < 0) {
        throw new Error(`RECONNECT_DELAY_FAULT_OFFSET_MS must be a non-negative number for gone, not ${raw}`);
    }
    if (offsetMs >= constants.heartbeatIntervalMs) {
        throw new Error(
            `RECONNECT_DELAY_FAULT_OFFSET_MS must be below the ${constants.heartbeatIntervalMs} ms heartbeat`
        );
    }
    return offsetMs;
}

/**
 * One database stall of `RECONNECT_DELAY_STALL_MS` on three healthy API processes, made by `docker pause` of the
 * container `RECONNECT_DELAY_STALL_CONTAINER` that serves the run's database. Writes the record as the cases do.
 */
export async function runReconnectDelayStallMeasurement(): Promise<void> {
    const container = process.env.RECONNECT_DELAY_STALL_CONTAINER ?? '';
    const stallMs = Number(process.env.RECONNECT_DELAY_STALL_MS);
    if (container.length === 0 || !Number.isFinite(stallMs) || stallMs <= 0) {
        throw new Error('The stall needs RECONNECT_DELAY_STALL_CONTAINER and a positive RECONNECT_DELAY_STALL_MS');
    }
    let line = '';
    await runManagedClusterProof({
        applicationNamePrefix: 'reconnect-delay-stall',
        processEnvironment: ({ port, artifactDir }) => ({
            RALLAR_API_QUEUE_WORKERS: 'enabled',
            BUN_OPTIONS: '--preload=' + PRELOAD,
            RALLAR_RECONNECT_DELAY_EVENTS_FILE: toEventsFile(artifactDir, port)
        }),
        runScenario: async ({ plans, artifactDir }) => {
            const [first] = plans;
            if (first === undefined) {
                throw new Error('The stall measurement needs its API processes');
            }
            const record = await runReconnectDelayStallScenario({
                runId: basename(artifactDir),
                constants: await readReconnectDelayConstants(first.env),
                plans,
                container,
                stallMs,
                toEventsFile: (port) => toEventsFile(artifactDir, port)
            });
            line = JSON.stringify(record);
            await writeFile(join(artifactDir, 'reconnect-delay-stall.json'), JSON.stringify(record, null, 2));
        }
    });
    await writeReconnectDelayLine(line);
}

async function writeReconnectDelayLine(line: string): Promise<void> {
    const out = process.env.RECONNECT_DELAY_OUT;
    if (out !== undefined && out.length > 0) {
        await appendFile(out, line + '\n', { mode: 0o600 });
    }
    console.log(line);
}

function toEventsFile(artifactDir: string, port: number): string {
    return join(artifactDir, `process-events-${port}.jsonl`);
}

/** The lease and heartbeat as the old process reads its configuration, the margin and poll from their owners. */
async function readReconnectDelayConstants(environment: Record<string, string>): Promise<ReconnectDelayConstants> {
    const api = new URL('../../../../apps/api-v1/', import.meta.url);
    const configuration = await readApiV1Configuration({
        environment,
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
    return {
        heartbeatIntervalMs: configuration.topology.delivery.heartbeatIntervalMs,
        leaseDurationMs: configuration.topology.delivery.leaseDurationMs,
        lapseMarginMs: WS_CONNECTION_HOLDER_LAPSE_MARGIN_MS,
        survivorPollIntervalMs: DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS,
        databasePollIntervalMs: RECONNECT_DELAY_DATABASE_POLL_INTERVAL_MS
    };
}
