import type { RallarBlackBoxBootstrapConfig } from '@shared-test/rallar-bb-test/browser-control-agent-config.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { createBrowserAgentLaunchService } from '../../../browser-agent-launch-service.ts';
import {
    navigateReservedBrowserAgentPopups,
    releaseReservedBrowserAgentPopups,
    reserveBrowserAgentPopups
} from '../../../browser-agent-popup.ts';
import {
    toControlHttpBaseUrl,
    type ControlEndpointRequest
} from '../../../control-run-manager/control-endpoint-request.ts';
import { toControlFailureMessage } from '../../../control-run-manager/control-request-failure.ts';
import { issueControlRunToken } from '../../../control-run-manager/issue-control-run-token.ts';
import { runnerNewAgentLaunchSuffix } from '../../../runner-agent-launch.ts';
import { runnerFriendlyErrorMessage } from '../../../runner-readiness.ts';
import { runnerBrowserOrigin } from './runner-endpoints.ts';

type RunnerAgentLaunchActionsInput = Readonly<{
    agentRestoreSession: boolean;
    providerMode: RallarBlackBoxBootstrapConfig['providerMode'];
    authSession?: AuthSession;
    apiBaseUrl: string;
    agentIds: readonly string[];
    agentControlWsUrl: string;
    agentRunId: string;
    groupId: string;
    applicationId: string;
    workspaceId: string;
    controlEndpoint: ControlEndpointRequest;
    copyText(text: string, message: string): Promise<void>;
    setBusyAction(value: string | undefined): void;
    setAgentLaunchMessage(value: string | undefined): void;
    setAgentLaunchSuffix(value: string): void;
    setControlRunId(value: string): void;
}>;

export function createRunnerAgentLaunchActions({
    agentRestoreSession,
    providerMode,
    authSession,
    apiBaseUrl,
    agentIds,
    agentControlWsUrl,
    agentRunId,
    groupId,
    applicationId,
    workspaceId,
    controlEndpoint,
    copyText,
    setBusyAction,
    setAgentLaunchMessage,
    setAgentLaunchSuffix,
    setControlRunId
}: RunnerAgentLaunchActionsInput) {
    const launchService = createBrowserAgentLaunchService({
        origin: runnerBrowserOrigin(),
        providerMode,
        controlWsUrl: agentControlWsUrl,
        apiBaseUrl,
        authSession,
        issueAgentSessions: agentRestoreSession,
        issueRunToken: async ({ runId, agentId, signal }) => {
            const issued = await issueControlRunToken({
                ...controlEndpoint,
                baseUrl: toControlHttpBaseUrl(agentControlWsUrl),
                runId,
                agentId,
                signal
            });
            if (issued.right === undefined) {
                throw new Error(toControlFailureMessage(issued.left));
            }
            return issued.right;
        }
    });

    const prepare = (ids: readonly string[]) =>
        launchService.prepare({
            runId: agentRunId,
            agentIds: ids,
            group: { applicationId, workspaceId, groupId }
        });

    const copyAgentLinks = async (): Promise<void> => {
        setBusyAction('agent-links');
        setAgentLaunchMessage('Minting fresh one-time agent links...');
        try {
            const prepared = await prepare(agentIds);
            setControlRunId(prepared.runId);
            await copyText(
                prepared.agents.map((agent) => agent.launchUrl).join('\n'),
                `Copied ${prepared.agents.length} one-time agent link${prepared.agents.length === 1 ? '' : 's'}.`
            );
            setAgentLaunchMessage(
                `Copied ${prepared.agents.length} one-time, short-lived agent link${
                    prepared.agents.length === 1 ? '' : 's'
                }.`
            );
            setAgentLaunchSuffix(runnerNewAgentLaunchSuffix());
        }
        catch (error) {
            setAgentLaunchMessage(runnerFriendlyErrorMessage(toError(error).message));
        }
        finally {
            setBusyAction(undefined);
        }
    };

    const openAgentTabs = async (): Promise<void> => {
        const reservation = reserveBrowserAgentPopups(agentIds);
        if (reservation.reservedAgentIds.length === 0) {
            setAgentLaunchMessage(
                `Your browser blocked all ${agentIds.length} agent tabs. Copy the launch links instead.`
            );
            return;
        }
        setBusyAction('agent-tabs');
        setAgentLaunchMessage(
            'Minting fresh one-time agent sessions...'
        );
        try {
            const prepared = await prepare(reservation.reservedAgentIds);
            setControlRunId(prepared.runId);
            navigateReservedBrowserAgentPopups(reservation, prepared.agents);
            const blocked = reservation.blockedAgentIds.length;
            setAgentLaunchMessage(
                blocked > 0
                    ? `Opened ${prepared.agents.length} agent tabs. ${blocked} ${
                        blocked === 1 ? 'tab was' : 'tabs were'
                    } blocked; copy fresh links for the remainder.`
                    : `Opened ${prepared.agents.length} agent tab${
                        prepared.agents.length === 1 ? '' : 's'
                    } with fresh one-time sessions.`
            );
            setAgentLaunchSuffix(runnerNewAgentLaunchSuffix());
        }
        catch (error) {
            const message = runnerFriendlyErrorMessage(toError(error).message);
            releaseReservedBrowserAgentPopups(reservation, message);
            setAgentLaunchMessage(message);
        }
        finally {
            setBusyAction(undefined);
        }
    };

    return { copyAgentLinks, openAgentTabs };
}
