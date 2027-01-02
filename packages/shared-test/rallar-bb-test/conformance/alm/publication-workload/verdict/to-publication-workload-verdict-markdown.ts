import type { PublicationWorkloadRecordedSampleAge } from '../decode-publication-workload-subscriber-figures.ts';

import type {
    PublicationWorkloadAgentClock,
    PublicationWorkloadAgeUse
} from './compute-publication-workload-clock-report.ts';
import type { PublicationWorkloadIncompleteVerdict } from './compute-publication-workload-incomplete-verdict.ts';
import type {
    PublicationWorkloadLayoutChange,
    PublicationWorkloadLayoutPhase,
    PublicationWorkloadNearLayoutChange
} from './compute-publication-workload-layout-changes.ts';
import type {
    PublicationWorkloadMissingFrame,
    PublicationWorkloadRoomVerdict
} from './compute-publication-workload-room-verdict.ts';
import type {
    PublicationWorkloadJudgedVerdict,
    PublicationWorkloadVerdict
} from './compute-publication-workload-verdict.ts';
import { toPublicationWorkloadReplicaFaultLines } from './fault/to-publication-workload-replica-fault-lines.ts';
import { toPublicationWorkloadRecordingLines } from './recordings/to-publication-workload-recording-lines.ts';

/** The record names every missing frame; a summary that listed thousands would not be read. */
const MAX_LISTED_FRAMES = 50;
/** The level of D1414, a bound of the ages' histogram. */
const ARRIVAL_LEVEL_MS = 1_000;

export function toPublicationWorkloadVerdictMarkdown(verdict: PublicationWorkloadVerdict): string {
    return `${['## Publication workload verdict', '', ...toVerdictLines(verdict)].join('\n').trimEnd()}\n`;
}

function toVerdictLines(verdict: PublicationWorkloadVerdict): readonly string[] {
    if (verdict.outcome === 'unusable') {
        return [
            '**UNUSABLE EVIDENCE**: the run is neither passed nor failed on what it left.',
            '',
            `The state of the distributed run: ${verdict.runState ?? 'not recorded'}.`,
            '',
            ...verdict.issues.map((issue) => `- ${issue}`)
        ];
    }
    return verdict.evidence === 'incomplete' ? toIncompleteLines(verdict) : toJudgedLines(verdict);
}

function toIncompleteLines(verdict: PublicationWorkloadIncompleteVerdict): readonly string[] {
    return [
        '**FAILED**, on evidence that cannot show what the run delivered.',
        '',
        ...verdict.failures.map((failure) => `- ${failure}`),
        '',
        ...toFaultLines(verdict),
        ...toListLines('What the evidence lacks:', verdict.evidenceIssues),
        ...toListLines('Not compared:', verdict.notCompared),
        ...toListLines(
            'Doubled so far:',
            verdict.duplicatesSoFar.map(({ subscriberAgentId, seqs }) =>
                `${subscriberAgentId} logged more than one copy of ${seqs.join(', ')}`
            )
        ),
        ...toMissingLines(verdict.missingSoFar),
        ...(verdict.recordings === null ? [] : ['', ...toPublicationWorkloadRecordingLines(verdict.recordings)])
    ];
}

function toFaultLines(
    { replicaFault }: PublicationWorkloadJudgedVerdict | PublicationWorkloadIncompleteVerdict
): readonly string[] {
    return replicaFault === undefined ? [] : toPublicationWorkloadReplicaFaultLines(replicaFault);
}

function toListLines(title: string, items: readonly string[]): readonly string[] {
    return items.length === 0 ? [] : [title, '', ...items.map((item) => `- ${item}`), ''];
}

