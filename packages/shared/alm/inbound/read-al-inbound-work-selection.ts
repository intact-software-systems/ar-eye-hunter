import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALStoreDurability } from '../../al-contracts/al-policy.ts';
import { NonRetryableException } from '../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import {
    EntityStatus,
    toKeyAsString,
    type ResourceEntry,
    type ResourceEntryKeyString
} from '../../queuebox/ResourceEntry.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type { ALWorkReadySelection } from '../work/al-work-loop.ts';
import type { ALWorkClaim, ALWorkQueuePort } from '../work/al-work-queue-port.ts';
import { resolveALWorkEntryDueAtMs, resolveALWorkEntryReadyAt } from '../work/read-al-work-ready-at.ts';
import type { ALOrderingObserver } from './admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundAdmissionStore, ALInboundDurableEffect } from './al-inbound-admission-store.ts';
import type {
    ALInboundAdmittedDelivery,
    ALInboundDeliveryObservation
} from './al-inbound-admitted-delivery.ts';
import type { ALInboundOrderedDelivery } from './al-inbound-ordered-delivery.ts';
import type { ALInboundDeferredEffect } from './al-inbound-runtime-diagnostics.ts';
import {
    AL_INBOUND_WORK_LEASE_MS,
    decodeALInboundWorkEntry,
    type ALPersistedInboundEffect
} from './al-inbound-work-entry.ts';
import { ALInboundRotationPage, type ALInboundWorkScan } from './lane/al-inbound-rotation-page.ts';
import { claimALInboundOrderedSuccessor } from './lane/claim-al-inbound-ordered-successor.ts';

const SCAN_STATUSES = [EntityStatus.NEW, EntityStatus.RETRY, EntityStatus.RESERVED] as const;

export const AL_INBOUND_WORK_PAGE_SIZE = 16;

/** One `send-control` row the current selection reserved, with the envelope its eligibility read decoded. */
export interface ALInboundClaimedControlSend {
    readonly effectId: string;
    readonly msg: ALMessage;
}

interface ALInboundWorkSelectionReadInput {
    readonly port: ALWorkQueuePort;
    readonly scan: ALInboundWorkScan;
    readonly namespace: string;
    readonly pageSize: number;
    readonly nowMs: number;
}

interface ALInboundWorkSelection {
    /** Entries the port may reserve, in observation order. */
    readonly claimable: readonly ResourceEntry[];
    /** The surface the eligibility read took for each claimable row, by effect id. */
    readonly observations: ReadonlyMap<string, ALInboundClaimableObservation>;
    /** Reservations without a lease start: timeout reservation can never reach them, so they are released as observed. */
    readonly unleasedReservations: readonly ALWorkClaim[];
    /** Due rows the eligibility read held back, in observation order: work the page saw and did not clear. */
    readonly deferred: readonly ALInboundDeferredEffect[];
    /** Every decoded row the read cleared, by queue slot, so one the port leaves unreserved can still be named. */
    readonly claimableEffects: ReadonlyMap<ResourceEntryKeyString, ALInboundDeferredEffect>;
    /** The durable kind the read decoded for each claimable row, by queue slot: the batch's own run-order key. */
    readonly effectKinds: ReadonlyMap<ResourceEntryKeyString, ALInboundDurableEffect['kind']>;
    /** The decoded envelope of every claimable `send-control` row, by queue slot. */
    readonly controlSends: ReadonlyMap<ResourceEntryKeyString, ALInboundClaimedControlSend>;
    readonly scan: ALInboundWorkScan;
    /** The page read any row, one held back or not due among them. */
    readonly holdsRow: boolean;
    /** The page holds work a batch can claim: the only page a probe answers "ready now" for. */
    readonly readyNow: boolean;
    /**
     * What a batch that read this page advertises: `nowMs` when the page held work it could claim,
     * otherwise the earliest readiness the rotation has scanned so far.
     */
    readonly nextReadyAtMs: number | undefined;
}

