import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { RallarBlackBoxTestRecipe } from '../../../rallar-black-box-test-contracts.ts';
import { isJsonRecordValue } from '../../../schema/json-schema-validation.ts';
import { isAlmConformanceRole, type AlmConformanceRole } from '../alm-conformance-roles.ts';
import type { RecordedAlmConformanceParticipant } from './assess-alm-conformance-identity.ts';
import { toAlmJsonPathValue, toRecordedAlmResultValue } from './to-recorded-alm-result-value.ts';

export interface AlmRelayedLossInput {
    /** The sender recipe carries the pin. */
    readonly sender: RecordedAlmConformanceParticipant;
    readonly participants: readonly RecordedAlmConformanceParticipant[];
}

/** `AlmConformanceRelayedLoss` with every name replaced by the command id it runs as on its page. */
interface AlmRelayedLossPin {
    readonly tracks: readonly AlmRelayedLossTrack[];
}

interface AlmRelayedLossTrack {
    readonly origin: AlmConformanceRole;
    readonly sends: readonly string[];
    readonly originLoss: { readonly seq: number; readonly release: string; };
    readonly relayLoss: { readonly seq: number; readonly releases: readonly AlmRoleCommand[]; };
    readonly handles: readonly { readonly seq: number; readonly commandId: string; }[];
    readonly record: string;
    readonly receivers: readonly {
        readonly role: AlmConformanceRole;
        readonly received: string;
        readonly record: string;
    }[];
}

interface AlmRoleCommand {
    readonly role: AlmConformanceRole;
    readonly commandId: string;
}

/** One track as the pages recorded it. */
interface AlmRelayedLossTrackRun {
    readonly cell: string;
    readonly track: AlmRelayedLossTrack;
    readonly participants: readonly RecordedAlmConformanceParticipant[];
    readonly msgIds: readonly (string | undefined)[];
}

/** The sender recipe names every track's losses, handles and records in `metadata.almRelayedLoss`. */
export function hasAlmRelayedLossPin(recipe: RallarBlackBoxTestRecipe): boolean {
    return recipe.metadata?.almRelayedLoss !== undefined;
}

/**
 * A cell that pins a relayed loss fails unless some page's release reads that its armed loss rewrote a frame, which
 * only a page that relays writes. On each track, for each send its origin or a relay lost, the origin stored a repair
 * of it, for the relayed loss after it admitted a gap request for it through a relay; and each receiver either
 * delivered it, or gave it up and was told, while the origin's handle ended `receipt-exhausted` or `expired`. Every
 * other send arrived at every receiver once and in order.
 */
export function assessAlmRelayedLoss(input: AlmRelayedLossInput): readonly string[] {
    const recipe = input.sender.participant.recipe;
    const pin = recipe.metadata?.almRelayedLoss;
    if (pin === undefined) {
        return [];
    }
    const cell = typeof recipe.metadata?.scenarioId === 'string' ? recipe.metadata.scenarioId : recipe.recipeId;
    if (!isAlmRelayedLossPin(pin)) {
        return [`${cell}: the relayed loss pin does not name each track's sends, losses, handles and records.`];
    }
    const relayLost = pin.tracks.some((track) => isRelayLost(track, input.participants));
    return [
        ...(relayLost ? [] : [`${cell}: no page's armed loss rewrote a frame, so no relay lost a forward.`]),
        ...pin.tracks.flatMap((track) =>
            assessTrack({
                cell,
                track,
                participants: input.participants,
                msgIds: track.sends.map((commandId) =>
                    toText(readValue(input.participants, track.origin, commandId), 'msgId')
                )
            })
        )
    ];
}

function assessTrack(run: AlmRelayedLossTrackRun): readonly string[] {
    const { track, participants } = run;
    const lostSeqs = [
        ...(readRewrites(participants, track.origin, track.originLoss.release) >= 1 ? [track.originLoss.seq] : []),
        ...(isRelayLost(track, participants) ? [track.relayLoss.seq] : [])
    ];
    return [
        ...lostSeqs.flatMap((seq) => [...assessRepair(run, seq), ...assessEnd(run, seq)]),
        ...track.receivers.flatMap((receiver) => assessArrivals(run, receiver, lostSeqs))
    ];
}

/**
 * The origin stored a repair of the lost send. For the relayed loss it first admitted a gap request for it through a
 * relay, whose target is the next send, which revealed the gap; it repairs its own loss once its first hop refused it.
 */