function toMissingLines(compared: PublicationWorkloadIncompleteVerdict['missingSoFar']): readonly string[] {
    const missing = compared.filter(({ missingFrames }) => missingFrames > 0);
    if (compared.length === 0) {
        return [];
    }
    if (missing.length === 0) {
        return [
            `The logs of the ${compared.length} publisher and subscriber pairs compared lack none of the admitted frames.`
        ];
    }
    return [
        '### Missing so far, not final',
        '',
        'What the logs lack of the admitted frames. A log may be cut, and overtaken frames are not told apart. ' +
        'A copy whose row is named above as unreadable counts as missing.',
        '',
        ...missing.map((delivery) =>
            `- ${delivery.subscriberAgentId}: ${delivery.missingFrames} of ${delivery.publisherAgentId}, ` +
            `${delivery.arrivedFrames} of ${delivery.admittedFrames} admitted arrived` +
            (delivery.unnamedMissingFrames === 0 ? '' : `, ${delivery.unnamedMissingFrames} not named below`)
        ),
        '',
        '| Frame | Publisher | Subscriber | Sent at |',
        '| ----- | --------- | ---------- | ------- |',
        ...toFrameLines(toMissingRows(missing))
    ];
}

function toMissingRows(deliveries: PublicationWorkloadIncompleteVerdict['missingSoFar']): readonly string[] {
    return deliveries
        .flatMap(({ publisherAgentId, subscriberAgentId, missing }) =>
            missing.map(({ seq, sentAtEpochMs }) => ({ publisherAgentId, subscriberAgentId, seq, sentAtEpochMs }))
        )
        .toSorted((left, right) => left.sentAtEpochMs - right.sentAtEpochMs)
        .map(({ publisherAgentId, subscriberAgentId, seq, sentAtEpochMs }) =>
            `| ${seq} | ${publisherAgentId} | ${subscriberAgentId} | ${toTime(sentAtEpochMs)} |`
        );
}

function toJudgedLines(verdict: PublicationWorkloadJudgedVerdict): readonly string[] {
    const { figures: { configured: { parameters }, measured: { published } } } = verdict;
    const deliveries = verdict.rooms.flatMap((room) => room.deliveries);
    const lost = deliveries.reduce((total, { lostFrames }) => total + lostFrames, 0);
    const overtaken = deliveries.reduce((total, { overtakenFrames }) => total + overtakenFrames, 0);
    const notAdmitted = computeNotAdmittedFrames(deliveries);
    return [
        verdict.outcome === 'passed' ? toPassedLine(overtaken, notAdmitted) : '**FAILED**',
        '',
        ...verdict.failures.map((failure) => `- ${failure}`),
        ...(verdict.failures.length === 0 ? [] : ['']),
        `Carrier \`${parameters.carrier}\`, loss \`${parameters.loss.kind}\`. ` +
        `${published.admittedFrames + notAdmitted} frames submitted, ${published.admittedFrames} admitted, ` +
        `${published.droppedSends ?? 0} sends dropped by the fault, ` +
        `${lost} lost and ${overtaken} overtaken over ${deliveries.length} publisher and subscriber pairs.`,
        '',
        ...toFaultLines(verdict),
        ...verdict.rooms.flatMap(toRoomLines),
        ...toClockLines(verdict.clocks),
        ...toArrivalTimeLines(verdict),
        ...toAgeLines(verdict.ages),
        ...toPublicationWorkloadRecordingLines(verdict.recordings)
    ];
}

/** Each publisher's own, which every delivery of it repeats. */
function computeNotAdmittedFrames(deliveries: PublicationWorkloadRoomVerdict['deliveries']): number {
    return [
        ...new Map(deliveries.map(({ publisherAgentId, notAdmittedFrames }) => [publisherAgentId, notAdmittedFrames]))
    ]
        .reduce((total, [, notAdmittedFrames]) => total + notAdmittedFrames, 0);
}

function toPassedLine(overtaken: number, notAdmitted: number): string {
    const delivered = overtaken === 0
        ? 'every admitted frame a subscriber was owed reached it exactly once'
        : `no frame was lost or doubled; ${overtaken} deliveries were overtaken by a newer frame`;
    return `**PASSED**: ${delivered}${notAdmitted === 0 ? '' : `; ${notAdmitted} frames were never admitted`}.`;
}