interface ReadALInboundClaimedSelectionInput {
    readonly page: ALInboundRotationPage<ALInboundWorkSelection>;
    readonly port: ALWorkQueuePort;
    readonly pageSize: number;
    readonly nowMs: () => number;
    readonly lane: ALStoreDurability;
}

/** What one round claimed, with the eligibility surfaces of exactly the rows the port reserved. */
interface ALInboundClaimedSelection {
    readonly selection: ALWorkReadySelection;
    readonly observations: ReadonlyMap<string, ALInboundDeliveryObservation>;
    readonly unreservedDue: readonly ALInboundDeferredEffect[];
    readonly controlSends: readonly ALInboundClaimedControlSend[];
}

/** One row's eligibility surface, under the queue slot it was read for, so a claim can be matched to it. */
interface ALInboundClaimableObservation {
    readonly key: ResourceEntryKeyString;
    readonly observed: ALInboundDeliveryObservation;
}

/** What the eligibility read decided about one page, before the port reserves anything from it. */
interface ALInboundPageEligibility extends
    Pick<
        ALInboundWorkSelection,
        | 'claimable'
        | 'observations'
        | 'unleasedReservations'
        | 'deferred'
        | 'claimableEffects'
        | 'effectKinds'
        | 'controlSends'
    > {
    /** The earliest time a row this page passed over becomes claimable. */
    readonly readyAtMs: number | undefined;
}

/** What one row's eligibility read decided, before the page folds it into its lists. */
type ALInboundRowEligibility =
    | Readonly<{ kind: 'not-due'; readyAtMs: number; }>
    | Readonly<{
        kind: 'claimable';
        effect: ALPersistedInboundEffect;
        observed: ALInboundDeliveryObservation | undefined;
    }>
    | Readonly<{ kind: 'deferred'; effect: ALPersistedInboundEffect; }>;

/** The one read the selection asks a delivery for: whether a row is ready now, and the surface it read. */
type ALInboundWorkSelectionDelivery = Pick<ALInboundAdmittedDelivery, 'readReadiness'>;

interface ALInboundWorkSelectorDependencies {
    readonly delivery: ALInboundWorkSelectionDelivery;
    /** Names the delivery a track's next slot holds, which a completed delivery hands its place to. */
    readonly admissionStore: Pick<ALInboundAdmissionStore, 'readOrderedSuccessor'>;
    readonly orderingObserver: ALOrderingObserver;
    readonly namespace: string;
    readonly nowMs: () => number;
    /** The durability of the store pair the selector reads: it decides where control sends run in a batch. */
    readonly lane: ALStoreDurability;
    /** Called once for each rotation that walked back to the head of NEW, by a probe or a batch. */
    readonly onRotationCompleted: (rotation: ALInboundRotationPage.CompletedRotation) => void;
}

export interface ALInboundWorkSelector {
    /**
     * The readiness probe the work loop asks for. The port reports every retained row as due; inbound
     * eligibility defers rows whose predecessor or consumer is missing, so the rotation answers instead:
     * it reads pages until one holds work it can claim, or until the rotation is back at the head of NEW.
     */
    readNextReadyAtMs(port: ALWorkQueuePort, nowMs: number): Promise<number | undefined>;
    /** Whether the last probe read any row, one it held back or that is not due among them. */
    hasWalkedRow(): boolean;
    selectReady(port: ALWorkQueuePort, pageSize: number): Promise<ALWorkReadySelection>;
    /**
     * What this batch's own eligibility read observed for the row it claimed, so the delivery that
     * follows re-reads none of it. Absent for a row the batch claimed without reading a surface for
     * it, for a row the read cleared that the port did not reserve, and for every row once the next
     * page replaces this one.
     */
    getDeliveryObservation(effectId: string): ALInboundDeliveryObservation | undefined;
    /**
     * The due rows the last batch's page saw and did not hand it: held back by eligibility, or left
     * unreserved by the port. A row reserved by a live lease is not due, so a batch's own rows never
     * appear here.
     */
    getUnreservedDue(): readonly ALInboundDeferredEffect[];
    /**
     * The `send-control` rows the selection of this batch reserved, in run order. Every selection returns a
     * fresh array, so its identity names the batch even when new work is committed meanwhile.
     */
    getClaimedControlSends(): readonly ALInboundClaimedControlSend[];
    /**
     * Reserves the delivery the track's slot after `position` names, a dispatch or a release, when it is this lane's,
     * due and reads ready now, as it was read (D190, D785). One row per completed delivery of the track.
     */
    claimOrderedSuccessor(
        port: ALWorkQueuePort,
        position: ALInboundOrderedDelivery.Position
    ): Promise<ALWorkClaim | undefined>;
    /**
     * How many deliveries the last batch ran because the same track's previous delivery completed earlier in it, its
     * hand-ons; each left that batch's unreserved due rows.
     */
    getHandOnCount(): number;
    requestHeadRead(): void;
    isHeadReadPending(): boolean;
}

