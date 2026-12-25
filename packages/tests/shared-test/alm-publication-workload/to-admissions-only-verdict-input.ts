import { ALInboundStoreCounts } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/al-inbound-store-counts.ts';
import { createBlackBoxRallarCongestionCounters } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-congestion-counters.ts';
import {
    BlackBoxRallarRuntimeDiagnostics,
    createBlackBoxRallarDiagnosticsPorts
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-diagnostics.ts';
import type { PublicationWorkloadVerdictInput } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import { decodePublicationWorkloadEventPlace } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/resolve-publication-workload-distinct-event-rows.ts';
import { decodeJsonValue, decodeRecord } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { createCountingIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { createScriptedStorageFaultPort } from '@shared/persistence/storage-fault-port.ts';
import { createScriptedTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

/**
 * A run its pages recorded every ALM diagnostic of, as they would have recorded it at `admissions`. The recorder itself
 * decides what stays, and each page's events and its `stats` count close up over what it leaves out.
 */
export function toAdmissionsOnlyVerdictInput(input: PublicationWorkloadVerdictInput): PublicationWorkloadVerdictInput {
    const isRecorded = createAdmissionsOnlyRecorder();
    const omittedOrdinals = new Map<string, Set<number>>();
    const kept = input.evidence.eventRows.filter((row) => {
        const { topic, payload } = decodeRecord(decodeRecord(row).value);
        const place = decodePublicationWorkloadEventPlace(row);
        const isKept = typeof topic !== 'string' || !topic.startsWith('rallar.browser.alm.') || isRecorded(topic, decodeJsonValue(decodeRecord(payload).data));
        if (!isKept && place !== undefined) {
            const key = toPageLogKey(place);
            omittedOrdinals.set(key, (omittedOrdinals.get(key) ?? new Set()).add(place.ordinal));
        }
        return isKept;
    });
    const closeUp = (log: PageLogIdentity, ordinal: number): number =>
        ordinal - [...omittedOrdinals.get(toPageLogKey(log)) ?? []].filter((omitted) => omitted <= ordinal).length;
    return {
        ...input,
        evidence: {
            ...input.evidence,
            eventRows: kept.map((row) =>
                JSON.parse(JSON.stringify(row, (key, value) =>
                    key === 'history' && value?.ordinal !== undefined
                        ? { ...value, ordinal: closeUp(value, value.ordinal) }
                        : key === 'almDiagnostics' && value === true
                        ? 'admissions'
                        : value))
            ),
            resultRows: input.evidence.resultRows.map((row) =>
                JSON.parse(JSON.stringify(row, (key, value) =>
                    key === 'eventHistory' && value?.totalEvents !== undefined
                        ? { ...value, totalEvents: closeUp(value, value.totalEvents) }
                        : value))
            )
        }
    };
}

interface PageLogIdentity {
    readonly runtimeId: string;
    readonly generation: number;
}

function toPageLogKey({ runtimeId, generation }: PageLogIdentity): string {
    return JSON.stringify([runtimeId, generation]);
}

/** Whether the page's own ports record the diagnostic, `detail` as one of its rows holds it. */
function createAdmissionsOnlyRecorder(): (topic: string, detail: ApiJsonValue | undefined) => boolean {
    const recorded: string[] = [];
    const diagnostics = new BlackBoxRallarRuntimeDiagnostics({
        now: () => 0,
        publish: ({ topic }) => {
            recorded.push(topic);
        },
        onPublishError: (error) => {
            throw error;
        },
        transportOf: () => 'messages.rtc',
        laneIdOf: () => 'lane',
        scopeDiagnostics: () => ({})
    });
    const ports = createBlackBoxRallarDiagnosticsPorts(diagnostics, {
        faults: createScriptedTransportFaultPort(),
        storage: createCountingIndexedDbOperationObserver(),
        storageFaults: createScriptedStorageFaultPort(),
        congestion: createBlackBoxRallarCongestionCounters(),
        inboundStoreCounts: new ALInboundStoreCounts()
    }, 'admissions');
    return (topic, detail) => {
        const event = JSON.parse(JSON.stringify(detail));
        const before = recorded.length;
        if (topic === 'rallar.browser.alm.inbound_diagnostics') {
            ports.inboundDiagnostics?.(event);
        }
        else if (topic === 'rallar.browser.alm.outbound_diagnostics') {
            ports.outboundDiagnostics?.(event);
        }
        else {
            ports.storage?.(topic === 'rallar.browser.alm.storage_reset' ? { kind: 'reset', storeId: 'store', event } : event);
        }
        return recorded.length > before;
    };
}