function toRoomLines(room: PublicationWorkloadRoomVerdict): readonly string[] {
    const lost = toListedFrames(room, ({ lost: frames }) => frames, () => '');
    const overtaken = toListedFrames(
        room,
        (delivery) => delivery.overtaken,
        ({ skippedByAgentId }) => skippedByAgentId
    );
    if (room.deliveries.every(({ lostFrames, overtakenFrames }) => lostFrames + overtakenFrames === 0)) {
        return [];
    }
    return [
        ...toLostLines(room, lost),
        ...toOvertakenLines(room, overtaken),
        'A page logs no cause of a layout change: that is in the server\'s log.',
        '',
        '| Layout | Planned, first to last page | Accepted, first to last page |',
        '| ------ | --------------------------- | ---------------------------- |',
        ...room.layoutChanges.map(({ version, planned, accepted }: PublicationWorkloadLayoutChange) =>
            `| ${version} | ${toPhaseText(planned)} | ${toPhaseText(accepted)} |`
        ),
        ''
    ];
}

function toLostLines(room: PublicationWorkloadRoomVerdict, lost: readonly ListedFrame[]): readonly string[] {
    const subscriberCount = new Set(room.deliveries.map(({ subscriberAgentId }) => subscriberAgentId)).size;
    return lost.length === 0 ? [] : [
        `### Lost frames in ${room.group.groupId}`,
        '',
        room.admissionLoggingSubscriberCount === 0
            ? 'No subscriber\'s page logged its admissions, so no missing frame could be shown to be overtaken.'
            : `${room.admissionLoggingSubscriberCount} of the ${subscriberCount} subscribers' pages logged their ` +
                'admissions, and no log proves that these were skips.',
        '',
        '| Frame | Publisher | Subscriber | Sent at | Layout before | Layout after |',
        '| ----- | --------- | ---------- | ------- | ------------- | ------------ |',
        ...toFrameLines(lost.map(({ row }) => row)),
        ''
    ];
}

function toOvertakenLines(room: PublicationWorkloadRoomVerdict, overtaken: readonly ListedFrame[]): readonly string[] {
    return overtaken.length === 0 ? [] : [
        `### Overtaken frames in ${room.group.groupId}`,
        '',
        'Not received and not lost: a page that held a newer frame refused each, here or above the subscriber.',
        '',
        ...room.deliveries.filter(({ overtakenFrames }) => overtakenFrames > 0).map((delivery) =>
            `- ${delivery.subscriberAgentId}: ${delivery.overtakenFrames} of ${delivery.publisherAgentId}`
        ),
        '',
        '| Frame | Publisher | Subscriber | Sent at | Layout before | Layout after | Skipped by |',
        '| ----- | --------- | ---------- | ------- | ------------- | ------------ | ---------- |',
        ...toFrameLines(overtaken.map(({ row, skippedBy }) => `${row} ${skippedBy} |`)),
        ''
    ];
}

interface ListedFrame {
    readonly row: string;
    readonly skippedBy: string;
}

function toListedFrames<TFrame extends PublicationWorkloadMissingFrame>(
    room: PublicationWorkloadRoomVerdict,
    toFrames: (delivery: PublicationWorkloadRoomVerdict['deliveries'][number]) => readonly TFrame[],
    toSkippedBy: (frame: TFrame) => string
): readonly ListedFrame[] {
    return room.deliveries
        .flatMap((delivery) => toFrames(delivery).map((frame) => ({ delivery, frame })))
        .toSorted((left, right) => left.frame.sentAtEpochMs - right.frame.sentAtEpochMs)
        .map(({ delivery, frame }) => ({
            row: `| ${frame.seq} | ${delivery.publisherAgentId} | ${delivery.subscriberAgentId} | ` +
                `${toTime(frame.sentAtEpochMs)} | ${toNearText(frame.layoutChangeBefore)} | ` +
                `${toNearText(frame.layoutChangeAfter)} |`,
            skippedBy: toSkippedBy(frame)
        }));
}

