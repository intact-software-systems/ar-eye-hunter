import type { GroupMutationCommand, GroupMutationRead } from '../group-mutation-contracts.ts';
import { readsTargetTurnAlerts } from '../read/group-mutation-read-scope.ts';
import type { GroupMutationReadIdentities } from '../read/resolve-group-mutation-read-identities.ts';

/** Only a departure reads the target's row, because whatever reads it deletes it. Reading it already checked its content. */
export function assertTargetTurnAlertsRead(
    alerts: GroupMutationRead['targetTurnAlerts'],
    command: GroupMutationCommand,
    { targetPrincipalId }: GroupMutationReadIdentities
): void {
    if (alerts && !(readsTargetTurnAlerts(command) && alerts.value.principalId === targetPrincipalId)) {
        throw new TypeError('Target turn alert read differs from the command read scope');
    }
}
