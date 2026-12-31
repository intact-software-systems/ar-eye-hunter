import type { AdminOperationsDirectMessageCounts } from '@shared/api/admin-operations-types.ts';

import { ManagedAdminRealtimeReader } from '../../../../packages/shared-test/black-box-runner/cluster-proofs/replica-link/managed-admin-realtime-reader.mts';
import { computeDirectMessageCountsSince } from '../../../../packages/shared-test/black-box-runner/cluster-proofs/rtc-signals/compute-direct-message-counts-since.mts';
import type { AlmConformanceCarrier } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type { AlmConformanceScenario } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { AgentPrefix } from '../live-rtc-delivery-operations.ts';
import { isLiveRtcClusterEnabled, readLiveRtcAgentApiUrls } from '../read-live-rtc-agent-api-urls.ts';
import type { AlmLaneCellCheck } from './check-alm-lane-cell-evidence.ts';

interface FastMessageCell {
    readonly carrier: AlmConformanceCarrier;
    readonly scenario: Pick<AlmConformanceScenario, 'scenarioId'>;
    /** The API process of the sender's page. */
    readonly baseApiUrl: string;
    readonly check: AlmLaneCellCheck;
}

type FastMessagePath = Pick<
    AdminOperationsDirectMessageCounts,
    'accepted' | 'received' | 'written' | 'forwarded' | 'notHere'
>;

/**
 * The two messages of the `fast-delivery` cell on the way from A's page to B's and C's. Each goes over both of A's
 * links. `notHere` is a count of recipients: the room's message names one that is elsewhere on B and on C, and the
 * receiver's own message one that is elsewhere on C.
 */
const PATH_BY_PROCESS: Readonly<Record<AgentPrefix, FastMessagePath>> = {
    A: { accepted: 2, received: 0, written: 0, forwarded: 4, notHere: 0 },
    B: { accepted: 0, received: 2, written: 2, forwarded: 0, notHere: 1 },
    C: { accepted: 0, received: 2, written: 1, forwarded: 0, notHere: 2 }
};

/**
 * With an API process a page, checks beside the cell's own verdict that what the pages got is what came over the links
 * between the processes: each process says how many fast messages it took, sent on and wrote to a page.
 */
export async function runWithFastMessageCounts<Result>(
    { carrier, scenario, baseApiUrl, check }: FastMessageCell,
    runCell: () => Promise<Result>
): Promise<Result> {
    if (scenario.scenarioId !== 'fast-delivery' || carrier === 'rtc' || !isLiveRtcClusterEnabled()) {
        return await runCell();
    }
    const urls = readLiveRtcAgentApiUrls(baseApiUrl);
    const reader = new ManagedAdminRealtimeReader();
    const readCounts = async (prefix: AgentPrefix): Promise<AdminOperationsDirectMessageCounts> => {
        const { fastMessages } = await reader.read({ baseUrl: urls[prefix], port: Number(new URL(urls[prefix]).port) });
        return fastMessages.counts;
    };
    const before = { A: await readCounts('A'), B: await readCounts('B'), C: await readCounts('C') };
    const result = await runCell();
    for (const prefix of ['A', 'B', 'C'] as const) {
        const counts = computeDirectMessageCountsSince(await readCounts(prefix), before[prefix]);
        check({
            claim: `What process ${prefix} did with the cell's fast messages`,
            actual: toPathTexts(counts),
            expected: toPathTexts(PATH_BY_PROCESS[prefix])
        });
    }
    return result;
}

function toPathTexts({ accepted, received, written, forwarded, notHere }: FastMessagePath): readonly string[] {
    return Object.entries({ accepted, received, written, forwarded, notHere })
        .map(([step, count]) => `${step}: ${count}`);
}
