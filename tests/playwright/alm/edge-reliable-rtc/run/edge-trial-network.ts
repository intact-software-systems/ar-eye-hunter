import type { BrowserContext } from '@playwright/test';

import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import { UNIMPAIRED_NETWORK } from '../../../../../packages/shared-test/network-impairment/network-impairment.ts';
import { initRelayedPeerConnections } from '../../../../../packages/shared-test/network-impairment/relayed-peer-connections/init-relayed-peer-connections.ts';
import { AlmLaneNetworkRelays } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import {
    validateAlmLaneNetworkRelayTraffic,
    type AlmLaneNetworkRelayTraffic
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import { AlmSevereImpairmentRun } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/alm-severe-impairment-run.ts';
import { computeAlmSevereImpairmentTimeline } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import {
    createAlmSevereConditions,
    type AlmSevereConditionName
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import type { AlmSevereTimeSpan } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/alm-severe-run-record.ts';
import {
    toAlmSevereImpairedTraffic,
    toAlmSevereStalls
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-applied-changes.ts';

export interface EdgeTrialNetworkInput {
    /** The port the pages are given as the API's. */
    readonly advertisedPort: number;
    readonly apiListenPort: number;
    readonly condition: AlmSevereConditionName;
    readonly seed: number;
}

/** What the relays carried from one start of the impairment to the next, the stall between them included. */
export interface EdgeTrialRelayStretch {
    readonly datagramsOffered: number;
    readonly datagramsLost: number;
    readonly datagramsStallDropped: number;
    readonly streamBytesReleased: number;
}

export interface EdgeTrialNetworkEvidence {
    readonly condition: AlmSevereConditionName;
    /** Each period in which both relays passed nothing. */
    readonly stalls: readonly AlmSevereTimeSpan[];
    readonly stretches: readonly EdgeTrialRelayStretch[];
    /** Every reason to think that some traffic went beside the relays; empty for a run that counts. */
    readonly bypassIssues: readonly string[];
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
        const { applied } = outcome;
        // The good condition makes no change, so all the relays carried is its one stretch.
        const stretches = applied.length === 0 ? [lastTraffic] : toAlmSevereImpairedTraffic(applied);
        return {
            condition: this.input.condition,
            stalls: toAlmSevereStalls(applied),
            stretches: stretches.map(toRelayStretch),
            bypassIssues: validateAlmLaneNetworkRelayTraffic(lastTraffic, 'rtc')
        };
    }

    async close(): Promise<void> {
        await this.relays.close();
    }
}

function toRelayStretch({ datagram, stream }: AlmLaneNetworkRelayTraffic): EdgeTrialRelayStretch {
    return {
        datagramsOffered: datagram.total.offered.units,
        datagramsLost: datagram.total.lost.units,
        datagramsStallDropped: datagram.stallDropped.units,
        streamBytesReleased: stream.total.released.bytes
    };
}
