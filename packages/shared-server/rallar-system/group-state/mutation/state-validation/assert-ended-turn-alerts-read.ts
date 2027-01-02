import type { GroupMutationCommand, GroupMutationRead } from '../group-mutation-contracts.ts';
import { resolveEndedTurnAlertsSelector } from '../read/group-mutation-read-scope.ts';

/** Whatever reads a row deletes it, so only a command that ends alerts reads any. Reading them already checked their content. */
export function assertEndedTurnAlertsRead(
    alerts: GroupMutationRead['endedTurnAlerts'],
    command: GroupMutationCommand
): void {
    const selector = resolveEndedTurnAlertsSelector(command);
    const isSelected = (key: string) =>
        selector?.kind === 'key' ? key === selector.key : selector !== null && key.startsWith(selector.keyPrefix);
    if (!alerts.every(({ entry }) => isSelected(entry.key))) {
        throw new TypeError('Ended turn alert read differs from the command read scope');
    }
}
