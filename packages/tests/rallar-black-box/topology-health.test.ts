import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
    bindRenewalQuery,
    observeTopologyHealth
} from '../../../apps/rallar-black-box/scripts/postgres-observation/topology-health/observe-topology-health.ts';
import {
    RtcTopologyDeliveryLeaseLostError,
    RtcTopologyDeliveryStreamService,
    type RtcTopologyDeliveryStreamMaintenancePort
} from '../../shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';

const stopping = 'RTC topology delivery health failed; stopping API process:';
const input = { streamId: 'private', leaseDurationMs: 30000 };
const stream = { streamId: 'private', headSequence: 1, retainedFromSequence: 1, leaseExpiresAtEpochMs: 35555 };

it('distinguishes returned database renewal from delayed acknowledgment and retains only safe shutdown causes', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'lease-'));
    const original = console.error;
    const errors: string[] = [];
    console.error = (message) => errors.push(message);
    onTestFinished(() => {
        console.error = original;
        rmSync(directory, { recursive: true, force: true });
    });
    const repo: Parameters<typeof observeTopologyHealth>[0]['repository'] = {
        async registerStream() {
            return { status: 'registered', stream };
        },
        async renewStreamLease() {
            return { status: 'renewed', stream };
        }
    };
    const pause = Promise.withResolvers<void>();
    const text = () => readFileSync(join(directory, 'topology-health.jsonl'), 'utf8');
    observeTopologyHealth({ directory, repository: repo, heartbeatIntervalMs: 9876, hold: () => pause.promise });
    await repo.registerStream(input);
    let returned = false;
    const renewal = repo.renewStreamLease(input).then((value) => {
        returned = true;
        return value;
    });
    await vi.waitFor(() => expect(text()).toContain('"renewed"'));
    expect(returned).toBe(false);
    console.error('private');
    console.error(
        stopping,
        new RtcTopologyDeliveryLeaseLostError('RTC topology delivery stream private lease ran out by the process\'s own clock without an answered renewal')
    );
    console.error(stopping, new RtcTopologyDeliveryLeaseLostError('RTC topology replay consumer private is absent or lease-lost'));
    console.error(stopping, new Error('private lost its lease'));
    expect(errors).toEqual(['private', stopping, stopping, stopping]);
    expect(text()).not.toContain('private');
    expect(text().trim().split('\n').map((line) => JSON.parse(line))).toMatchObject([
        { kind: 'register', status: 'started', leaseDurationMs: 30000 },
        { kind: 'register', status: 'registered', leaseExpiresAtEpochMs: 35555 },
        { kind: 'renew', status: 'started', heartbeatIntervalMs: 9876 },
        { kind: 'renew', status: 'renewed', leaseExpiresAtEpochMs: 35555 },
        { kind: 'shutdown', source: 'delivery', reason: 'lease-deadline' },
        { kind: 'shutdown', source: 'replay', reason: 'consumer-lease-lost' },
        { kind: 'shutdown', source: 'unknown', reason: 'unknown' }
    ]);
    pause.resolve();
    expect(await renewal).toEqual({ status: 'renewed', stream });
});

