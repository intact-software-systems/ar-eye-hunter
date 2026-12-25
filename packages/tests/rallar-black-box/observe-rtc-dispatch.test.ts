import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundAdmittedDelivery } from '@shared/alm/inbound/al-inbound-admitted-delivery.ts';
import { toALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import { computeALInboundWorkEntry, decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';

import {
    createAnswerBindings,
    delayFirstAnswer,
    readAnswerDelayMode,
    verifyAnswerDelay
} from '../../../apps/rallar-black-box/scripts/postgres-observation/answer-delay.ts';
import { readLocalFleetStorage } from '../../../apps/rallar-black-box/scripts/postgres-observation/delay-group-reads.ts';
import {
    observeRtcDispatch,
    readRtcDispatchFloors
} from '../../../apps/rallar-black-box/scripts/postgres-observation/observe-rtc-dispatch.ts';
import { createInboundTestMessage } from '../shared/alm/inbound-runtime-test-fixture.ts';

function createDelivery(typeId: string, resource = 'private'): Parameters<ALInboundAdmittedDelivery['deliver']> {
    const original = createInboundTestMessage({ msgId: 'test', traceId: 'trace', durability: 'volatile' });
    const msg = { ...original, payload: { ...original.payload, typeId, resource } };
    const { entry } = computeALInboundWorkEntry({
        signsForRecipient: false,
        namespace: 'test',
        effectId: 'dispatch:sender:test',
        payload: { kind: 'dispatch-local', message: toALInboundMessageReference(msg) },
        observedAtMs: 0,
        expireAtTimestamp: 30000,
        carrier: 'ws'
    });
    return [decodeALInboundWorkEntry(entry, 'test'), {
        msg,
        source: { kind: 'trusted-server' },
        plan: planALMessageHandling(msg, { selfPeerId: 'receiver', nowMs: 100 })
    }, { recovered: false, getLeaseUntilMs: () => Number.MAX_SAFE_INTEGER }];
}

it.each(['dispatch-control', 'sustained'] as const)('records %s occupancy without blocking, changing results, or tracing unrelated traffic', async (mode) => {
    vi.useFakeTimers({ now: 1000 });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const records: string[] = [];
    const failure = new Error('private');
    let fail = false;
    const worker: Pick<ALInboundAdmittedDelivery, 'deliver'> = {
        async deliver() {
            await new Promise((resolve) => setTimeout(resolve, fail ? 80 : 20));
            if (fail) {
                throw failure;
            }
            return 'retry';
        }
    };
    const url = 'http://127.0.0.1:18160';
    const floors = readRtcDispatchFloors({ VITE_RALLAR_API_BASE_URL: url, RALLAR_BLACK_BOX_SCHEDULING_DELAY: mode }, url);
    observeRtcDispatch(worker, floors, (line) => records.push(line));
    const unrelated = worker.deliver(...createDelivery('other'));
    await vi.advanceTimersByTimeAsync(20);
    expect(await unrelated).toBe('retry');
    const first = worker.deliver(...createDelivery('rtc-signaling'));
    const heldMs = mode === 'sustained' ? 29 : 0;
    await vi.advanceTimersByTimeAsync(20 + heldMs);
    expect(await first).toBe('retry');
    expect(records).toHaveLength(1);
    expect(JSON.parse(records[0])).toMatchObject({
        component: 'rtc-signaling-dispatch',
        operation: 'deliver',
        status: 'ok',
        durationMs: 20 + heldMs,
        traceId: 'trace',
        atEpochMs: 1040 + heldMs,
        details: { ordinal: 1, senderId: 'sender', msgId: 'test', startedAtEpochMs: 1020, returnedAtEpochMs: 1040, requestedMs: heldMs ? 49 : 0, heldMs }
    });
    fail = true;
    const rejection = expect(worker.deliver(...createDelivery('rtc-signaling'))).rejects.toBe(failure);
    await vi.advanceTimersByTimeAsync(80);
    await rejection;
    expect(JSON.parse(records[1])).toMatchObject({
        status: 'error',
        durationMs: 80,
        details: { ordinal: 2, heldMs: 0, requestedMs: heldMs ? 43 : 0 }
    });
    expect(records.join('')).not.toContain('private');
});

it.each(['return', 'throw'])('preserves the worker %s when the timing sink throws', async (outcome) => {
    const failure = new Error('delivery failed');
    const worker: Pick<ALInboundAdmittedDelivery, 'deliver'> = {
        async deliver() {
            if (outcome === 'throw') {
                throw failure;
            }
            return 'retry';
        }
    };
    observeRtcDispatch(worker, [], () => {
        throw new Error('timing failed');
    });
    const delivery = worker.deliver(...createDelivery('rtc-signaling'));
    if (outcome === 'throw') {
        await expect(delivery).rejects.toBe(failure);
    }
    else {
        await expect(delivery).resolves.toBe('retry');
    }
});

it.each(
    [
        ['neither', 0, 0],
        ['server', 18000, 0],
        ['browser', 0, 14000],
        ['both', 18000, 14000]
    ] as const
)('targets one answer in %s before the measured delivery and only holds its receiving browser', async (mode, server, browser) => {
    const storage = mkdtempSync(join(tmpdir(), 'answer-delay-'));
    vi.useFakeTimers({ now: 100 });
    onTestFinished(() => {
        vi.useRealTimers();
        rmSync(storage, { recursive: true, force: true });
    });
    const records: string[] = [];
    const worker: Pick<ALInboundAdmittedDelivery, 'deliver'> = {
        async deliver() {
            return 'retry';
        }
    };
    observeRtcDispatch(worker, [], (line) => records.push(line));
    delayFirstAnswer(worker, storage, mode);
    const answer = createDelivery(
        'rtc-signaling',
        JSON.stringify({
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'sender',
            toId: 'receiver',
            sessionId: 'session',
            token: 'synthetic',
            signalType: 'Answer',
            connectionGeneration: 1,
            offerId: 'offer',
            payload: { description: { type: 'answer', sdp: 'private' }, candidate: null }
        })
    );
    const agentId = 'controller-01';
    const effectId = answer[0].effectId;
    const bindings = createAnswerBindings(storage, agentId, mode);
    await worker.deliver(...createDelivery('rtc-signaling'));
    expect(bindings.delay(effectId)).toBeNull();
    const selected = worker.deliver(...answer);
    expect(bindings.delay('other')).toBeNull();
    expect(bindings.delay(effectId)).toBe(browser);
    expect(bindings.delay(effectId)).toBeNull();
    await vi.advanceTimersByTimeAsync(server);
    expect(await selected).toBe('retry');
    expect(JSON.parse(records[1]).details.startedAtEpochMs).toBe(100 + server);
    expect(await worker.deliver(...answer)).toBe('retry');
    expect(() => bindings.held('other', browser)).toThrow();
    bindings.held(effectId, browser);
    const read = (name: string) => JSON.parse(readFileSync(join(storage, 'answer-' + name + '.json'), 'utf8'));
    expect(read('server')).toEqual({ effectId, requestedMs: server, heldMs: server });
    expect(read('browser')).toEqual({ effectId, agentId, requestedMs: browser, heldMs: browser });
});

it('refuses unknown or mixed delay modes', () => {
    onTestFinished(() => {
        vi.unstubAllEnvs();
    });
    vi.stubEnv('RALLAR_BLACK_BOX_ANSWER_DELAY', 'unknown');
    vi.stubEnv('RALLAR_BLACK_BOX_SCHEDULING_DELAY', 'dispatch-control');
    expect(() => readAnswerDelayMode()).toThrow();
    vi.stubEnv('RALLAR_BLACK_BOX_ANSWER_DELAY', 'both');
    expect(readAnswerDelayMode()).toBe('both');
    vi.stubEnv('RALLAR_BLACK_BOX_GROUP_READ_REPLAY', '1');
    expect(() => readAnswerDelayMode()).toThrow();
});

it('requires matching target, selector journal, agent, requested delay and measured exposure', async () => {
    const storage = mkdtempSync(join(tmpdir(), 'answer-proof-'));
    onTestFinished(() => rmSync(storage, { recursive: true, force: true }));
    const effectId = 'dispatch:sender:test';
    const agentId = 'controller-03';
    const write = (name: string, value: object) => writeFileSync(join(storage, 'answer-' + name + '.json'), JSON.stringify(value));
    const server = { effectId, requestedMs: 18000, heldMs: 17999 };
    const browser = { effectId, agentId, requestedMs: 0, heldMs: 0 };
    write('target', { effectId });
    write('server', server);
    write('browser', browser);
    const journal = join(storage, 'browser-claims-' + agentId + '.jsonl');
    const queued = { stage: 'queued', effectId, atEpochMs: 1, expiresAtMs: 30000 };
    writeFileSync(journal, JSON.stringify(queued));
    const verify = () => verifyAnswerDelay(storage, 'server', agentId);
    await expect(verify()).rejects.toThrow();
    const delayed = JSON.stringify(queued) + '\n' + JSON.stringify({ ...queued, stage: 'selector-delay' });
    writeFileSync(journal, delayed);
    await expect(verify()).rejects.toThrow();
    const selector = { pages: 0, newPages: 0, visits: 0 };
    writeFileSync(journal, delayed + '\n' + JSON.stringify({ ...queued, stage: 'pending-at-teardown', selector }));
    await verify();
    for (const mismatch of [{ heldMs: 17997 }, { heldMs: 19001 }, { requestedMs: 0 }, { effectId: 'other' }]) {
        write('server', { ...server, ...mismatch });
        await expect(verify()).rejects.toThrow();
    }
    write('server', server);
    for (const mismatch of [{ agentId: 'controller-01' }, { effectId: 'other' }, { heldMs: 1 }]) {
        write('browser', { ...browser, ...mismatch });
        await expect(verify()).rejects.toThrow();
    }
});

it('does not install local answer controls against a remote API', () => {
    onTestFinished(() => {
        vi.unstubAllEnvs();
    });
    const storage = join(tmpdir(), 'test-local-api');
    vi.stubEnv('RALLAR_BLACK_BOX_STORAGE_DIR', storage);
    vi.stubEnv('RALLAR_BLACK_BOX_CLOSE_EVIDENCE_DIR', join(storage, 'close-evidence'));
    vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', '1');
    vi.stubEnv('RALLAR_BLACK_BOX_API_MODE', 'postgres');
    vi.stubEnv('RALLAR_BLACK_BOX_SIGNALING_SCHEDULE', 'waves');
    const local = { spaUrl: 'http://127.0.0.1:18163', controlUrl: 'ws://127.0.0.1:18164/control', apiBaseUrl: 'http://127.0.0.1:18160' };
    expect(readLocalFleetStorage(local)).toBe(storage);
    expect(() => readLocalFleetStorage({ ...local, apiBaseUrl: 'https://api.example.test' })).toThrow();
});
