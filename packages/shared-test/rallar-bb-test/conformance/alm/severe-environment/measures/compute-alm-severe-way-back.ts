import type {
    AlmSevereDisconnection,
    AlmSevereMessageKind,
    AlmSeverePlayerRecord,
    AlmSevereReturn
} from './alm-severe-run-record.ts';
import type { AlmSevereRunDeliveries } from './compute-alm-severe-deliveries.ts';
import {
    computeAlmSevereReceiverTimeUntilNormal,
    toAlmSevereReceiverStreams,
    type AlmSevereTimeUntilNormal
} from './compute-alm-severe-time-until-normal.ts';
import {
    computeAlmSeverePlayerTimeUntilOnline,
    type AlmSevereTimeUntilOnline
} from './compute-alm-severe-time-until-online.ts';

/** One player's losses of their connection. That a page gave up and how long its triggered return took stay apart. */
export interface AlmSevereWayBack {
    readonly playerId: string;
    readonly disconnections: number;
    /** One entry per disconnection in which the page's own attempts ended; none when it never gave up. */
    readonly gaveUp: readonly AlmSevereGivingUp[];
    readonly triggeredReturns: readonly AlmSevereTriggeredReturn[];
}

export interface AlmSevereGivingUp {
    readonly atEpochMs: number;
    /** Since the connection was lost. */
    readonly afterMs: number;
    /** Below 0 for a page that gave up only after the network had returned. */
    readonly beforeNetworkReturnedMs: number;
    readonly attempts: number;
    /** Only `itself` says that the page came back without a send or a trigger. */
    readonly cameBackBy: AlmSevereReturn['by'] | 'not-back';
}

/** Both times run from the trigger, are the player's own, and end with the recovery phase. */
export interface AlmSevereTriggeredReturn {
    readonly triggeredAtEpochMs: number;
    /** Without it the return is of a page still trying as the network returned, and no measure of the press. */
    readonly gaveUpBeforeNetworkReturned: boolean;
    /** Only `trigger` gives the trigger the times below: a send of the page can connect it first. */
    readonly cameBackBy: AlmSevereReturn['by'] | 'not-back';
    readonly untilOnline: AlmSevereTimeUntilOnline;
    /** `not-judged` for a kind that no other player publishes. */
    readonly untilNormal: Readonly<Record<AlmSevereMessageKind, AlmSevereTimeUntilNormal>>;
}

export function computeAlmSevereWayBack(run: AlmSevereRunDeliveries, player: AlmSeverePlayerRecord): AlmSevereWayBack {
    const { playerId, disconnections } = player;
    const { networkReturnedAtEpochMs } = run.record;
    return {
        playerId,
        disconnections: disconnections.length,
        gaveUp: disconnections.flatMap((disconnection) => toGivingUp(disconnection, networkReturnedAtEpochMs)),
        triggeredReturns: disconnections.flatMap(({ triggeredAtEpochMs, gaveUpAtEpochMs, back }) =>
            triggeredAtEpochMs === undefined ? [] : [{
                triggeredAtEpochMs,
                gaveUpBeforeNetworkReturned: gaveUpAtEpochMs !== undefined &&
                    gaveUpAtEpochMs <= networkReturnedAtEpochMs,
                cameBackBy: back?.by ?? 'not-back',
                ...computeReturnTimes(run, playerId, triggeredAtEpochMs)
            }]
        )
    };
}

function toGivingUp(
    disconnection: AlmSevereDisconnection,
    networkReturnedAtEpochMs: number
): readonly AlmSevereGivingUp[] {
    const { atEpochMs, attempts, gaveUpAtEpochMs, back } = disconnection;
    return gaveUpAtEpochMs === undefined ? [] : [{
        atEpochMs: gaveUpAtEpochMs,
        afterMs: gaveUpAtEpochMs - atEpochMs,
        beforeNetworkReturnedMs: networkReturnedAtEpochMs - gaveUpAtEpochMs,
        attempts,
        cameBackBy: back?.by ?? 'not-back'
    }];
}

function computeReturnTimes(
    run: AlmSevereRunDeliveries,
    playerId: string,
    triggeredAtEpochMs: number
): Pick<AlmSevereTriggeredReturn, 'untilOnline' | 'untilNormal'> {
    const receiverStreams = toAlmSevereReceiverStreams(run.record).filter(({ receiver }) => receiver === playerId);
    const computeUntilNormal = (wantedKind: AlmSevereMessageKind): AlmSevereTimeUntilNormal => {
        const receiverStream = receiverStreams.find(({ kind }) => kind === wantedKind);
        return receiverStream === undefined
            ? { kind: 'not-judged' }
            : computeAlmSevereReceiverTimeUntilNormal(run, receiverStream, triggeredAtEpochMs).untilNormal;
    };
    return {
        untilOnline: computeAlmSeverePlayerTimeUntilOnline(run, playerId, triggeredAtEpochMs),
        untilNormal: { live: computeUntilNormal('live'), command: computeUntilNormal('command') }
    };
}
