import type { AlmConformanceRole } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import type { AgentPrefix } from './live-rtc-delivery-operations.ts';
import { readLiveRtcAgentApiUrls } from './read-live-rtc-agent-api-urls.ts';

/**
 * The sender, the receiver and `recipient-b` each have an API process of their own on a cluster, so what one of them
 * sends another crosses from process to process. The successor takes over the sender's session, on the sender's process.
 */
const AGENT_BY_ROLE: Readonly<Record<AlmConformanceRole, AgentPrefix>> = {
    sender: 'A',
    successor: 'A',
    receiver: 'B',
    'recipient-b': 'C',
    sibling: 'C',
    'publisher-b': 'C'
};

export function readAlmRoleApiBaseUrl(role: AlmConformanceRole, baseApiUrl: string): string {
    return readLiveRtcAgentApiUrls(baseApiUrl)[AGENT_BY_ROLE[role]];
}