/** Reads message eligibility before reservation so waiting work does not spend processing attempts. */
async function readALInboundWorkSelection(
    input: ALInboundWorkSelectionReadInput,
    delivery: ALInboundWorkSelectionDelivery
): Promise<ALInboundWorkSelection> {
    const page = await input.port.readPage({
        status: SCAN_STATUSES[input.scan.statusIndex],
        maxToRead: input.pageSize,
        cursor: input.scan.cursor
    });
    const eligibility = await readALInboundPageEligibility(page.entries, input, delivery);
    const statusIndex = page.nextCursor === null
        ? (input.scan.statusIndex + 1) % SCAN_STATUSES.length
        : input.scan.statusIndex;
    const continueScan = page.nextCursor !== null || statusIndex !== 0;
    const readyAtMs = eligibility.readyAtMs;
    const scannedReadyAtMs = readyAtMs === undefined
        ? input.scan.nextReadyAtMs
        : Math.min(input.scan.nextReadyAtMs ?? readyAtMs, readyAtMs);
    const claimableNow = eligibility.claimable.length > 0 || eligibility.unleasedReservations.length > 0;
    return {
        claimable: eligibility.claimable,
        observations: eligibility.observations,
        unleasedReservations: eligibility.unleasedReservations,
        deferred: eligibility.deferred,
        claimableEffects: eligibility.claimableEffects,
        effectKinds: eligibility.effectKinds,
        controlSends: eligibility.controlSends,
        holdsRow: page.entries.length > 0,
        readyNow: claimableNow,
        scan: {
            cursor: page.nextCursor,
            statusIndex,
            nextReadyAtMs: continueScan ? scannedReadyAtMs : undefined
        },
        nextReadyAtMs: claimableNow ? input.nowMs : scannedReadyAtMs
    };
}

/**
 * One eligibility read per row the page holds, and the port then reserves at most the same page:
 * a row this returns as claimable is a row the batch that follows can take, and a row it defers
 * costs the batch nothing further.
 */
async function readALInboundPageEligibility(
    entries: readonly ResourceEntry[],
    input: ALInboundWorkSelectionReadInput,
    delivery: ALInboundWorkSelectionDelivery
): Promise<ALInboundPageEligibility> {
    let page: ALInboundPageEligibility = {
        claimable: [],
        observations: new Map(),
        unleasedReservations: [],
        deferred: [],
        claimableEffects: new Map(),
        effectKinds: new Map(),
        controlSends: new Map(),
        readyAtMs: undefined
    };
    for (const entry of entries) {
        if (entry.audit.expiryTs.epochMilliseconds <= input.nowMs) {
            continue;
        }
        try {
            const row = await readALInboundRowEligibility(entry, input, delivery);
            page = computeALInboundPageEligibilityWithRow(page, entry, row);
        }
        catch (error) {
            if (!(error instanceof ALAdmissionCorruptionError) && !(error instanceof NonRetryableException)) {
                throw error;
            }
            page = entry.status === EntityStatus.RESERVED && entry.dequeueAudit.startTs === undefined
                ? {
                    ...page,
                    unleasedReservations: [...page.unleasedReservations, toUnleasedALWorkClaim(entry, input.nowMs)]
                }
                : { ...page, claimable: [...page.claimable, entry] };
        }
    }
    return page;
}

