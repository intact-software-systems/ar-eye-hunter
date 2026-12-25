import type { AlmSevereJudgedPhaseName, AlmSevereMessageKind, AlmSevereRunRecord } from './alm-severe-run-record.ts';
import { computeAlmSevereRunDeliveries, type AlmSevereRunDeliveries } from './compute-alm-severe-deliveries.ts';
import {
    ALM_SEVERE_JUDGED_PHASES,
    computeAlmSevereChargedRetryMeasures,
    computeAlmSevereDeliveryMeasures,
    type AlmSevereChargedRetryMeasure,
    type AlmSevereDeliveryMeasure
} from './compute-alm-severe-delivery-measures.ts';
import {
    computeAlmSeverePlayerSlots,
    computeAlmSevereRoomSlots,
    type AlmSevereJudgedSlot,
    type AlmSevereOnlineVerdict
} from './compute-alm-severe-online-slots.ts';
import { computeAlmSevereShare, type AlmSevereShare } from './compute-alm-severe-share.ts';
import {
    computeAlmSevereReceiverTimeUntilNormal,
    computeAlmSevereSlowestTimeUntilNormal,
    toAlmSevereReceiverStreams,
    type AlmSevereReceiverTimeUntilNormal,
    type AlmSevereTimeUntilNormal
} from './compute-alm-severe-time-until-normal.ts';
import {
    computeAlmSevereRoomTimeUntilOnline,
    type AlmSevereRoomTimeUntilOnline
} from './compute-alm-severe-time-until-online.ts';
import { computeAlmSevereWayBack, type AlmSevereWayBack } from './compute-alm-severe-way-back.ts';

/** Every measure of one run. Each is a value, also where there was nothing to measure, so none is read as 0. */
export interface AlmSevereRunMeasures {
    /** By phase, then stream, then receiver. */
    readonly deliveries: readonly AlmSevereDeliveryMeasure[];
    readonly chargedRetries: readonly AlmSevereChargedRetryMeasure[];
    readonly online: AlmSevereOnlineMeasure;
    readonly recovery: AlmSevereRecoveryMeasure;
    /** One entry per player. */
    readonly wayBack: readonly AlmSevereWayBack[];
}

export interface AlmSevereOnlineMeasure {
    readonly room: readonly AlmSevereOnlineShare[];
    readonly players: readonly Readonly<{ playerId: string; phases: readonly AlmSevereOnlineShare[]; }>[];
}

/** The slots of one phase, counted from its start; a last one that the phase's end cuts short is not among them. */
export interface AlmSevereOnlineShare {
    readonly phase: AlmSevereJudgedPhaseName;
    readonly online: number;
    readonly offline: number;
    readonly notJudged: number;
    readonly onlineOverJudged: AlmSevereShare;
}

/** From the network's return. */
export interface AlmSevereRecoveryMeasure {
    readonly untilOnline: AlmSevereRoomTimeUntilOnline;
    /** The room's, which is that of its slowest receiver. */
    readonly untilNormal: Readonly<Record<AlmSevereMessageKind, AlmSevereTimeUntilNormal>>;
    readonly receivers: readonly AlmSevereReceiverTimeUntilNormal[];
}

export function computeAlmSevereRunMeasures(record: AlmSevereRunRecord): AlmSevereRunMeasures {
    const run = computeAlmSevereRunDeliveries(record);
    return {
        deliveries: computeAlmSevereDeliveryMeasures(run),
        chargedRetries: computeAlmSevereChargedRetryMeasures(record),
        online: computeOnline(run),
        recovery: computeRecovery(run),
        wayBack: record.players.map((player) => computeAlmSevereWayBack(run, player))
    };
}

function computeOnline(run: AlmSevereRunDeliveries): AlmSevereOnlineMeasure {
    const { phases, players } = run.record;
    return {
        room: ALM_SEVERE_JUDGED_PHASES.map((phase) =>
            computeOnlineShare(phase, computeAlmSevereRoomSlots(run, phases[phase]))
        ),
        players: players.map(({ playerId }) => ({
            playerId,
            phases: ALM_SEVERE_JUDGED_PHASES.map((phase) =>
                computeOnlineShare(phase, computeAlmSeverePlayerSlots(run, playerId, phases[phase]))
            )
        }))
    };
}

function computeOnlineShare(
    phase: AlmSevereJudgedPhaseName,
    slots: readonly AlmSevereJudgedSlot[]
): AlmSevereOnlineShare {
    const count = (wanted: AlmSevereOnlineVerdict): number => slots.filter(({ verdict }) => verdict === wanted).length;
    const online = count('online');
    const offline = count('offline');
    return {
        phase,
        online,
        offline,
        notJudged: count('not-judged'),
        onlineOverJudged: computeAlmSevereShare(online, online + offline)
    };
}

function computeRecovery(run: AlmSevereRunDeliveries): AlmSevereRecoveryMeasure {
    const receivers = toAlmSevereReceiverStreams(run.record).map((receiverStream) =>
        computeAlmSevereReceiverTimeUntilNormal(run, receiverStream, run.record.networkReturnedAtEpochMs)
    );
    const computeSlowest = (wantedKind: AlmSevereMessageKind): AlmSevereTimeUntilNormal =>
        computeAlmSevereSlowestTimeUntilNormal(
            receivers.filter(({ kind }) => kind === wantedKind).map(({ untilNormal }) => untilNormal)
        );
    return {
        untilOnline: computeAlmSevereRoomTimeUntilOnline(run),
        untilNormal: { live: computeSlowest('live'), command: computeSlowest('command') },
        receivers
    };
}
