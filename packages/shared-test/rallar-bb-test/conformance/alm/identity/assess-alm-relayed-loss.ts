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
    readonly originLoss: AlmArmedLoss & { readonly seq: number; };
    readonly relayLoss: {
        readonly seq: number;
        readonly losses: readonly (AlmArmedLoss & { readonly role: AlmConformanceRole; })[];
    };
    readonly handles: readonly { readonly seq: number; readonly commandId: string; }[];
    readonly record: string;
    readonly receivers: readonly {
        readonly role: AlmConformanceRole;
        readonly received: string;
        readonly record: string;
    }[];
}

/** A page's arm and release of one loss, by their command ids. */
interface AlmArmedLoss {
    readonly arm: string;
    readonly release: string;
}

/** One track as the pages recorded it. */
interface AlmRelayedLossTrackRun {
    readonly name: string;
    readonly track: AlmRelayedLossTrack;
    readonly participants: readonly RecordedAlmConformanceParticipant[];
    readonly msgIds: readonly (string | undefined)[];
}

/** The sender recipe names every track's losses, handles and records in `metadata.almRelayedLoss`. */
export function hasAlmRelayedLossPin(recipe: RallarBlackBoxTestRecipe): boolean {
    return recipe.metadata?.almRelayedLoss !== undefined;
}

/**
 * A cell that pins a relayed loss fails unless, in some track, a relay really lost a forward: its release read more
 * rewrites than its arm, since a page's count adds up over the whole cell. On each track every receiver delivered each
 * send once, or gave it up and was told, never both and never neither; delivered them in order; and delivered the last
 * send. A lost send's handle never reads `acknowledged` once a receiver gave it up, and the origin stored a repair of
 * each send it or a relay really lost. Which end each lost send took, repair or give-up, is recorded, not judged. A
 * slow origin that stores no repair before the send expires fails the last demand: that is the known sender slowness.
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
        ...(relayLost
            ? []
            : [`${cell}: no relay's release read more rewrites than its arm, so no relay lost a forward.`]),
        ...pin.tracks.flatMap((track) =>
            assessTrack({
                name: `${cell} ${track.origin}'s track`,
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
        ...(hasActed(participants, track.origin, track.originLoss) ? [track.originLoss.seq] : []),
        ...(isRelayLost(track, participants) ? [track.relayLoss.seq] : [])
    ];
    return [
        ...track.receivers.flatMap((receiver) => assessArrivals(run, receiver)),
        ...track.handles.flatMap((handle) => assessHandle(run, handle)),
        ...lostSeqs.flatMap((seq) => assessRepair(run, seq))
    ];
}

/** The receiver delivered each send once or gave it up and was told, never both, in order, and the last one. */
function assessArrivals(
    run: AlmRelayedLossTrackRun,
    receiver: AlmRelayedLossTrack['receivers'][number]
): readonly string[] {
    const { name, participants, msgIds } = run;
    const arrived = readReceived(participants, receiver.role, receiver.received).flatMap((msgId) => {
        const seq = msgIds.indexOf(msgId) + 1;
        return seq === 0 ? [] : [seq];
    });
    const ends = msgIds.flatMap((_msgId, index) => {
        const seq = index + 1;
        const delivered = arrived.filter((arrival) => arrival === seq).length;
        const told = isGivenUp(participants, receiver, seq);
        return delivered === 1 && !told || delivered === 0 && told
            ? []
            : [`${name}: ${receiver.role} delivered send ${seq} ${delivered} times and was ${
                told ? '' : 'not '
            }told it was given up.`];
    });
    const ordered = arrived.every((seq, index) => index === 0 || seq >= arrived[index - 1]!);
    return [
        ...ends,
        ...(ordered ? [] : [`${name}: ${receiver.role} delivered sends [${arrived.join(', ')}], not in order.`]),
        ...(arrived.includes(msgIds.length) ? [] : [`${name}: ${receiver.role} did not deliver the last send.`])
    ];
}