it.for(['lease-deadline', 'renewal-rejected', 'renewal-error'])(
    'traces a real delivery service %s through shutdown reporting',
    async (reason, { onTestFinished }) => {
        const directory = mkdtempSync(join(tmpdir(), 'lease-service-'));
        const original = console.error;
        console.error = () => {};
        vi.useFakeTimers({ now: 0 });
        onTestFinished(() => {
            vi.useRealTimers();
            console.error = original;
            rmSync(directory, { recursive: true, force: true });
        });
        const repo: RtcTopologyDeliveryStreamMaintenancePort = {
            async registerStream() {
                return { status: 'registered', stream };
            },
            async renewStreamLease() {
                if (reason === 'renewal-error') {
                    throw new Error('private');
                }
                if (reason === 'renewal-rejected') {
                    return { status: 'lease-lost' };
                }
                return { status: 'renewed', stream };
            },
            async compactExpiredEntries() {
                throw new Error('unexpected compaction');
            },
            async retireExpiredConsumerCursors() {
                throw new Error('unexpected retirement');
            },
            async retireEmptyStreams() {
                throw new Error('unexpected retirement');
            }
        };
        observeTopologyHealth({
            directory,
            repository: repo,
            heartbeatIntervalMs: 10000,
            hold: () => new Promise<void>((resolve) => setTimeout(resolve, 31000))
        });
        const service = new RtcTopologyDeliveryStreamService({
            streamId: '00000000-0000-4000-8000-000000000001',
            repository: repo,
            onHealthFailure: (error) => console.error(stopping, error),
            policy: {
                heartbeatIntervalMs: 10000,
                leaseDurationMs: 30000,
                compactionIntervalMs: 60000,
                compactionPageSize: 1,
                consumerRetentionMs: 30000,
                streamRetirement: {
                    retireAfterLapseMs: 3000,
                    holderRetentionCapMs: 7000,
                    holdingRows: { namespace: 'held', keyPrefixBeforeStreamId: 'held=', keyPrefixAfterStreamId: '/', keyPrefixEndAfterStreamId: '0' }
                }
            }
        });
        await service.start();
        await vi.advanceTimersByTimeAsync(42000);
        const text = readFileSync(join(directory, 'topology-health.jsonl'), 'utf8');
        expect(text).not.toContain('private');
        const shutdowns = text.trim().split('\n').map((line) => JSON.parse(line)).filter((row) => row.kind === 'shutdown');
        expect(shutdowns).toEqual([{ kind: 'shutdown', source: 'delivery', reason, atEpochMs: reason === 'lease-deadline' ? 30000 : 10000 }]);
    }
);

it('attributes only the single renewal query across concurrent completion contexts', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'lease-query-'));
    const original = console.error;
    onTestFinished(() => {
        console.error = original;
        rmSync(directory, { recursive: true, force: true });
    });
    const complete = Promise.withResolvers<void>();
    const captures: ReturnType<typeof bindRenewalQuery>[] = [];
    const repository: Parameters<typeof observeTopologyHealth>[0]['repository'] = {
        async registerStream() {
            return { status: 'registered', stream };
        },
        async renewStreamLease() {
            bindRenewalQuery()?.({ poolMax: null, reserved: null, assignmentMs: null, waiting: null, queryPreSendMs: 1, queryResponseMs: 1, queryCompletionMs: 1 });
            captures.push(bindRenewalQuery());
            if (captures.length === 2) {
                captures.push(bindRenewalQuery());
            }
            await complete.promise;
            return { status: 'renewed', stream };
        }
    };
    observeTopologyHealth({ directory, repository, heartbeatIntervalMs: 10000 });
    const first = repository.renewStreamLease(input);
    const second = repository.renewStreamLease(input);
    expect(bindRenewalQuery()).toBeUndefined();
    for (const [index, finish] of captures.entries()) {
        finish?.({
            poolMax: 5,
            reserved: false,
            assignmentMs: null,
            waiting: 375,
            queryPreSendMs: index + 2,
            queryResponseMs: 6,
            queryCompletionMs: 4
        }, 627);
    }
    complete.resolve();
    await Promise.all([first, second]);
    const lines = readFileSync(join(directory, 'topology-health.jsonl'), 'utf8').trim().split('\n');
    const rows = lines.map((line) => JSON.parse(line)).filter((row) => row.status === 'renewed');
    expect(rows[0]).toMatchObject({
        poolMax: 5,
        reserved: false,
        assignmentMs: 627,
        waiting: 375,
        queryPreSendMs: 629,
        queryResponseMs: 6,
        queryCompletionMs: 4
    });
    expect(rows[1]).not.toHaveProperty('queryPreSendMs');
});