/** The page with one more row's decision in it: a page holds at most one page size of rows. */
function computeALInboundPageEligibilityWithRow(
    page: ALInboundPageEligibility,
    entry: ResourceEntry,
    row: ALInboundRowEligibility
): ALInboundPageEligibility {
    if (row.kind === 'not-due') {
        return { ...page, readyAtMs: resolveALInboundScannedReadyAtMs(entry, row.readyAtMs, page.readyAtMs) };
    }
    const due = { effectId: row.effect.effectId, dueAtMs: resolveALWorkEntryDueAtMs(entry) };
    if (row.kind === 'deferred') {
        return { ...page, deferred: [...page.deferred, due] };
    }
    const key = toKeyAsString(entry.key);
    const payload = row.effect.payload;
    return {
        ...page,
        claimable: [...page.claimable, entry],
        claimableEffects: new Map(page.claimableEffects).set(key, due),
        effectKinds: new Map(page.effectKinds).set(key, payload.kind),
        observations: row.observed === undefined
            ? page.observations
            : new Map(page.observations).set(row.effect.effectId, { key, observed: row.observed }),
        controlSends: payload.kind === 'send-control'
            ? new Map(page.controlSends).set(key, { effectId: row.effect.effectId, msg: payload.msg })
            : page.controlSends
    };
}

/** A retained admission is claimable as soon as it is due; every other effect asks its delivery. */
async function readALInboundRowEligibility(
    entry: ResourceEntry,
    input: ALInboundWorkSelectionReadInput,
    delivery: ALInboundWorkSelectionDelivery
): Promise<ALInboundRowEligibility> {
    const readyAt = resolveALWorkEntryReadyAt(entry, AL_INBOUND_WORK_LEASE_MS);
    if (readyAt > input.nowMs) {
        return { kind: 'not-due', readyAtMs: readyAt };
    }
    const effect = decodeALInboundWorkEntry(entry, input.namespace);
    if (effect.payload.kind === 'admit-message') {
        return { kind: 'claimable', effect, observed: undefined };
    }
    const readiness = await delivery.readReadiness(effect, input.nowMs);
    return readiness.ready
        ? { kind: 'claimable', effect, observed: readiness.observed }
        : { kind: 'deferred', effect };
}

/** A row that expires before it is ready can never be claimed, so it advertises nothing. */
function resolveALInboundScannedReadyAtMs(
    entry: ResourceEntry,
    readyAt: number,
    scanned: number | undefined
): number | undefined {
    return readyAt < entry.audit.expiryTs.epochMilliseconds ? Math.min(scanned ?? readyAt, readyAt) : scanned;
}

/**
 * Rotates one bounded page across NEW, RETRY and RESERVED. The readiness probe walks the rotation
 * page by page and stops at the first page it can claim from, which it holds for the batch that
 * follows, so advertised work is the work the batch claims; the next probe continues from the page
 * after it, so one status never hides work on the next. A probe that finds nothing claimable walks
 * on until a rotation it read from the head of NEW wraps, and answers the earliest readiness it
 * scanned. A commit asks for one read from the head of NEW, which leaves the rotation's position
 * where it stood.
 */
