import type { RallarBlackBoxTestCommand, RallarBlackBoxTestRecord } from '../rallar-black-box-test-contracts.ts';
import { toControlCommandIssue, type ControlCommandIssue } from './control-command-issue.ts';
import { validateBooleanField, validateIntegerField } from './validate-control-command-fields.ts';

export type CommandScope = 'root' | 'recipe-child' | 'nested';

export function recipeChildScope(scope: CommandScope): CommandScope {
    return scope === 'root' ? 'recipe-child' : 'nested';
}

export function terminalBarrierIssue(
    command: RallarBlackBoxTestRecord | RallarBlackBoxTestCommand,
    scope: CommandScope
): string | undefined {
    return command.kind === 'barrier' && command.runOnFailure === true && scope !== 'recipe-child'
        ? 'A runOnFailure barrier must be the last direct command of a top-level recipe.'
        : undefined;
}

export function validateBarrierControlCommand(command: RallarBlackBoxTestRecord): readonly ControlCommandIssue[] {
    const barrierId = command.barrierId;
    return [
        ...(typeof barrierId === 'string' && barrierId.trim().length > 0
            ? []
            : [toControlCommandIssue('barrier.barrierId must be a non-empty string.')]),
        ...validateIntegerField({ record: command, key: 'timeoutMs', path: 'barrier', minimum: 1 }),
        ...validateBooleanField(command, 'runOnFailure', 'barrier'),
        ...validateBarrierParticipants(command)
    ];
}

function validateBarrierParticipants(command: RallarBlackBoxTestRecord): readonly ControlCommandIssue[] {
    const participants = command.participants;
    if (participants === undefined) {
        return [];
    }
    const distinctRoles = Array.isArray(participants) && participants.length > 0 &&
        participants.every((role) => typeof role === 'string' && role.length > 0) &&
        new Set(participants).size === participants.length;
    return distinctRoles
        ? []
        : [toControlCommandIssue('barrier.participants must be a non-empty list of distinct role names.')];
}
