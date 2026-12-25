import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { toRecorderJsonlRow } from '../../../packages/shared-test/black-box-runner/artifacts/read-recorder-jsonl-rows.ts';
import type { ControlDistributedRunCommandLink } from '../../../packages/shared-test/rallar-bb-test/control-snapshots.ts';
import { CONTROL_ARTIFACT_OVERFLOW_ROW_KIND } from '../../../packages/shared-test/rallar-bb-test/control/control-artifact-overflow.ts';
import { RtcTeardownJournal } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/read-rtc-teardown-observations.ts';
import { computeRtcRecovery } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-rtc-recovery.ts';
import type { BrowserSocketSnapshot } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-socket-closures.ts';
import { computeTopologyHealth } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-topology-health.ts';
import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

export async function readRtcResultCoverage(
    lines: AsyncIterable<string> | Iterable<string>,
    links: readonly Pick<ControlDistributedRunCommandLink, 'agentId' | 'commandId'>[]
) {
    const pending = new Map(links.map((link) => [link.commandId, link.agentId]));
    let overflow = false;
    for await (const line of lines) {
        const row = toRecorderJsonlRow(line);
        if (row?.kind === CONTROL_ARTIFACT_OVERFLOW_ROW_KIND) {
            overflow = true;
        }
        if (
            row && typeof row.commandId === 'string' && pending.get(row.commandId) === row.agentId &&
            isApiJsonObject(row.fullResult)
        ) {
            pending.delete(row.commandId);
        }
    }
    return { missing: pending.size, overflow };
}

export async function readJournal(path: string): Promise<ApiJsonValue[]> {
    return (await readFile(path, 'utf8')).split('\n').filter(Boolean).map((line): ApiJsonValue => JSON.parse(line));
}

interface ReplacementInput {
    readonly directory: string;
    readonly events: string;
    readonly runId: string;
    readonly agents: readonly string[];
    readonly browsers: readonly BrowserSocketSnapshot[][];
    readonly firstCleanupAtEpochMs: number | null;
    readonly shutdownAtEpochMs: number | null;
}

export async function readReplacement(input: ReplacementInput) {
    const { directory, events, runId, agents, browsers, firstCleanupAtEpochMs, shutdownAtEpochMs } = input;
    const path = join(directory, 'restart.json');
    if (!existsSync(path) || firstCleanupAtEpochMs === null) {
        return null;
    }
    const marker: ApiJsonValue = JSON.parse(await readFile(path, 'utf8'));
    if (!isApiJsonObject(marker) || typeof marker.spawnAtEpochMs !== 'number') {
        throw new Error('Invalid restart marker');
    }
    const spawnAtEpochMs = marker.spawnAtEpochMs;
    const journal = new RtcTeardownJournal(runId);
    for await (const line of createInterface({ input: createReadStream(events), crlfDelay: Infinity })) {
        journal.record(line);
    }
    const health = join(directory, 'topology-health.jsonl');
    const sockets = join(directory, 'socket.jsonl');
    const records = existsSync(health) ? await readJournal(health) : [];
    const server = existsSync(sockets) ? await readJournal(sockets) : [];
    const live = (at: ApiJsonValue | undefined) =>
        typeof at === 'number' && at >= spawnAtEpochMs && at < firstCleanupAtEpochMs;
    const report = computeTopologyHealth({
        events: records.filter((row) =>
            isApiJsonObject(row) && typeof row.atEpochMs === 'number' && row.atEpochMs >= spawnAtEpochMs
        ),
        firstCleanupAtEpochMs,
        hold: null,
        pool: [],
        timings: []
    });
    // Only the replacement's health journal is read here, so omit ancillary timing metrics.
    const failure = report?.shutdown;
    return {
        spawnAtEpochMs,
        shutdown: failure
            ? { kind: failure.kind, atEpochMs: failure.atEpochMs, source: failure.source, reason: failure.reason }
            : null,
        registered: report?.registered,
        opens: server.filter((r) => isApiJsonObject(r) && r.kind === 'open' && live(r.atEpochMs)).length,
        recovery: computeRtcRecovery({
            agents: agents.map((agent, index) => ({
                sockets: browsers[index],
                observations: journal.agents.get(agent)
            })),
            shutdownAtEpochMs,
            spawnAtEpochMs,
            firstCleanupAtEpochMs
        })
    };
}
