import { isApiJsonObject, type ApiJsonValue } from '../../../../shared/api/api-json-value.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isNonEmptyText, isOneOf } from '../artifact-json-value-guards.ts';
import type { BrowserSample } from './decode-browser-sample.ts';
import type { Message } from './join-rtc-api-timing.ts';

interface Attempt {
    readonly descriptionAtEpochMs: number;
    readonly startedAtEpochMs: number | null;
    readonly establishedAtEpochMs: number | null;
    readonly timedOutAtEpochMs: number | null;
    readonly removalDisposition: 'original-removed' | 'original-no-longer-current' | null;
    readonly retiringAtEpochMs: number | null;
}

export interface AnswerTiming {
    readonly generation: number;
    readonly submittedAtEpochMs: number;
    readonly receivedAtEpochMs: number | null;
    readonly transportMs: number | null;
    readonly answerer: Attempt | null;
    readonly offerer: Attempt | null;
    readonly receiptMinusAnswererTimeoutMs: number | null;
    readonly receiptMinusAnswererRetirementMs: number | null;
    readonly applicationMinusAnswererRetirementMs: number | null;
    readonly receiptToApplicationMs: number | null;
}

export class RtcAnswerTiming {
    private readonly lifetime = new Map<string, BrowserSample[]>();

    record(sample: BrowserSample): void {
        const { data } = sample;
        const { kind, service } = data;
        const snapshot = kind === 'service-peer-observation' && isApiJsonObject(service)
            ? service.native
            : kind === 'native-lifetime' && data.action === 'retiring'
            ? data.native
            : undefined;
        const key = isApiJsonObject(snapshot) ? nativeLifetimeKey(sample, snapshot.identity) : null;
        if (!key) {
            return;
        }
        const samples = this.lifetime.get(key) ?? [];
        samples.push(sample);
        this.lifetime.set(key, samples);
    }

    // Deltas between browsers compare recorded wall clocks. Only co-clocked runs establish ordering.
    measure(message: Message, descriptions: readonly BrowserSample[]): AnswerTiming | null {
        const submission = unique(message.transport.filter((row) => row.stage === 'submission'));
        const receipts = message.transport.filter((row) => row.stage === 'receipt');
        if (
            !submission || submission.generation === undefined || receipts.length > 1 ||
            message.transport.some((row) => row.generation !== submission.generation)
        ) {
            return null;
        }
        const received = unique(receipts)?.atEpochMs ?? null;
        const answerer = this.attempt(
            answerDescription(descriptions, 'Offer'),
            submission.atEpochMs
        );
        const offerer = received === null
            ? null
            : this.attempt(answerDescription(descriptions, 'Answer'), received);
        return {
            generation: submission.generation,
            submittedAtEpochMs: submission.atEpochMs,
            receivedAtEpochMs: received,
            transportMs: difference(received, submission.atEpochMs),
            answerer,
            offerer,
            receiptMinusAnswererTimeoutMs: difference(received, answerer?.timedOutAtEpochMs),
            receiptMinusAnswererRetirementMs: difference(received, answerer?.retiringAtEpochMs),
            applicationMinusAnswererRetirementMs: difference(
                offerer?.descriptionAtEpochMs ?? null,
                answerer?.retiringAtEpochMs
            ),
            receiptToApplicationMs: difference(offerer?.descriptionAtEpochMs ?? null, received)
        };
    }

    private attempt(description: BrowserSample | null, transportAtEpochMs: number): Attempt | null {
        if (!description) {
            return null;
        }
        const { data, atEpochMs } = description;
        if (data.signalType === 'Offer' ? atEpochMs > transportAtEpochMs : atEpochMs < transportAtEpochMs) {
            return null;
        }
        const key = nativeLifetimeKey(description, data.nativeIdentity);
        if (!key || data.capturedPeerConnection !== true || data.currentPeerConnection !== true) {
            return null;
        }
        const samples = this.lifetime.get(key) ?? [];
        const retirements = samples.filter((sample) => sample.data.kind === 'native-lifetime');
        const services = samples.filter((sample) => sample.data.kind === 'service-peer-observation').map((sample) =>
            sample.data.service
        ).filter(isApiJsonObject);
        const setups = new Set<string>();
        const starts = new Set<number>();
        for (const service of services) {
            const id = observedId(service.setupId);
            const setup = service.setup;
            if (
                !id || service.peerId !== data.peerSessionId || !isApiJsonObject(setup) ||
                setup.peerId !== service.peerId || !isNonnegativeInteger(setup.startedAtEpochMs) ||
                setup.startedAtEpochMs > atEpochMs
            ) {
                return null;
            }
            setups.add(id);
            starts.add(setup.startedAtEpochMs);
        }
        if (setups.size > 1 || starts.size > 1) {
            return null;
        }
        const timeout = unique(services.filter((service) => service.stage === 'establishment-timeout'));
        const established = unique(services.filter((service) => service.stage === 'setup-established'))?.setup;
        const disposition = timeout?.removalDisposition;
        const timedOut = timeout?.watchTimedOutAtEpochMs;
        const start = timeout?.watchStartedAtEpochMs;
        const validTimeout = isNonnegativeInteger(start) && isNonnegativeInteger(timedOut) && start <= timedOut &&
            isOneOf(disposition, ['original-removed', 'original-no-longer-current'] as const);
        return {
            descriptionAtEpochMs: atEpochMs,
            startedAtEpochMs: unique([...starts]),
            establishedAtEpochMs: isApiJsonObject(established) && isNonnegativeInteger(established.establishedAtEpochMs)
                ? established.establishedAtEpochMs
                : null,
            timedOutAtEpochMs: validTimeout ? timedOut : null,
            removalDisposition: validTimeout ? disposition : null,
            retiringAtEpochMs: unique(retirements)?.atEpochMs ?? null
        };
    }
}

export function answerDescription(
    descriptions: readonly BrowserSample[],
    signalType: 'Offer' | 'Answer'
): BrowserSample | null {
    return unique(descriptions.filter(({ data }) => data.signalType === signalType));
}

export function nativeLifetimeKey({ agentId, data }: BrowserSample, identity: ApiJsonValue | undefined): string | null {
    const connection = connectionId(identity);
    return connection ? JSON.stringify([agentId, data.localSessionId, data.peerSessionId, connection]) : null;
}

export function connectionId(identity: ApiJsonValue | undefined): string | null {
    if (
        !isApiJsonObject(identity) || !isApiJsonObject(identity.channelId) ||
        identity.channelId.status !== 'unavailable' || identity.channelId.reason !== 'not-applicable'
    ) {
        return null;
    }
    return observedId(identity.peerConnectionId);
}

function observedId(field: ApiJsonValue | undefined): string | null {
    return isApiJsonObject(field) && field.status === 'observed' && isNonEmptyText(field.value) ? field.value : null;
}

export function unique<T>(rows: readonly T[]): T | null {
    return rows.length === 1 ? rows[0] : null;
}

export function difference(received: number | null, at: number | null | undefined): number | null {
    return received === null || at == null ? null : received - at;
}

export interface Lifetime {
    readonly created: number[];
    readonly retiring: number[];
}

export function activeLifetime(pairs: readonly Lifetime[], at: number): Lifetime | null {
    const active: Lifetime[] = [];
    for (const lifetime of pairs) {
        const { created, retiring } = lifetime;
        if (created.length !== 1 || retiring.length > 1 || retiring[0] < created[0]) {
            return null;
        }
        if (created[0] <= at && (!retiring.length || retiring[0] > at)) {
            active.push(lifetime);
        }
    }
    return unique(active);
}
