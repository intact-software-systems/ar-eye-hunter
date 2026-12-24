import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    decodeBoolean,
    decodeFiniteNumber,
    decodeNonBlankText,
    decodeRecord
} from '../../../../../runtime/decode-runtime-result-values.ts';

import { toPublicationWorkloadPageOrder } from '../resolve-publication-workload-distinct-event-rows.ts';

const SOCKET_TOPIC = 'rallar.browser.ws.lifecycle';

/** A time one page's socket to the API was not open, after it had been, on the page's own clock. */
export interface PublicationWorkloadSocketAbsence {
    /** `null` where the page named none. */
    readonly sessionId: string | null;
    readonly closedAtEpochMs: number;
    /** `null` where the page's log ends before the socket is open again. */
    readonly openedAtEpochMs: number | null;
}

/**
 * The page's absences in order, by whether each of its lifecycle rows says the socket is open: a close logged while it
 * is not is a failed attempt to reconnect. The left says that a row cannot be read, which could hide an absence.
 */
export function decodePublicationWorkloadSocketAbsences(
    agentId: string,
    eventRows: readonly ApiJsonValue[]
): Either<string, readonly PublicationWorkloadSocketAbsence[]> {
    const ownRows = eventRows.filter((row) => {
        const record = decodeRecord(row);
        return record.agentId === agentId && decodeRecord(record.value).topic === SOCKET_TOPIC;
    });
    const absences: PublicationWorkloadSocketAbsence[] = [];
    let isOpen = false;
    for (const row of toPublicationWorkloadPageOrder(ownRows)) {
        const state = decodeSocketState(row);
        if (state === undefined) {
            return Either.ofLeft(`a row of the server socket of ${agentId} cannot be read`);
        }
        const { sessionId, atEpochMs } = state;
        const last = absences.at(-1);
        if (isOpen && !state.isOpen) {
            absences.push({ sessionId, closedAtEpochMs: atEpochMs, openedAtEpochMs: null });
        }
        else if (!isOpen && state.isOpen && last !== undefined) {
            absences[absences.length - 1] = { ...last, openedAtEpochMs: atEpochMs };
        }
        isOpen = state.isOpen;
    }
    return Either.ofRight(absences);
}

interface SocketState {
    readonly sessionId: string | null;
    readonly isOpen: boolean;
    readonly atEpochMs: number;
}

function decodeSocketState(row: ApiJsonValue): SocketState | undefined {
    const record = decodeRecord(row);
    const { status } = decodeRecord(decodeRecord(decodeRecord(record.value).payload).data);
    const sessionId = decodeNonBlankText(decodeRecord(status).sessionId) ?? null;
    const isOpen = decodeBoolean(decodeRecord(status).isOpen);
    const atEpochMs = decodeFiniteNumber(record.atEpochMs);
    return isOpen === undefined || atEpochMs === undefined
        ? undefined
        : { sessionId, isOpen, atEpochMs };
}
