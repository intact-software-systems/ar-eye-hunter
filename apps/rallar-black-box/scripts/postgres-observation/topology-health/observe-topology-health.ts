import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
    RtcTopologyDeliveryStreamLeaseRenewalResult,
    RtcTopologyDeliveryStreamRegistrationResult
} from '../../../../../packages/shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-contracts.ts';
import type { RtcTopologyDeliveryStreamMaintenancePort } from '../../../../../packages/shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';

interface Shutdown {
    readonly source: 'delivery' | 'replay' | 'unknown';
    readonly reason: 'lease-deadline' | 'renewal-rejected' | 'consumer-lease-lost' | 'renewal-error' | 'unknown';
}

// Both health promises reach the same reporter. Never persist exception text,
// stack frames or stream identities, even when classification fails.
function classifyShutdown(error: Error | undefined, renewalErrors: WeakSet<Error>): Shutdown {
    if (error && renewalErrors.has(error)) {
        return { source: 'delivery', reason: 'renewal-error' };
    }
    if (error && 'code' in error && error.code === 'rtc-topology-delivery-lease-lost') {
        if (error.message.startsWith('RTC topology replay consumer ')) {
            return { source: 'replay', reason: 'consumer-lease-lost' };
        }
        if (error.message.startsWith('RTC topology delivery stream ')) {
            if (error.message.endsWith(' lease ran out by the process\'s own clock without an answered renewal')) {
                return { source: 'delivery', reason: 'lease-deadline' };
            }
            if (error.message.endsWith(' lost its lease')) {
                return { source: 'delivery', reason: 'renewal-rejected' };
            }
        }
    }
    return { source: 'unknown', reason: 'unknown' };
}

export function observeTopologyHealth(
    directory: string,
    repository: Pick<RtcTopologyDeliveryStreamMaintenancePort, 'registerStream' | 'renewStreamLease'>,
    hold?: (leaseDurationMs: number) => Promise<void> | undefined
): void {
    const path = join(directory, 'topology-health.jsonl');
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
    const renewalErrors = new WeakSet<Error>();
    const log = console.error;
    console.error = (...messages) => {
        if (messages[0] === 'RTC topology delivery health failed; stopping API process:') {
            const failure = classifyShutdown(messages[1] instanceof Error ? messages[1] : undefined, renewalErrors);
            appendFileSync(path, JSON.stringify({ kind: 'shutdown', atEpochMs: Date.now(), ...failure }) + '\n');
        }
        log(...messages);
    };
    const { registerStream, renewStreamLease } = repository;
    repository.registerStream = function (input) {
        return measure('register', input.leaseDurationMs, () => registerStream.call(this, input));
    };
    repository.renewStreamLease = async function (input) {
        const reply = await measure('renew', input.leaseDurationMs, () => renewStreamLease.call(this, input));
        if (reply.status === 'renewed') {
            const pause = hold?.(input.leaseDurationMs);
            if (pause) {
                await pause;
            }
        }
        return reply;
    };

    async function measure<
        T extends RtcTopologyDeliveryStreamRegistrationResult | RtcTopologyDeliveryStreamLeaseRenewalResult,
    >(
        kind: 'register' | 'renew',
        leaseDurationMs: number,
        execute: () => Promise<T>
    ): Promise<T> {
        function record(status: string, leaseExpiresAtEpochMs?: number) {
            appendFileSync(
                path,
                JSON.stringify({ kind, atEpochMs: Date.now(), leaseDurationMs, status, leaseExpiresAtEpochMs }) + '\n'
            );
        }
        record('started');
        try {
            const reply = await execute();
            const expiry = 'stream' in reply ? reply.stream.leaseExpiresAtEpochMs : undefined;
            record(reply.status, Number.isFinite(expiry) ? expiry : undefined);
            return reply;
        }
        catch (error) {
            if (kind === 'renew' && error instanceof Error) {
                renewalErrors.add(error);
            }
            record('error');
            throw error;
        }
    }
}
