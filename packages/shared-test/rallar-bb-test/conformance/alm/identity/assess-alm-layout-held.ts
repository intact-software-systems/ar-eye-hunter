import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { GROUP_LAYOUT_IDENTITY_KEYS } from '@shared/api/group-lifecycle/group-layout-identity.ts';

import { isRallarBlackBoxTestResult } from '../../../composite-results.ts';
import type { RallarBlackBoxTestResult } from '../../../rallar-black-box-test-contracts.ts';
import { decodeJsonValue } from '../../../runtime/decode-runtime-result-values.ts';
import { isJsonRecordValue } from '../../../schema/json-schema-validation.ts';
import { ALM_LAYOUT_READ_NAMES } from '../cell/to-layout-read-commands.ts';
import type { AlmConformanceIdentityParticipant } from './assess-alm-conformance-identity.ts';
import { toAlmJsonPathValue } from './to-recorded-alm-result-value.ts';

/** One key of the accepted layout whose two reads differ. */
interface AlmLayoutKeyChange {
    readonly key: (typeof GROUP_LAYOUT_IDENTITY_KEYS)[number];
    readonly beforeHold: ApiJsonValue | undefined;
    readonly afterRelease: ApiJsonValue | undefined;
}

/**
 * A page that read its accepted layout before a hold and after its release fails the cell when the two differ on any
 * key: a copy prepared before a re-plan keeps its old next hop, so the hold's proof needs one layout throughout. It
 * reads the role's recorded results whatever its recipe's end, a failed or cancelled one included, so a change is named
 * in the run where a later step failed because of it; a role without both reads recorded is not judged.
 */
export function assessAlmLayoutHeld(participants: readonly AlmConformanceIdentityParticipant[]): readonly string[] {
    return participants.flatMap((participant) => {
        const changes = computeAlmLayoutKeyChanges(participant);
        return changes.length === 0 ? [] : [toAlmLayoutChangeIssue(participant, changes)];
    });
}

function computeAlmLayoutKeyChanges(participant: AlmConformanceIdentityParticipant): readonly AlmLayoutKeyChange[] {
    const firstRead = participant.recipe.commands.find((command) =>
        command.commandId?.endsWith(`-${ALM_LAYOUT_READ_NAMES.beforeHold}`) === true
    );
    const prefix = firstRead?.commandId?.slice(0, -ALM_LAYOUT_READ_NAMES.beforeHold.length);
    if (prefix === undefined) {
        return [];
    }
    const results = toRecordedResults(participant);
    const beforeHold = results.get(`${prefix}${ALM_LAYOUT_READ_NAMES.beforeHold}`);
    const afterRelease = results.get(`${prefix}${ALM_LAYOUT_READ_NAMES.afterRelease}`);
    if (beforeHold?.ok !== true || afterRelease?.ok !== true) {
        return [];
    }
    return GROUP_LAYOUT_IDENTITY_KEYS.map((key) => ({
        key,
        beforeHold: toAcceptedLayoutValue(beforeHold, key),
        afterRelease: toAcceptedLayoutValue(afterRelease, key)
    })).filter((change) => change.beforeHold !== change.afterRelease);
}

/** The role's recorded results by command id, read from its envelope whether its recipe passed, failed or was cancelled. */
function toRecordedResults(
    participant: AlmConformanceIdentityParticipant
): ReadonlyMap<string, RallarBlackBoxTestResult> {
    const value = participant.result?.result?.value;
    const results = isJsonRecordValue(value) && Array.isArray(value.results) ? value.results : [];
    return new Map(results.filter(isRallarBlackBoxTestResult).map((result) => [result.commandId, result]));
}

function toAcceptedLayoutValue(
    read: RallarBlackBoxTestResult,
    key: AlmLayoutKeyChange['key']
): ApiJsonValue | undefined {
    return toAlmJsonPathValue(decodeJsonValue(read.value), `rallar.formation.accepted.identity.${key}`);
}

function toAlmLayoutChangeIssue(
    participant: AlmConformanceIdentityParticipant,
    changes: readonly AlmLayoutKeyChange[]
): string {
    const metadata = participant.recipe.metadata;
    const cell = typeof metadata?.scenarioId === 'string' ? metadata.scenarioId : participant.recipe.recipeId;
    const named = changes.map(({ key, beforeHold, afterRelease }) =>
        `${key} ${toShownValue(beforeHold)} before it, ${toShownValue(afterRelease)} after its release`
    );
    return `${cell} ${participant.role}: the accepted layout changed under the hold: ${named.join('; ')}.`;
}

function toShownValue(value: ApiJsonValue | undefined): string {
    return value === undefined ? 'no layout' : JSON.stringify(value);
}