function toFrameLines(rows: readonly string[]): readonly string[] {
    return rows.length <= MAX_LISTED_FRAMES
        ? rows
        : [...rows.slice(0, MAX_LISTED_FRAMES), '', `${rows.length - MAX_LISTED_FRAMES} more are in the record.`];
}

function toClockLines(clocks: readonly PublicationWorkloadAgentClock[]): readonly string[] {
    const measured = clocks.flatMap(({ agentId, readings, drift }) =>
        readings === null ? [] : [{ agentId, before: readings.before, drift }]
    );
    if (measured.length === 0) {
        return ['Every time above is on an agent\'s own clock.', ''];
    }
    return [
        '### Clocks against the API\'s',
        '',
        '| Agent | Offset | Uncertainty | Drift over the window |',
        '| ----- | ------ | ----------- | --------------------- |',
        ...measured.map(({ agentId, before, drift }) =>
            `| ${agentId} | ${before.offsetMs} ms | ${before.uncertaintyMs} ms | ${
                drift === null
                    ? 'no second reading'
                    : `${drift.driftMs} ms, ${drift.withinUncertainty ? 'within' : 'beyond'} ${drift.uncertaintyMs} ms`
            } |`
        ),
        ''
    ];
}

/** The 95 % range of all the frames delivered, and the subscribers above the level of D1414. Nothing judges it. */
function toArrivalTimeLines({ ages, figures }: PublicationWorkloadJudgedVerdict): readonly string[] {
    const { delivered, rooms } = figures.measured;
    // Without the API's clock an age is the difference of two agents' clocks.
    if (ages.length === 0 || delivered.sampleAgeMs.kind !== 'recorded') {
        return [];
    }
    const late = rooms.flatMap(({ subscribers }) => subscribers).flatMap(({ agentId, sampleAgeMs }) =>
        sampleAgeMs.kind === 'recorded' && sampleAgeMs.p95.atMost > ARRIVAL_LEVEL_MS
            ? [`${agentId} (${toRangeText(sampleAgeMs.p95)})`]
            : []
    );
    return [
        `95 % of the frames arrived within: ${toRangeText(delivered.sampleAgeMs.p95)}. ` +
        `Subscribers over ${ARRIVAL_LEVEL_MS / 1_000} s: ${late.length === 0 ? 'none' : late.join(', ')}.`,
        ''
    ];
}

function toRangeText({ atLeast, atMost }: PublicationWorkloadRecordedSampleAge['p95']): string {
    return atLeast === atMost ? `${atMost} ms` : `${atLeast} to ${atMost} ms`;
}

function toAgeLines(ages: readonly PublicationWorkloadAgeUse[]): readonly string[] {
    const unusable = ages.filter(({ percentilesUsable }) => !percentilesUsable);
    return unusable.length === 0 ? [] : [
        '### Ages',
        '',
        'These subscribers\' age percentiles are not usable: ages below zero stand in them as 0.',
        '',
        ...unusable.map((
            { subscriberAgentId, zeroedSamples, lowestAgeMs, uncertaintyMs, lowestAgeWithinUncertainty }
        ) => `- ${subscriberAgentId}: ${zeroedSamples} ages read as 0, the lowest ${lowestAgeMs} ms, ` +
            `${lowestAgeWithinUncertainty ? 'within' : 'beyond'} the two agents' ${uncertaintyMs} ms.`
        ),
        ''
    ];
}

function toNearText(change: PublicationWorkloadNearLayoutChange | null): string {
    return change === null ? 'none' : `v${change.version}, ${change.firstSeenAfterSendMs} ms from the send`;
}

function toPhaseText({ agentCount, firstEpochMs, lastEpochMs }: PublicationWorkloadLayoutPhase): string {
    return firstEpochMs === null || lastEpochMs === null
        ? 'none'
        : `${toTime(firstEpochMs)} to ${toTime(lastEpochMs)}, ${agentCount} pages`;
}

function toTime(epochMs: number): string {
    return new Date(epochMs).toISOString();
}
