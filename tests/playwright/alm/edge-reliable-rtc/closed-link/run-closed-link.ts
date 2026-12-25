import type { Page } from '@playwright/test';

import { evaluateTrialPage } from '../run/evaluate-trial-page.ts';
import {
    isSameLink,
    selectLinkToClose,
    type ClosedLinkEffect,
    type EdgeTrialLayout,
    type EdgeTrialLinkChoice,
    type EdgeTrialPair
} from './narrow-send-path.ts';
import { UdpLinkCut } from './udp-link-cut.ts';

/** The probe runs this long over the open link first, so its losses can be told from those of a closed one. */
const PROBE_LEAD_MS = 5_000;

export interface ClosedLinkPlan {
    /** `closed`: one page ends the connection and the other hears of it. `silent`: its packets vanish, and nobody is told. */
    readonly fault: 'closed' | 'silent';
    readonly choice: EdgeTrialLinkChoice;
    readonly closeAfterMs: number;
    readonly holdMs: number;
    /** 0 sends no probe. */
    readonly probeIntervalMs: number;
}

export interface ClosedLinkRecord {
    /** Computed from the layout in force when the link was closed. */
    readonly effect: ClosedLinkEffect;
    readonly probePair: EdgeTrialPair;
    readonly closedAtMs: number;
    readonly releasedAtMs: number;
}

export interface RunClosedLinkInput {
    readonly plan: ClosedLinkPlan;
    readonly startedAtMs: number;
    readonly readPage: (sessionId: string) => Page;
    readonly readLayout: () => Promise<EdgeTrialLayout>;
    /** The sessions that must stay in the room for the record to mean anything. */
    readonly keepPresent: (sessionIds: readonly string[]) => void;
}

/** Closes one link of the room's layout for a time, and sends the probe along a path that used it. */
export async function runClosedLink(input: RunClosedLinkInput): Promise<ClosedLinkRecord> {
    const { plan, readPage } = input;
    await waitUntil(input.startedAtMs + plan.closeAfterMs - PROBE_LEAD_MS);
    const { effect, probePair } = await startProbeOverSettledLink(input);
    const [left, right] = effect.link;
    const cut = plan.fault === 'silent'
        ? new UdpLinkCut(await evaluateTrialPage(readPage(left), 'readLinkPorts', right))
        : undefined;
    await Promise.all([
        evaluateTrialPage(readPage(left), 'holdLink', right),
        evaluateTrialPage(readPage(right), 'holdLink', left)
    ]);
    const closedAtMs = Date.now();
    try {
        await (cut === undefined ? evaluateTrialPage(readPage(left), 'disconnectLink', right) : cut.start());
        await waitUntil(closedAtMs + plan.holdMs);
    }
    finally {
        await cut?.stop();
    }
    const releasedAtMs = Date.now();
    await Promise.all([
        evaluateTrialPage(readPage(left), 'releaseLink', right),
        evaluateTrialPage(readPage(right), 'releaseLink', left)
    ]);
    return { effect, probePair, closedAtMs, releasedAtMs };
}

/** A layout that changes while the probe starts may no longer use the link, so the choice is made again. */
async function startProbeOverSettledLink(
    input: RunClosedLinkInput
): Promise<Pick<ClosedLinkRecord, 'effect' | 'probePair'>> {
    const { plan, readPage, readLayout, keepPresent } = input;
    for (;;) {
        const layout = await readLayout();
        const effect = selectLinkToClose(layout, plan.choice);
        if (effect === undefined) {
            throw new Error(`No link of the layout is a ${plan.choice} link: ${JSON.stringify(layout)}`);
        }
        const probePair = selectProbePair(effect, plan.choice);
        keepPresent([...effect.link, probePair.from, probePair.to]);
        const probePage = readPage(probePair.from);
        if (plan.probeIntervalMs > 0) {
            await evaluateTrialPage(probePage, 'startProbe', {
                toSessionId: probePair.to,
                intervalMs: plan.probeIntervalMs
            });
        }
        await waitUntil(Date.now() + PROBE_LEAD_MS);
        if (JSON.stringify(await readLayout()) === JSON.stringify(layout)) {
            return { effect, probePair };
        }
        await evaluateTrialPage(probePage, 'stopProbe');
    }
}

/** A pair of which neither end is on the link, where there is one: such a sender cannot know that the link is closed. */
function selectProbePair(
    { link, deadEndPairs, pathPairs }: ClosedLinkEffect,
    choice: EdgeTrialLinkChoice
): EdgeTrialPair {
    const pairs = (choice === 'dead-end' ? deadEndPairs : pathPairs).filter(({ from, to }) =>
        !isSameLink([from, to], link)
    );
    return pairs.find(({ from, to }) => !link.includes(from) && !link.includes(to)) ??
        pairs.find(({ from }) => !link.includes(from)) ?? pairs[0] ?? { from: link[0], to: link[1] };
}

async function waitUntil(atMs: number): Promise<void> {
    await new Promise((settle) => setTimeout(settle, Math.max(0, atMs - Date.now())));
}
