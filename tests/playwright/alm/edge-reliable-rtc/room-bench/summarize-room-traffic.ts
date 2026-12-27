import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { EDGE_TRIAL_DATA_TYPE_ID } from '../edge-trial-contract.ts';
import { computeEdgeTrialFigures } from '../run/compute-edge-trial-figures.ts';
import { CONTROL_ACK_TYPE } from '../run/compute-edge-trial-load-figures.ts';
import { computeEdgeTrialMessageOutcomes } from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';
import { FIRST_COPY_ENDS_MS } from './compute-long-tail-cause.ts';

/**
 * What one message costs the room and its busiest page, for stored runs of any size:
 * `summarize-room-traffic.ts <directory of run JSON files>...`, one JSON line for each run.
 */

interface RoomResends {
    readonly judgedMessages: number;
    readonly resentMessages: number;
    /** Every page that stayed had the message when its first resend left. */
    readonly needlesslyResent: number;
}

interface RoomTraffic extends RoomResends {
    readonly condition: string;
    readonly pages: number;
    readonly seed: number;
    readonly messages: number;
    readonly messagesPerSecond: number;
    readonly recipients: number;
    readonly dataFrames: number;
    readonly ackFrames: number;
    readonly ackFramesPerRecipient: number;
    readonly rtcBytes: number;
    readonly ackByteShare: number;
    readonly busiestPage: string;
    readonly busiestBytesPerMessage: number;
    readonly busiestFramesPerMessage: number;
    readonly busiestAckShare: number;
    readonly pairs: number;
    readonly missed: number;
    readonly givenTwice: number;
    readonly falselyAcknowledged: number;
    readonly falselyFailed: number;
    readonly failedByLeaver: number;
    readonly failedJoins: number;
    readonly refusals: string;
    readonly errors: string;
}

interface PageLoad {
    readonly name: string;
    /** Messages that any page sent while this one was in the room. */
    readonly messagesSeen: number;
    readonly dataBytes: number;
    readonly ackBytes: number;
    readonly frames: number;
}

for (const directory of process.argv.slice(2)) {
    for (const name of (await readdir(directory)).filter((file) => file.endsWith('.json')).sort()) {
        const run = JSON.parse(await readFile(join(directory, name), 'utf8')) as EdgeTrialRun;
        console.log(JSON.stringify({ name, ...computeRoomTraffic(run) }));
    }
}

function computeRoomTraffic(run: EdgeTrialRun): RoomTraffic {
    const { participants, input } = run;
    const figures = computeEdgeTrialFigures(run);
    const sends = participants.flatMap((participant) => participant.sends).filter(({ audience }) =>
        audience.length > 0
    );
    const messages = sends.length;
    const recipients = sends.reduce((sum, { audience }) => sum + audience.length, 0) / messages;
    const loads = participants.map((participant) => toPageLoad(participant, sends.map(({ atMs }) => atMs)));
    const sum = (field: 'dataBytes' | 'ackBytes') => loads.reduce((total, load) => total + load[field], 0) / messages;
    // A page that saw few messages says little about one.
    const busiest = loads.filter(({ messagesSeen }) => messagesSeen >= messages / 2)
        .map((load) => ({ ...load, bytesPerMessage: (load.dataBytes + load.ackBytes) / load.messagesSeen }))
        .reduce((left, right) => right.bytesPerMessage > left.bytesPerMessage ? right : left);
    return {
        condition: input.condition,
        pages: input.pageCount,
        seed: input.seed,
        messages,
        messagesPerSecond: messages / input.durationMs * 1_000,
        recipients,
        dataFrames: figures.dataFramesPerMessage,
        ackFrames: figures.ackFramesPerMessage,
        ackFramesPerRecipient: figures.ackFramesPerMessage / recipients,
        rtcBytes: figures.bytesPerMessage,
        ackByteShare: sum('ackBytes') / (sum('ackBytes') + sum('dataBytes')),
        busiestPage: busiest.name,
        busiestBytesPerMessage: busiest.bytesPerMessage,
        busiestFramesPerMessage: busiest.frames / busiest.messagesSeen,
        busiestAckShare: busiest.ackBytes / (busiest.ackBytes + busiest.dataBytes),
        ...computeResends(run),
        pairs: figures.pairs,
        missed: figures.missed,
        givenTwice: figures.duplicates,
        falselyAcknowledged: figures.falselyAcknowledged,
        falselyFailed: figures.falselyFailed,
        failedByLeaver: figures.failedByLeaver,
        failedJoins: run.failedJoins.length,
        refusals: JSON.stringify(figures.refusals),
        errors: JSON.stringify(figures.errors)
    };
}

function toPageLoad(participant: EdgeTrialParticipant, sentAtMs: readonly number[]): PageLoad {
    const { name, joinedAtMs, leftAtMs = Infinity, sentFrames } = participant;
    const counts = Object.entries(sentFrames);
    const data = sentFrames[EDGE_TRIAL_DATA_TYPE_ID] ?? { frames: 0, bytes: 0 };
    const acks = counts.filter(([typeId]) => CONTROL_ACK_TYPE.test(typeId)).map(([, count]) => count);
    return {
        name,
        messagesSeen: sentAtMs.filter((atMs) => atMs >= joinedAtMs && atMs < leftAtMs).length,
        dataBytes: data.bytes,
        ackBytes: acks.reduce((total, { bytes }) => total + bytes, 0),
        frames: data.frames + acks.reduce((total, { frames }) => total + frames, 0)
    };
}

/** How often a sender repeated a message over RTC, and how often every page that stayed already had it. */
function computeResends(run: EdgeTrialRun): RoomResends {
    const framesByPage = new Map(run.participants.map(({ sessionId, framesSent }) => [sessionId, framesSent]));
    const outcomes = computeEdgeTrialMessageOutcomes(run);
    const resends = outcomes.flatMap(({ key, senderId, sentAtMs, pairOutcomes }) => {
        const first = framesByPage.get(senderId)!.find(({ keys, atMs }) =>
            keys.includes(key) && atMs > sentAtMs + FIRST_COPY_ENDS_MS
        );
        const isNeedless = first !== undefined &&
            pairOutcomes.every(({ arrival }) => arrival !== undefined && sentAtMs + arrival.afterMs < first.atMs);
        return first === undefined ? [] : [{ isNeedless }];
    });
    return {
        judgedMessages: outcomes.length,
        resentMessages: resends.length,
        needlesslyResent: resends.filter(({ isNeedless }) => isNeedless).length
    };
}
