import { validateClockFromField } from '../../clock/validate-clock-from-field.ts';
import { toControlCommandIssue, type ControlCommandIssue } from '../../control/control-command-issue.ts';
import {
    validateBooleanField,
    validateIntegerField,
    validateStringField
} from '../../control/validate-control-command-fields.ts';
import type { RallarBlackBoxTestRecord } from '../../rallar-black-box-test-contracts.ts';

const PATH = 'messages.received';

/**
 * A count's fields; an order claim, a stall window and an age reading belong to the copies a presence claim asks for,
 * so an absence claim takes none of them.
 */
export function validateAlmMessagesReceivedCommand(command: RallarBlackBoxTestRecord): readonly ControlCommandIssue[] {
    return [
        ...validateStringField(command, 'connection', PATH),
        ...validateStringField(command, 'typeId', PATH),
        ...validateStringField(command, 'msgId', PATH),
        ...validateIntegerField({ record: command, key: 'count', path: PATH, minimum: 0 }),
        ...validateBooleanField(command, 'absent', PATH),
        ...validatePayloadFieldName(
            command,
            'ascendingBy',
            'claims an order, which an absence claim (absent: true) has none of.'
        ),
        ...validateStallField(command),
        ...validatePayloadFieldName(
            command,
            'ageFrom',
            'reads the age of the copies a count asks for, which an absence claim (absent: true) asks for none of.'
        ),
        ...validateReceivedClockFromField(command),
        ...validateIntegerField({ record: command, key: 'windowMs', path: PATH, minimum: 0 })
    ];
}

/** A field naming a payload field of the copies a presence claim asks for; `absenceRefusal` ends its issue. */
function validatePayloadFieldName(
    command: RallarBlackBoxTestRecord,
    key: 'ascendingBy' | 'ageFrom',
    absenceRefusal: string
): readonly ControlCommandIssue[] {
    const field = command[key];
    if (typeof field !== 'string') {
        return validateStringField(command, key, PATH);
    }
    if (field.trim() === '') {
        return [toControlCommandIssue(`${PATH}.${key} must name a payload field.`)];
    }
    return command.absent === true ? [toControlCommandIssue(`${PATH}.${key} ${absenceRefusal}`)] : [];
}

/** The clock is what an age is taken on, so a count that reads no age has nothing to put on it. */
function validateReceivedClockFromField(command: RallarBlackBoxTestRecord): readonly ControlCommandIssue[] {
    const issues = validateClockFromField(command, PATH);
    return issues.length > 0 || command.clockFrom === undefined || command.ageFrom !== undefined
        ? issues
        : [toControlCommandIssue(`${PATH}.clockFrom puts the ages of ageFrom on the API's clock and requires it.`)];
}

function validateStallField(command: RallarBlackBoxTestRecord): readonly ControlCommandIssue[] {
    const issues = validateIntegerField({ record: command, key: 'stallMs', path: PATH, minimum: 1 });
    if (issues.length > 0 || command.stallMs === undefined || command.absent !== true) {
        return issues;
    }
    return [
        toControlCommandIssue(
            `${PATH}.stallMs ends a count that stops arriving, which an absence claim (absent: true) never ends early.`
        )
    ];
}