/** A send a receiver gave up is not acknowledged by its origin's handle. */
function assessHandle(run: AlmRelayedLossTrackRun, handle: AlmRelayedLossTrack['handles'][number]): readonly string[] {
    const { name, track, participants } = run;
    const givenUp = track.receivers.some((receiver) => isGivenUp(participants, receiver, handle.seq));
    const state = toText(readValue(participants, track.origin, handle.commandId), 'state');
    return givenUp && state === 'acknowledged'
        ? [`${name}: send ${handle.seq}'s handle read acknowledged after a receiver gave it up.`]
        : [];
}

/** The origin stored a repair of a send it or a relay really lost, whenever and however it was asked. */
function assessRepair(run: AlmRelayedLossTrackRun, seq: number): readonly string[] {
    const { name, track, participants } = run;
    const repair = toAlmJsonPathValue(
        readGroup(readValue(participants, track.origin, track.record), `repair-${seq}`),
        'results'
    );
    const stored = Array.isArray(repair) &&
        repair.some((result) => toAlmJsonPathValue(result, 'result.value.matched') === true);
    return stored ? [] : [`${name}: lost send ${seq}: the origin stored no repair of it.`];
}

/** The receiver's record of the lost send matched its give-up and, where it has a listener, the skip it was told. */
function isGivenUp(
    participants: readonly RecordedAlmConformanceParticipant[],
    receiver: AlmRelayedLossTrack['receivers'][number],
    seq: number
): boolean {
    const results = toAlmJsonPathValue(
        readGroup(readValue(participants, receiver.role, receiver.record), `skipped-${seq}`),
        'results'
    );
    return Array.isArray(results) && results.length > 0 &&
        results.every((result) => toAlmJsonPathValue(result, 'result.value.matched') === true);
}

function isRelayLost(track: AlmRelayedLossTrack, participants: readonly RecordedAlmConformanceParticipant[]): boolean {
    return track.relayLoss.losses.some((loss) => hasActed(participants, loss.role, loss));
}

/** The release read more rewrites than the arm: this loss, not an earlier one under the same fault id, took a frame. */
function hasActed(
    participants: readonly RecordedAlmConformanceParticipant[],
    role: AlmConformanceRole,
    loss: AlmArmedLoss
): boolean {
    return readRewrites(participants, role, loss.release) > readRewrites(participants, role, loss.arm);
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
function readGroup(record: ApiJsonValue | undefined, groupId: string): ApiJsonValue | undefined {
    const groups = toAlmJsonPathValue(record, 'groups');
    return Array.isArray(groups) ? groups.find((group) => toText(group, 'groupId') === groupId) : undefined;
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
        isArmedLoss(value.originLoss) && isJsonRecordValue(value.relayLoss) &&
        typeof value.relayLoss.seq === 'number' && Array.isArray(value.relayLoss.losses) &&
        value.relayLoss.losses.every((loss) => isJsonRecordValue(loss) && isRole(loss.role) && isArmedLoss(loss)) &&
        Array.isArray(value.handles) &&
        value.handles.every((handle) =>
            isJsonRecordValue(handle) && typeof handle.seq === 'number' && typeof handle.commandId === 'string'
        ) && typeof value.record === 'string' && Array.isArray(value.receivers) &&
        value.receivers.every((receiver) =>
            isJsonRecordValue(receiver) && isRole(receiver.role) && typeof receiver.received === 'string' &&
            typeof receiver.record === 'string'
        );
}

function isArmedLoss(value: unknown): value is AlmArmedLoss {
    return isJsonRecordValue(value) && typeof value.arm === 'string' && typeof value.release === 'string';
}

function isRole(value: unknown): value is AlmConformanceRole {
    return typeof value === 'string' && isAlmConformanceRole(value);
}

function isStrings(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every((item) => typeof item === 'string');
}
