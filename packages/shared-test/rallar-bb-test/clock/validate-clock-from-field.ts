import { toControlCommandIssue, type ControlCommandIssue } from '../control/control-command-issue.ts';
import { validateStringField } from '../control/validate-control-command-fields.ts';
import type { RallarBlackBoxTestRecord } from '../rallar-black-box-test-contracts.ts';

/** A `clockFrom` names the `clock.offset` an earlier command of the agent ran as. */
export function validateClockFromField(
    command: RallarBlackBoxTestRecord,
    path: string
): readonly ControlCommandIssue[] {
    return typeof command.clockFrom === 'string' && command.clockFrom.trim() === ''
        ? [toControlCommandIssue(`${path}.clockFrom must name the commandId of an earlier clock.offset.`)]
        : validateStringField(command, 'clockFrom', path);
}