function assessRepair(run: AlmRelayedLossTrackRun, seq: number): readonly string[] {
    const { cell, track, participants } = run;
    const repair = readMatched(
        readGroup(participants, track.origin, track.record, `repair-${seq}`),
        `repair-stored-${seq}`
    );
    const name = `${cell} ${track.origin}'s track: lost send ${seq}`;
    if (seq !== track.relayLoss.seq) {
        return repair === undefined ? [`${name}: the origin stored no repair of it.`] : [];
    }
    const request = readMatched(
        readGroup(participants, track.origin, track.record, `request-${seq}`),
        `gap-request-${seq}`
    );
    if (request === undefined) {
        return [`${name}: the origin admitted no gap request for it.`];
    }
    if (toText(request.data, 'nackFromPeerId') === toText(request.data, 'nackLogicalRecipientPeerId')) {
        return [`${name}: the gap request the origin admitted came from its receiver, not through a relay.`];
    }
    return repair === undefined || repair.atEpochMs < request.atEpochMs
        ? [`${name}: the origin stored no repair of it after it admitted the gap request.`]
        : [];
}

/**
 * Each receiver delivered the lost send or gave it up and was told, never both. Once one gave it up the origin's handle
 * ended `receipt-exhausted` or `expired`; with every receiver delivering it, the handle ended `acknowledged`, or its
 * receipt ran out (the maintainer's ruling of 2026-12-16, "Receipt").
 */
function assessEnd(run: AlmRelayedLossTrackRun, seq: number): readonly string[] {
    const { cell, track, participants } = run;
    const name = `${cell} ${track.origin}'s track: lost send ${seq}`;
    const msgId = run.msgIds[seq - 1];
    const ends = track.receivers.map((receiver) => {
        const delivered = msgId !== undefined &&
            readReceived(participants, receiver.role, receiver.received).includes(msgId);
        return { role: receiver.role, delivered, gaveUp: isGivenUp(participants, receiver, seq) };
    });
    const neither = ends.filter((end) => end.delivered === end.gaveUp);
    if (neither.length > 0) {
        return neither.map((end) =>
            `${name}: ${end.role} ${
                end.delivered ? 'both delivered it and gave it up' : 'neither delivered it nor gave it up and was told'
            }.`
        );
    }
    const handle = track.handles.find((candidate) => candidate.seq === seq);
    const value = handle === undefined ? undefined : readValue(participants, track.origin, handle.commandId);
    const state = toText(value, 'state');
    const failure = toText(value, 'failure.kind');
    const exhausted = state === 'failed' && failure === 'receipt-exhausted';
    const accepted = ends.some((end) => end.gaveUp)
        ? exhausted || state === 'expired'
        : state === 'acknowledged' || exhausted || state === 'expired';
    return accepted
        ? []
        : [
            `${name}: the origin's handle read ${state ?? 'no state'}${failure === undefined ? '' : ` (${failure})`} ` +
            `after ${ends.some((end) => end.gaveUp) ? 'a receiver gave it up' : 'every receiver delivered it'}.`
        ];
}

/** The receiver's arrivals of the track's sends: each once, in sequence order, all but the lost sends it gave up. */
function assessArrivals(
    run: AlmRelayedLossTrackRun,
    receiver: AlmRelayedLossTrack['receivers'][number],
    lostSeqs: readonly number[]
): readonly string[] {
    const { cell, track, participants, msgIds } = run;
    const gaveUp = lostSeqs.filter((seq) => isGivenUp(participants, receiver, seq));
    const expected = msgIds.filter((_msgId, index) => !gaveUp.includes(index + 1));
    const arrived = readReceived(participants, receiver.role, receiver.received).filter((msgId) =>
        msgIds.includes(msgId)
    );
    return arrived.length === expected.length && arrived.every((msgId, index) => msgId === expected[index])
        ? []
        : [
            `${cell} ${track.origin}'s track: ${receiver.role} received sends ${toSeqs(arrived, msgIds)}, ` +
            `not ${toSeqs(expected, msgIds)} once each in order.`
        ];
}

/** The receiver's record of the lost send matched its give-up and, where it has a listener, the skip it was told. */
function isGivenUp(
    participants: readonly RecordedAlmConformanceParticipant[],
    receiver: AlmRelayedLossTrack['receivers'][number],
    seq: number
): boolean {
    const results = toAlmJsonPathValue(
        readGroup(participants, receiver.role, receiver.record, `skipped-${seq}`),
        'results'
    );
    return Array.isArray(results) && results.length > 0 &&
        results.every((result) => toAlmJsonPathValue(result, 'result.value.matched') === true);
}

