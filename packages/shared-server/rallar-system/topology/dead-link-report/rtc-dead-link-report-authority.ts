import type { PersistedAuthSession } from '../../auth/persistence/persisted-auth-session.ts';
import { GroupMutationAuthorizationError } from '../../group-state/group-mutation-authority.ts';
import type { GroupStateService } from '../../group-state/group-state-service-contracts.ts';
import {
    computeMutationCommandDigest,
    encodeJsonWireValue,
    type JsonWireValue
} from '../../protocol/json-wire-identity.ts';
import {
    constantTimeTopologyProofEqual,
    decodeTopologyMutationAuthorityProof
} from '../inbox/topology-app-inbox-authority.ts';
import { createTopologyMutationAuthorityProof } from '../inbox/topology-mutation-authority-proof.ts';
import type { RtcDeadLinkReportCommand } from './rtc-dead-link-report-command.ts';

export interface ReadReportingSessionInput {
    readonly groupStateService: Pick<GroupStateService, 'readIssuedAuthSession'>;
    readonly reporterSessionId: string;
    readonly nowEpochMs: number;
}

export async function readReportingSession(input: ReadReportingSessionInput): Promise<PersistedAuthSession> {
    const session = await input.groupStateService.readIssuedAuthSession(input.reporterSessionId);
    if (!session || session.expiresAtEpochMs <= input.nowEpochMs) {
        throw new GroupMutationAuthorizationError('RTC dead-link reporting session is missing, expired, or revoked.');
    }
    return session;
}

export async function createRtcDeadLinkReportAuthority(
    session: PersistedAuthSession,
    command: RtcDeadLinkReportCommand
): Promise<JsonWireValue> {
    return encodeJsonWireValue(
        await createTopologyMutationAuthorityProof(session, toCommandHash(command)),
        'RTC dead-link report authority'
    );
}

/** The queued command must still be the one its live reporting session signed. */
export async function verifyRtcDeadLinkReportAuthority(
    session: PersistedAuthSession,
    command: RtcDeadLinkReportCommand,
    authority: JsonWireValue | undefined
): Promise<void> {
    const expected = await createTopologyMutationAuthorityProof(session, toCommandHash(command));
    const { commandMac } = decodeTopologyMutationAuthorityProof(authority);
    if (
        session.clientId !== command.reporterPrincipalId ||
        !constantTimeTopologyProofEqual(expected.commandMac, commandMac)
    ) {
        throw new GroupMutationAuthorizationError('RTC dead-link report authority does not match the command.');
    }
}

function toCommandHash(command: RtcDeadLinkReportCommand): string {
    return computeMutationCommandDigest(encodeJsonWireValue(command, 'RTC dead-link report command'));
}