export function createALInboundWorkSelector(
    dependencies: ALInboundWorkSelectorDependencies
): ALInboundWorkSelector {
    const page = new ALInboundRotationPage<ALInboundWorkSelection>({
        readPage: (port, scan, pageSize) =>
            readALInboundWorkSelection({
                port,
                scan,
                namespace: dependencies.namespace,
                pageSize,
                nowMs: dependencies.nowMs()
            }, dependencies.delivery),
        nowMs: dependencies.nowMs,
        deferredLimit: AL_INBOUND_WORK_PAGE_SIZE,
        onRotationCompleted: dependencies.onRotationCompleted
    });
    let claimedObservations: ReadonlyMap<string, ALInboundDeliveryObservation> = new Map();
    let unreservedDue: readonly ALInboundDeferredEffect[] = [];
    let handOnCount = 0;
    let claimedControlSends: readonly ALInboundClaimedControlSend[] = [];
    return {
        readNextReadyAtMs: (port, nowMs) => readALInboundNextReadyAtMs(page, port, nowMs),
        hasWalkedRow: () => page.hasWalkedRow(),
        selectReady: async (port, pageSize) => {
            const claimed = await readALInboundClaimedSelection({
                page,
                port,
                pageSize,
                nowMs: dependencies.nowMs,
                lane: dependencies.lane
            });
            claimedObservations = claimed.observations;
            unreservedDue = claimed.unreservedDue;
            handOnCount = 0;
            claimedControlSends = claimed.controlSends;
            return claimed.selection;
        },
        claimOrderedSuccessor: async (port, position) => {
            const handedOn = await claimALInboundOrderedSuccessor({
                port,
                position,
                admissionStore: dependencies.admissionStore,
                orderingObserver: dependencies.orderingObserver,
                delivery: dependencies.delivery,
                namespace: dependencies.namespace,
                nowMs: dependencies.nowMs()
            });
            if (handedOn !== undefined) {
                unreservedDue = unreservedDue.filter((due) => due.effectId !== handedOn.effectId);
                handOnCount += 1;
            }
            return handedOn?.claim;
        },
        getHandOnCount: () => handOnCount,
        getDeliveryObservation: (effectId) => claimedObservations.get(effectId),
        getUnreservedDue: () => unreservedDue,
        getClaimedControlSends: () => claimedControlSends,
        requestHeadRead: () => page.requestHeadRead(),
        isHeadReadPending: () => page.isHeadReadPending()
    };
}

/**
 * The probe's own answer: `nowMs` for a page it can claim from, held for the batch that follows, or
 * for a read a commit took from it, and otherwise the earliest readiness the walk scanned once a
 * rotation it read from the head of NEW wraps.
 */
async function readALInboundNextReadyAtMs(
    page: ALInboundRotationPage<ALInboundWorkSelection>,
    port: ALWorkQueuePort,
    nowMs: number
): Promise<number | undefined> {
    const walk = await page.walkToReadyPage(port, AL_INBOUND_WORK_PAGE_SIZE);
    return walk.kind === 'wrapped' ? walk.readyAtMs : nowMs;
}

/**
 * One rotation round's claim, timed in the two halves a slow drain has to be split into: the page
 * read with its eligibility reads, and the port's reservation of what that read cleared. The wait it
 * reports is read from the observed page, because the reservation that follows replaces a row's own
 * due stamp with its lease, and it covers every row the batch takes -- the unleased reservations
 * included, since those are claims the port itself never made.
 */
async function readALInboundClaimedSelection(
    input: ReadALInboundClaimedSelectionInput
): Promise<ALInboundClaimedSelection> {
    const { page, port, pageSize, nowMs, lane } = input;
    const selectionStartedAtMs = nowMs();
    const selection = await page.takeSelection(port, pageSize);
    const claimStartedAtMs = nowMs();
    const claims = await port.claim({ maxCount: pageSize, observedEntries: selection.claimable, heldTypes: new Set() });
    const claimedAtMs = nowMs();
    const claimedKeys = new Set(claims.map((claim) => toKeyAsString(claim.entry.key)));
    const ordered = computeALInboundClaimOrder(
        [...selection.unleasedReservations, ...claims],
        selection.effectKinds,
        lane
    );
    return {
        selection: {
            claims: ordered,
            nextReadyAtMs: selection.nextReadyAtMs,
            selectionDurationMs: Math.max(0, claimStartedAtMs - selectionStartedAtMs),
            claimDurationMs: Math.max(0, claimedAtMs - claimStartedAtMs),
            earliestDueAtMs: computeEarliestALInboundDueAtMs(
                toClaimedALInboundEntries(selection, claimedKeys)
            )
        },
        observations: toClaimedALInboundObservations(selection.observations, claimedKeys),
        unreservedDue: [...selection.deferred, ...toUnreservedClaimableDue(selection, claimedKeys)],
        controlSends: ordered.flatMap((claim) => selection.controlSends.get(toKeyAsString(claim.entry.key)) ?? [])
    };
}

