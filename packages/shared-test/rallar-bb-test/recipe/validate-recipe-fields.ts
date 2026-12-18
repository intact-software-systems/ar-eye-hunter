import { parseRtcCaptureMode } from '@shared/webrtc/rtc-capture-configuration.ts';
import { toControlCommandIssue, type ControlCommandIssue } from '../control/control-command-issue.ts';
import {
    validateAllowedFields,
    validateBooleanField,
    validateObjectField,
    validateRequiredFields,
    validateStringField
} from '../control/validate-control-command-fields.ts';
import type { RallarBlackBoxTestRecord } from '../rallar-black-box-test-contracts.ts';
import { validateEventHistoryPolicy } from '../runtime/event-history.ts';
import { isJsonRecordValue } from '../schema/json-schema-validation.ts';
import { RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS } from '../schema/rallar-black-box-command-fields.ts';

const RECIPE_FIELDS_WITH_OWN_MESSAGE:
    readonly (typeof RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS)['recipe']['required'][number][] = [
        'schemaVersion',
        'commands'
    ];

export function validateRecipeFields(recipe: RallarBlackBoxTestRecord, path: string): readonly ControlCommandIssue[] {
    const fields = RALLAR_BLACK_BOX_COMMAND_OBJECT_FIELDS.recipe;
    const commands = recipe.commands;
    const misplacedBarrier = Array.isArray(commands) && commands.some((command, index) =>
        index < commands.length - 1 &&
        isJsonRecordValue(command) && command.kind === 'barrier' && command.runOnFailure === true
    );
    return [
        ...(misplacedBarrier ? [toControlCommandIssue(`${path}: a runOnFailure barrier must be last.`)] : []),
        ...validateAllowedFields(recipe, fields, path),
        ...(recipe.eventHistory === undefined ? [] : validateEventHistoryPolicy(recipe.eventHistory)).map((issue) =>
            toControlCommandIssue(`${path}.eventHistory: ${issue}`)
        ),
        ...(parseRtcCaptureMode(recipe.rtcCaptureMode).left ?? []).map((issue) =>
            toControlCommandIssue(`${path}.rtcCaptureMode: ${issue.message}`)
        ),
        ...(recipe.schemaVersion === 1 ? [] : [toControlCommandIssue(`${path}.schemaVersion must be 1.`)]),
        ...validateRequiredFields({ record: recipe, fields, path, ownMessageFields: RECIPE_FIELDS_WITH_OWN_MESSAGE }),
        ...validateStringField(recipe, 'recipeId', path),
        ...validateStringField(recipe, 'name', path),
        ...validateStringField(recipe, 'description', path),
        ...validateBooleanField(recipe, 'continueOnFailure', path),
        ...validateObjectField(recipe, 'metadata', path)
    ];
}
