import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { ALM_INBOUND_MESSAGE_TOPICS } from '../../../../alm/messages-received/observe-alm-matching-messages.ts';
import type { RallarBlackBoxTestRecord } from '../../../../rallar-black-box-test-contracts.ts';
import {
    decodeFiniteNumber,
    decodeNonBlankText,
    decodeNonNegativeInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';

import {
    decodePublicationWorkloadLayoutEvents,
    PUBLICATION_WORKLOAD_LAYOUT_TOPIC,
    type PublicationWorkloadLayoutEvent
} from './decode-publication-workload-layout-events.ts';
import {
    decodePublicationWorkloadLoggedLayouts,
    PUBLICATION_WORKLOAD_FORMATION_TOPIC,
    toPublicationWorkloadUnreadableEdgeFields,
    validatePublicationWorkloadLoggedLayouts,
    type PublicationWorkloadLoggedLayout,
    type PublicationWorkloadNextHops
} from './decode-publication-workload-logged-layouts.ts';
import {
    decodePublicationWorkloadEventPlace,
    toPublicationWorkloadPageOrder
} from './resolve-publication-workload-distinct-event-rows.ts';

const ADMISSION_TOPIC = 'rallar.browser.alm.inbound_diagnostics';
const CONNECTED_TOPIC = 'rallar.browser.connect_completed';
const CONNECT_PHASE_TOPIC = 'rallar.browser.connect.phase_completed';

/** The phase a page states its setting in before the connection completes, and so of one that never does. */
const CONFIGURED_PHASE = 'rallar-connect';

/** How the product words its refusal of a frame older than one the page holds: a row carries no code for it. */
const SUPERSEDED_REASON_PREFIX = 'Message superseded by ';
const ROOM_VERSION_AWAITED_REASON = 'not-yet-in-sync: Awaiting the required room snapshot version';

/** What the pages logged of how a room's frames were routed and refused, on the point's clock. */
export interface PublicationWorkloadRoutingEvidence {
    /**
     * The agents whose page logged an admission, and stated at each of its connections that it records them all. Of any
     * other page a copy with no admission proves nothing.
     */
    readonly admissionLoggingAgentIds: ReadonlySet<string>;
    /**
     * What each page's admission said of a message, by the message's id: every copy has a row on a page that logs them, and
     * one page's rows stand in the order it logged them.
     */
    readonly admissionsByMsgId: ReadonlyMap<string, readonly PublicationWorkloadAdmission[]>;
    /** The layouts each agent's page accepted, in the order it did; every agent of the room has an entry. */
    readonly acceptedLayouts: ReadonlyMap<string, readonly PublicationWorkloadAcceptedLayout[]>;
}

export interface PublicationWorkloadAdmission {
    readonly agentId: string;
    /** Of two rows of one page, the one it logged first has the lower one. Rows of two pages do not compare. */
    readonly pageOrder: number;
    /** `undefined` where the row names none. */
    readonly carrier: string | undefined;
    /** The agent whose page sent this copy; `undefined` where the row names none that the run knows. */
    readonly fromAgentId: string | undefined;
    readonly atEpochMs: number;
    readonly outcome: string | undefined;
    /** The message a page refused this one for, as the refusal words it; `undefined` for a row that is no such refusal. */
    readonly supersededByMsgId: string | undefined;
    /** The page held the frame back until it knows the room's version, and takes a copy again later. */
    readonly awaitedRoomVersion: boolean;
}

export interface PublicationWorkloadAcceptedLayout {
    readonly acceptedAtEpochMs: number;
    /** When the page logged this layout removed, and so had none until its next; `undefined` where the next replaced it. */
    readonly removedAtEpochMs: number | undefined;
    /** `undefined` where no page logged the edges of this layout. */
    readonly neighborsByAgentId: PublicationWorkloadLayoutEdges | undefined;
}

/** A layout's edges between agents. A session no agent of the run connected with stands under its own id. */
export type PublicationWorkloadLayoutEdges = ReadonlyMap<string, ReadonlySet<string>>;

/** `offsetsMs` names the room's agents and puts each one's own clock on the point's. */
export function decodePublicationWorkloadRoutingEvidence(
    eventRows: readonly ApiJsonValue[],
    offsetsMs: ReadonlyMap<string, number>
): PublicationWorkloadRoutingEvidence {
    const inPageOrder = toPublicationWorkloadPageOrder(eventRows);
    const rows = decodeRoomRows(inPageOrder, offsetsMs);
    const admissions = rows.filter(({ topic, detail }) =>
        topic === ADMISSION_TOPIC && detail.kind === 'admission-outcome'
    );
    const edges = decodeLayoutEdges(rows);
    const layoutEvents = decodePublicationWorkloadLayoutEvents(inPageOrder, offsetsMs)
        .filter(({ kind }) => kind !== 'layoutPlanned');
    return {
        admissionLoggingAgentIds: decodeAdmissionLoggingAgentIds(rows, admissions),
        admissionsByMsgId: decodeAdmissionsByMsgId(admissions, decodeAgentIdBySessionId(rows)),
        acceptedLayouts: new Map([...offsetsMs.keys()].map((roomAgentId) => [
            roomAgentId,
            toAcceptedLayouts(layoutEvents.filter(({ agentId }) => agentId === roomAgentId), edges)
        ]))
    };
}

/** `events` are one page's acceptances and removals in its own order: a removal is of the layout it accepted last. */
function toAcceptedLayouts(
    events: readonly PublicationWorkloadLayoutEvent[],
    edges: ReadonlyMap<string, PublicationWorkloadLayoutEdges>
): readonly PublicationWorkloadAcceptedLayout[] {
    return events.flatMap(({ kind, atEpochMs, layoutKey }, index) => {
        const next = events[index + 1];
        return kind === 'layoutAccepted'
            ? [{
                acceptedAtEpochMs: atEpochMs,
                removedAtEpochMs: next?.kind === 'layoutRemoved' ? next.atEpochMs : undefined,
                neighborsByAgentId: edges.get(layoutKey)
            }]
            : [];
    });
}

/**
 * The issues of a room's rows that the evidence above, or a page's copies, cannot be read from, and of the layouts its
 * pages logged different edges of. Such a row may be the one that shows that a missing frame was no skip, or that a frame
 * came twice, so it is named, not left out.
 */
export function validatePublicationWorkloadRoutingRows(
    eventRows: readonly ApiJsonValue[],
    offsetsMs: ReadonlyMap<string, number>
): readonly string[] {
    return [
        ...eventRows.flatMap((row) => validateRoutingRow(row, offsetsMs)),
        ...validatePublicationWorkloadLoggedLayouts(decodeLoggedLayouts(decodeRoomRows(eventRows, offsetsMs)))
    ];
}

function validateRoutingRow(row: ApiJsonValue, offsetsMs: ReadonlyMap<string, number>): readonly string[] {
    const { agentId, atEpochMs, value } = decodeRecord(row);
    if (typeof agentId !== 'string' || !offsetsMs.has(agentId)) {
        return [];
    }
    const { topic: loggedTopic, payload } = decodeRecord(value);
    const topic = decodeNonBlankText(loggedTopic);
    const place = decodePublicationWorkloadEventPlace(row);
    if (topic === undefined) {
        // A page gives every event it numbers a topic; a row no page numbered is the control server's own.
        return place === undefined
            ? []
            : [`events.jsonl holds a row of ${agentId}, event ${place.ordinal}, whose topic cannot be read`];
    }
    const unread = toUnreadableFields(topic, decodeRecord(decodeRecord(payload).data), decodeFiniteNumber(atEpochMs));
    return unread.length === 0
        ? []
        : [
            `events.jsonl holds a ${topic} row of ${agentId}, event ${place?.ordinal}, whose ` +
            `${unread.join(', ')} cannot be read`
        ];
}

/** A planned layout routes nothing, and the other diagnostics are not read. */
function toUnreadableFields(
    topic: string,
    detail: RallarBlackBoxTestRecord,
    atEpochMs: number | undefined
): readonly string[] {
    if (topic === PUBLICATION_WORKLOAD_FORMATION_TOPIC) {
        return toPublicationWorkloadUnreadableEdgeFields(detail);
    }
    if (ALM_INBOUND_MESSAGE_TOPICS.includes(topic)) {
        return decodeNonBlankText(detail.typeId) === undefined ? ['typeId'] : [];
    }
    const fields = Object.entries(decodeTimedFields(topic, detail));
    return fields.length === 0
        ? []
        : [['atEpochMs', atEpochMs] as const, ...fields]
            .flatMap(([name, field]) => field === undefined ? [name] : []);
}

/** The fields read beside its time from a row that is an admission, a connection or a routed layout; none of another's. */
function decodeTimedFields(
    topic: string,
    { kind, role, msgId, outcome, identity, sessionId, phase }: RallarBlackBoxTestRecord
): Readonly<Record<string, string | number | undefined>> {
    if (topic === CONNECTED_TOPIC) {
        return { sessionId: decodeNonBlankText(sessionId) };
    }
    if (topic === CONNECT_PHASE_TOPIC) {
        return { phase: decodeNonBlankText(phase) };
    }
    if (topic === ADMISSION_TOPIC && (kind === 'admission-outcome' || typeof kind !== 'string')) {
        return {
            kind: decodeNonBlankText(kind),
            msgId: decodeNonBlankText(msgId),
            outcome: decodeNonBlankText(outcome)
        };
    }
    return topic === PUBLICATION_WORKLOAD_LAYOUT_TOPIC && role !== 'planned'
        ? {
            kind: decodeNonBlankText(kind),
            role: decodeNonBlankText(role),
            version: decodeNonNegativeInteger(decodeRecord(identity).version)
        }
        : {};
}

interface RoomRow {
    readonly agentId: string;
    readonly topic: string | undefined;
    readonly detail: RallarBlackBoxTestRecord;
    readonly atEpochMs: number;
}

function decodeRoomRows(
    eventRows: readonly ApiJsonValue[],
    offsetsMs: ReadonlyMap<string, number>
): readonly RoomRow[] {
    return eventRows.flatMap((row) => {
        const { agentId, atEpochMs, value } = decodeRecord(row);
        const { topic, payload } = decodeRecord(value);
        const loggedAtEpochMs = decodeFiniteNumber(atEpochMs);
        const offsetMs = typeof agentId === 'string' ? offsetsMs.get(agentId) : undefined;
        return typeof agentId === 'string' && loggedAtEpochMs !== undefined && offsetMs !== undefined
            ? [{
                agentId,
                topic: decodeNonBlankText(topic),
                detail: decodeRecord(decodeRecord(payload).data),
                atEpochMs: loggedAtEpochMs + offsetMs
            }]
            : [];
    });
}

/** A page keeps the setting of its connection until it reconnects, and states it as it configures and completes one. */
function decodeAdmissionLoggingAgentIds(
    rows: readonly RoomRow[],
    admissions: readonly RoomRow[]
): ReadonlySet<string> {
    const settings = Map.groupBy(
        rows.filter(({ topic, detail }) =>
            topic === CONNECTED_TOPIC || topic === CONNECT_PHASE_TOPIC && detail.phase === CONFIGURED_PHASE
        ),
        ({ agentId }) => agentId
    );
    return new Set(
        admissions.map(({ agentId }) => agentId).filter((agentId) =>
            settings.get(agentId)?.every(({ detail }) =>
                detail.almDiagnostics === true || detail.almDiagnostics === 'admissions'
            ) === true
        )
    );
}

function decodeAdmissionsByMsgId(
    rows: readonly RoomRow[],
    agentIdBySessionId: ReadonlyMap<string, string>
): ReadonlyMap<string, readonly PublicationWorkloadAdmission[]> {
    const admissionsByMsgId = new Map<string, PublicationWorkloadAdmission[]>();
    for (const [pageOrder, { agentId, atEpochMs, detail }] of rows.entries()) {
        const msgId = decodeNonBlankText(detail.msgId);
        const fromPeerId = decodeNonBlankText(detail.fromPeerId);
        if (msgId !== undefined) {
            const admissions = admissionsByMsgId.get(msgId) ?? [];
            admissions.push({
                agentId,
                pageOrder,
                atEpochMs,
                carrier: decodeNonBlankText(detail.carrier),
                fromAgentId: fromPeerId === undefined ? undefined : agentIdBySessionId.get(fromPeerId),
                outcome: decodeNonBlankText(detail.outcome),
                supersededByMsgId: decodeSupersededByMsgId(detail),
                awaitedRoomVersion: detail.outcome === 'rejected' && detail.reason === ROOM_VERSION_AWAITED_REASON
            });
            admissionsByMsgId.set(msgId, admissions);
        }
    }
    return admissionsByMsgId;
}

function decodeSupersededByMsgId({ outcome, reason }: RallarBlackBoxTestRecord): string | undefined {
    return outcome === 'rejected' && typeof reason === 'string' && reason.startsWith(SUPERSEDED_REASON_PREFIX)
        ? decodeNonBlankText(reason.slice(SUPERSEDED_REASON_PREFIX.length))
        : undefined;
}

/**
 * The edges of every layout any page logged, by the layout's key. One layout is the same at every page, and a page logs
 * its edges up to two seconds after it accepted it, or not at all where the next one came first.
 */
function decodeLayoutEdges(rows: readonly RoomRow[]): ReadonlyMap<string, PublicationWorkloadLayoutEdges> {
    const agentIdBySessionId = decodeAgentIdBySessionId(rows);
    return new Map(
        decodeLoggedLayouts(rows).map(({ layoutKey, nextHops }) => [
            layoutKey,
            toAgentEdges(nextHops, agentIdBySessionId)
        ])
    );
}

function decodeAgentIdBySessionId(rows: readonly RoomRow[]): ReadonlyMap<string, string> {
    return new Map(
        rows.flatMap(({ agentId, topic, detail: { sessionId } }) =>
            topic === CONNECTED_TOPIC && typeof sessionId === 'string' ? [[sessionId, agentId] as const] : []
        )
    );
}

function decodeLoggedLayouts(rows: readonly RoomRow[]): readonly PublicationWorkloadLoggedLayout[] {
    return decodePublicationWorkloadLoggedLayouts(
        rows.filter(({ topic }) => topic === PUBLICATION_WORKLOAD_FORMATION_TOPIC)
    );
}

/** An agent whose page reconnected can stand in one layout under two sessions: it has the edges of both. */
function toAgentEdges(
    nextHopsBySessionId: PublicationWorkloadNextHops,
    agentIdBySessionId: ReadonlyMap<string, string>
): PublicationWorkloadLayoutEdges {
    const toAgentId = (sessionId: string): string => agentIdBySessionId.get(sessionId) ?? sessionId;
    const edges = new Map<string, Set<string>>();
    for (const [sessionId, nextHops] of Object.entries(nextHopsBySessionId)) {
        const agentId = toAgentId(sessionId);
        edges.set(agentId, new Set([...edges.get(agentId) ?? [], ...nextHops.map(toAgentId)]));
    }
    return edges;
}
