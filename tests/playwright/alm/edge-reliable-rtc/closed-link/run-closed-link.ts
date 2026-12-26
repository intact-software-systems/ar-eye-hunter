import type { EdgeTrialPage } from '../edge-trial-contract.ts';
import {
    selectLinkToClose,
    selectProbePair,
    type ClosedLinkEffect,
    type EdgeTrialLayout,
    type EdgeTrialLinkChoice,
    type EdgeTrialPair
} from './narrow-send-path.ts';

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

/** The plan as both commands take it from their options; times in seconds but the probe's. */
export function toClosedLinkPlan(options: {
    readonly fault: string;
    readonly choice: string;
    readonly closeAfterSeconds: string;
    readonly closeForSeconds: string;
    readonly probeIntervalMs: string;
}): ClosedLinkPlan {
    const { fault, choice } = options;
    if ((fault !== 'closed' && fault !== 'silent') || (choice !== 'dead-end' && choice !== 'busiest')) {
        throw new Error(`A link is closed or silent, and chosen as dead-end or busiest, and not ${fault}, ${choice}`);
    }
    return {
        fault,
        choice,
        closeAfterMs: Number(options.closeAfterSeconds) * 1_000,
        holdMs: Number(options.closeForSeconds) * 1_000,
        probeIntervalMs: Number(options.probeIntervalMs)
    };
}

/** One page of the room, in a browser or on the bench. */
export interface ClosedLinkPage {
    readonly holdLink: (peerId: string) => void | Promise<void>;
    readonly disconnectLink: (peerId: string) => void | Promise<void>;
    readonly releaseLink: (peerId: string) => Promise<void>;
    readonly startProbe: (input: Parameters<EdgeTrialPage['startProbe']>[0]) => void | Promise<void>;
    readonly stopProbe: () => void | Promise<void>;
}

/** Drops every packet between two pages, whom nobody tells. */
export interface SilentLinkCut {
    stop(): void | Promise<void>;
}

export interface RunClosedLinkInput {
    readonly plan: ClosedLinkPlan;
    readonly startedAtMs: number;
    readonly nowMs: () => number;
    readonly waitUntil: (atMs: number) => Promise<void>;
    readonly getPage: (sessionId: string) => ClosedLinkPage;
    readonly readLayout: () => Promise<EdgeTrialLayout>;
    /** Prepares the cut while the link is still open, and answers what starts it. */
    readonly prepareCut: (link: EdgeTrialPair) => Promise<() => Promise<SilentLinkCut>>;
    /** The sessions that must stay in the room for the record to mean anything. */
    readonly keepPresent: (sessionIds: readonly string[]) => void;
}

/** Closes one link of the room's layout for a time, and sends the probe along a path that used it. */
export async function runClosedLink(input: RunClosedLinkInput): Promise<ClosedLinkRecord> {
    const { plan, getPage, nowMs, waitUntil } = input;
    await waitUntil(input.startedAtMs + plan.closeAfterMs - PROBE_LEAD_MS);
    const { effect, probePair } = await startProbeOverSettledLink(input);
    const [left, right] = effect.link;
    const startCut = plan.fault === 'silent' ? await input.prepareCut({ from: left, to: right }) : undefined;
    await Promise.all([getPage(left).holdLink(right), getPage(right).holdLink(left)]);
    const closedAtMs = nowMs();
    const cut = await startCut?.();
    try {
        if (cut === undefined) {
            await getPage(left).disconnectLink(right);
        }
        await waitUntil(closedAtMs + plan.holdMs);
    }
    finally {
        await cut?.stop();
    }
    const releasedAtMs = nowMs();
    await Promise.all([getPage(left).releaseLink(right), getPage(right).releaseLink(left)]);
    return { effect, probePair, closedAtMs, releasedAtMs };
}

/** A layout that changes while the probe starts may no longer use the link, so the choice is made again. */
async function startProbeOverSettledLink(
    input: RunClosedLinkInput
): Promise<Pick<ClosedLinkRecord, 'effect' | 'probePair'>> {
    const { plan, getPage, readLayout, keepPresent, nowMs, waitUntil } = input;
    for (;;) {
        const layout = await readLayout();
        const effect = selectLinkToClose(layout, plan.choice);
        if (effect === undefined) {
            throw new Error(`No link of the layout is a ${plan.choice} link: ${JSON.stringify(layout)}`);
        }
        const probePair = selectProbePair(effect, plan.choice);
        keepPresent([...effect.link, probePair.from, probePair.to]);
        const probePage = getPage(probePair.from);
        if (plan.probeIntervalMs > 0) {
            await probePage.startProbe({ toSessionId: probePair.to, intervalMs: plan.probeIntervalMs });
        }
        await waitUntil(nowMs() + PROBE_LEAD_MS);
        if (JSON.stringify(await readLayout()) === JSON.stringify(layout)) {
            return { effect, probePair };
        }
        await probePage.stopProbe();
    }
}