/**
 * The batch's run order: page deliveries, then admission replays and rows whose kind the page never decoded,
 * then forwards and gap renewals. Control sends run first on the volatile lane, since an ACK confirms admission
 * and must not wait behind a page of handlers there; on a durable lane they run last beside forwards, so their
 * commits never delay a delivery. Stable within each rank, so page order still decides among equals.
 */
export function computeALInboundClaimOrder(
    claims: readonly ALWorkClaim[],
    effectKinds: ReadonlyMap<ResourceEntryKeyString, ALInboundDurableEffect['kind']>,
    lane: ALStoreDurability
): readonly ALWorkClaim[] {
    return [...claims].sort((left, right) =>
        toALInboundClaimRank(effectKinds.get(toKeyAsString(left.entry.key)), lane) -
        toALInboundClaimRank(effectKinds.get(toKeyAsString(right.entry.key)), lane)
    );
}

/** A row whose kind never decoded ranks with the admission replays: both are read again before delivery. */
function toALInboundClaimRank(
    kind: ALInboundDurableEffect['kind'] | undefined,
    lane: ALStoreDurability
): 0 | 1 | 2 | 3 {
    switch (kind) {
        case 'send-control':
            return lane === 'volatile' ? 0 : 3;
        case 'dispatch-local':
        case 'release-buffered':
            return 1;
        case 'admit-control':
        case 'admit-message':
        case undefined:
            return 2;
        case 'forward-message':
        case 'renew-gap':
            return 3;
    }
}

/**
 * Every row this selection hands the batch, as the page observed it before any reservation: the ones
 * the port reserved, and the unleased reservations the page recovered itself, which the port never
 * sees and which a batch of nothing else would otherwise report as no wait at all.
 */
function toClaimedALInboundEntries(
    selection: ALInboundWorkSelection,
    claimedKeys: ReadonlySet<ResourceEntryKeyString>
): readonly ResourceEntry[] {
    return [
        ...selection.unleasedReservations.map((claim) => claim.entry),
        ...selection.claimable.filter((entry) => claimedKeys.has(toKeyAsString(entry.key)))
    ];
}

/** A row the page cleared that the port did not reserve: due, seen, and handed to no batch. */
function toUnreservedClaimableDue(
    selection: ALInboundWorkSelection,
    claimedKeys: ReadonlySet<ResourceEntryKeyString>
): readonly ALInboundDeferredEffect[] {
    return [...selection.claimableEffects]
        .filter(([key]) => !claimedKeys.has(key))
        .map(([, due]) => due);
}

/** The earliest of those rows' own due times, which is the wait the batch reports. */
function computeEarliestALInboundDueAtMs(entries: readonly ResourceEntry[]): number | undefined {
    let earliest: number | undefined;
    for (const entry of entries) {
        const dueAtMs = resolveALWorkEntryDueAtMs(entry);
        earliest = earliest === undefined ? dueAtMs : Math.min(earliest, dueAtMs);
    }
    return earliest;
}

/** A row the page cleared but the port did not reserve is delivered by no one, so its surface is dropped. */
function toClaimedALInboundObservations(
    observations: ReadonlyMap<string, ALInboundClaimableObservation>,
    claimedKeys: ReadonlySet<ResourceEntryKeyString>
): ReadonlyMap<string, ALInboundDeliveryObservation> {
    const claimed = new Map<string, ALInboundDeliveryObservation>();
    for (const [effectId, observation] of observations) {
        if (claimedKeys.has(observation.key)) {
            claimed.set(effectId, observation.observed);
        }
    }
    return claimed;
}

function toUnleasedALWorkClaim(entry: ResourceEntry, nowMs: number): ALWorkClaim {
    return { entry, attempts: entry.dequeueAudit.attempts, leaseUntilMs: nowMs, recovered: false };
}
