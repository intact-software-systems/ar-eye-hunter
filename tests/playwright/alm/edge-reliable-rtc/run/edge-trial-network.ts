import type { BrowserContext } from '@playwright/test';

import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { UNIMPAIRED_NETWORK } from '../../../../../packages/shared-test/network-impairment/network-impairment.ts';
import { initRelayedPeerConnections } from '../../../../../packages/shared-test/network-impairment/relayed-peer-connections/init-relayed-peer-connections.ts';
import { AlmLaneNetworkRelays } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import { AlmSevereImpairmentRun } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/alm-severe-impairment-run.ts';
import { computeAlmSevereImpairmentTimeline } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import {
    createAlmSevereConditions,
    type AlmSevereConditionName
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import { toEdgeTrialNetworkEvidence, type EdgeTrialNetworkEvidence } from './to-edge-trial-network-evidence.ts';

export interface EdgeTrialNetworkInput {
    /** The port the pages are given as the API's. */
    readonly advertisedPort: number;
    readonly apiListenPort: number;
    readonly condition: AlmSevereConditionName;
    readonly seed: number;
}

/**
 * One trial run's network: the ALM lane's two relays (D1322) under a condition of the severe-environment profile. The
 * room forms on a network that adds nothing; the condition then holds until `end`.
 */
export class EdgeTrialNetwork {
    private readonly input: EdgeTrialNetworkInput;
    private readonly relays: AlmLaneNetworkRelays;

    private constructor(input: EdgeTrialNetworkInput, relays: AlmLaneNetworkRelays) {
        this.input = input;
        this.relays = relays;
    }

    static async open(input: EdgeTrialNetworkInput): Promise<EdgeTrialNetwork> {
        const opened = await AlmLaneNetworkRelays.openDefault({
            relayListenPort: input.advertisedPort,
            apiListenPort: input.apiListenPort,
            stream: UNIMPAIRED_NETWORK,
            datagram: UNIMPAIRED_NETWORK
        });
        return opened.fold(
            ({ relay, reason }) => {
                throw new Error(`The ${relay} relay did not open: ${reason}`);
            },
            (relays) => new EdgeTrialNetwork(input, relays)
        );
    }

    /** Before the context's first page: its peer connections then know their peers by the relay's ports alone. */
    async relayContext(target: BrowserContext, pageLabel: string): Promise<void> {
        // The runner that loads this file names each function through a helper, which the relay's script takes along
        // into a page that has none; without it the script stops and the peers connect past the relay.
        await target.addInitScript('globalThis.__name = (value) => value;');
        await initRelayedPeerConnections({ target, pageLabel, endpoints: this.relays.getPeerEndpoints() });
    }

    /** Starts the condition, which ends no later than `longestMs` from now. */
    startCondition(longestMs: number): AlmSevereImpairmentRun {
        const { condition: name, seed } = this.input;
        const condition = createAlmSevereConditions(getAlmSevereEntryLimitOfBuild())
            .find((candidate) => candidate.name === name)!;
        return AlmSevereImpairmentRun.start({
            timeline: computeAlmSevereImpairmentTimeline({ condition, runSeed: seed, badPhaseMs: longestMs }),
            relays: this.relays,
            timers: createDefaultElapsedTimers()
        });
    }

    /** Read while the pages are still open. */
    async endCondition(run: AlmSevereImpairmentRun): Promise<EdgeTrialNetworkEvidence> {
        const lastTraffic = this.relays.getTraffic();
        run.cancel();
        const outcome = await run.finished;
        if (outcome.kind === 'refused') {
            throw new Error(`The relays refused the condition: ${outcome.issues.join('; ')}`);
        }
        return toEdgeTrialNetworkEvidence({
            condition: this.input.condition,
            applied: outcome.applied,
            lastTraffic
        });
    }

    async close(): Promise<void> {
        await this.relays.close();
    }
}
