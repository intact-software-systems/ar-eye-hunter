import { open, writeFile } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as wait } from 'node:timers/promises';
import { closeMarkerPath } from '../../../apps/rallar-black-box/scripts/headless-worker-close.ts';
import { RtcTeardownJournal } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/read-rtc-teardown-observations.ts';

interface TeardownConfirmation {
    readonly journal: string;
    readonly runId: string;
    readonly evidenceDir: string;
    readonly expectedAgents: readonly string[];
    readonly requireRelease: boolean;
    readonly signal: AbortSignal;
}

export async function stopWorkersWithRtcConfirmation(
    input: TeardownConfirmation,
    stopWorkers: () => Promise<void>
): Promise<void> {
    const done = new AbortController();
    // The exporter starts on either outcome. It must never race a worker that is still shutting down.
    const [reader, workers] = await Promise.allSettled([
        confirmRtcTeardown({ ...input, signal: AbortSignal.any([input.signal, done.signal]) }),
        Promise.resolve().then(stopWorkers).finally(() => done.abort())
    ]);
    if (workers.status === 'rejected') {
        throw workers.reason;
    }
    if (reader.status === 'rejected') {
        throw reader.reason;
    }
}

// One local reader for the whole cohort. Only newline-terminated records prove controller receipt.
export async function confirmRtcTeardown(input: TeardownConfirmation): Promise<number> {
    const pending = new Set(input.expectedAgents);
    const observations = new RtcTeardownJournal(input.runId);
    for await (const line of readControllerLines(input.journal, input.signal)) {
        if (
            !line.includes('rallar.browser.cleanup.started') && !line.includes('rallar.browser.closed') &&
            !line.includes('rallar.bb.barrier.resolved')
        ) {
            continue;
        }
        const agentId = observations.record(line);
        if (!agentId || !pending.has(agentId)) {
            continue;
        }
        const closed = observations.agents.get(agentId)?.closed;
        if (!closed || (input.requireRelease && closed !== 'after-release')) {
            continue;
        }
        await writeFile(closeMarkerPath(input.evidenceDir, agentId), '', { flag: 'wx', mode: 0o600 });
        pending.delete(agentId);
        if (pending.size === 0) {
            break;
        }
    }
    return input.expectedAgents.length - pending.size;
}

export async function* readControllerLines(path: string, signal: AbortSignal): AsyncGenerator<string> {
    const file = await open(path, 'r');
    const decoder = new StringDecoder('utf8');
    const chunk = Buffer.alloc(256 * 1024);
    let partial = '';
    try {
        while (!signal.aborted) {
            const { bytesRead } = await file.read(chunk);
            if (bytesRead === 0) {
                await wait(40);
                continue;
            }
            const rows = (partial + decoder.write(chunk.subarray(0, bytesRead))).split('\n');
            partial = rows.pop() ?? '';
            for (const row of rows) {
                yield row;
            }
        }
    }
    finally {
        await file.close();
    }
}