function isRelayLost(track: AlmRelayedLossTrack, participants: readonly RecordedAlmConformanceParticipant[]): boolean {
    return track.relayLoss.releases.some((release) => readRewrites(participants, release.role, release.commandId) >= 1);
}

function readRewrites(
    participants: readonly RecordedAlmConformanceParticipant[],
    role: AlmConformanceRole,
    commandId: string
): number {
    const rewrites = toAlmJsonPathValue(readValue(participants, role, commandId), 'acted.rewrite');
    return typeof rewrites === 'number' ? rewrites : 0;
}

function readReceived(
    participants: readonly RecordedAlmConformanceParticipant[],
    role: AlmConformanceRole,
    commandId: string
): readonly string[] {
    const received = toAlmJsonPathValue(readValue(participants, role, commandId), 'received');
    return Array.isArray(received) ? received.flatMap((arrival) => toText(arrival, 'msgId') ?? []) : [];
}

/** The group of a page's record, by its id; absent when the page recorded none. */
function readGroup(
    participants: readonly RecordedAlmConformanceParticipant[],
    role: AlmConformanceRole,
    commandId: string,
    groupId: string
): ApiJsonValue | undefined {
    const groups = toAlmJsonPathValue(readValue(participants, role, commandId), 'groups');
    return Array.isArray(groups) ? groups.find((group) => toText(group, 'groupId') === groupId) : undefined;
}

/** The event a child of the group matched, by the name its id ends in. */
function readMatched(
    group: ApiJsonValue | undefined,
    name: string
): { readonly atEpochMs: number; readonly data: ApiJsonValue | undefined; } | undefined {
    const results = toAlmJsonPathValue(group, 'results');
    const child = Array.isArray(results)
        ? results.find((result) => toText(result, 'originalCommandId')?.endsWith(`-${name}`) === true)
        : undefined;
    const atEpochMs = toAlmJsonPathValue(child, 'result.value.event.atEpochMs');
    return toAlmJsonPathValue(child, 'result.value.matched') === true && typeof atEpochMs === 'number'
        ? { atEpochMs, data: toAlmJsonPathValue(child, 'result.value.event.payload.data') }
        : undefined;
}

function readValue(
    participants: readonly RecordedAlmConformanceParticipant[],
    role: AlmConformanceRole,
    commandId: string
): ApiJsonValue | undefined {
    const participant = participants.find((candidate) => candidate.participant.role === role);
    const command = participant?.participant.recipe.commands.find((candidate) => candidate.commandId === commandId);
    return participant === undefined ? undefined : toRecordedAlmResultValue(participant, command);
}

function toSeqs(arrived: readonly (string | undefined)[], msgIds: readonly (string | undefined)[]): string {
    return `[${arrived.map((msgId) => msgIds.indexOf(msgId) + 1).join(', ')}]`;
}

function toText(value: ApiJsonValue | undefined, path: string): string | undefined {
    const text = toAlmJsonPathValue(value, path);
    return typeof text === 'string' ? text : undefined;
}

function isAlmRelayedLossPin(value: unknown): value is AlmRelayedLossPin {
    return isJsonRecordValue(value) && Array.isArray(value.tracks) && value.tracks.length > 0 &&
        value.tracks.every(isAlmRelayedLossTrack);
}

function isAlmRelayedLossTrack(value: unknown): value is AlmRelayedLossTrack {
    return isJsonRecordValue(value) && isRole(value.origin) && isStrings(value.sends) &&
        isJsonRecordValue(value.originLoss) && typeof value.originLoss.seq === 'number' &&
        typeof value.originLoss.release === 'string' && isJsonRecordValue(value.relayLoss) &&
        typeof value.relayLoss.seq === 'number' && Array.isArray(value.relayLoss.releases) &&
        value.relayLoss.releases.every(isRoleCommand) && Array.isArray(value.handles) &&
        value.handles.every((handle) =>
            isJsonRecordValue(handle) && typeof handle.seq === 'number' && typeof handle.commandId === 'string'
        ) && typeof value.record === 'string' && Array.isArray(value.receivers) &&
        value.receivers.every((receiver) =>
            isJsonRecordValue(receiver) && isRole(receiver.role) && typeof receiver.received === 'string' &&
            typeof receiver.record === 'string'
        );
}

function isRoleCommand(value: unknown): value is AlmRoleCommand {
    return isJsonRecordValue(value) && isRole(value.role) && typeof value.commandId === 'string';
}

function isRole(value: unknown): value is AlmConformanceRole {
    return typeof value === 'string' && isAlmConformanceRole(value);
}

function isStrings(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every((item) => typeof item === 'string');
}
