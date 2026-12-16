import type { RallarBlackBoxTestRecipe } from '../../../rallar-black-box-test-contracts.ts';
import { isJsonRecordValue } from '../../../schema/json-schema-validation.ts';
import { isAlmConformanceRole, type AlmConformanceRole } from '../alm-conformance-roles.ts';
import type { RecordedAlmConformanceParticipant } from './assess-alm-conformance-identity.ts';
import { toAlmJsonPathValue, toRecordedAlmResultValue } from './to-recorded-alm-result-value.ts';

export interface AlmRelayedLossInput {
    /** The sender recipe carries the pin. */
    readonly sender: RecordedAlmConformanceParticipant;
    readonly participants: readonly RecordedAlmConformanceParticipant[];
}

/** One page's release of the one-frame loss it armed. */
interface AlmRelayedLossRelease {
    readonly role: AlmConformanceRole;
    readonly commandId: string;
}

/** The sender recipe names every page's release of its armed relay loss in `metadata.almRelayedLossReleases`. */
export function hasAlmRelayedLossPin(recipe: RallarBlackBoxTestRecipe): boolean {
    return recipe.metadata?.almRelayedLossReleases !== undefined;
}

/**
 * A cell that pins a relay loss fails unless some page's release reads that its armed loss rewrote a frame: a frame
 * of the cell's type only a page that relays writes, so a loss that never acted lost no relayed forward.
 */
export function assessAlmRelayedLoss(input: AlmRelayedLossInput): readonly string[] {
    const recipe = input.sender.participant.recipe;
    const releases = recipe.metadata?.almRelayedLossReleases;
    if (releases === undefined) {
        return [];
    }
    const cell = typeof recipe.metadata?.scenarioId === 'string' ? recipe.metadata.scenarioId : recipe.recipeId;
    if (!Array.isArray(releases) || releases.length === 0 || !releases.every(isAlmRelayedLossRelease)) {
        return [`${cell}: the relay loss pin does not name each page's release by its role and command.`];
    }
    return releases.some((release) => readRewrites(release, input.participants) >= 1)
        ? []
        : [`${cell}: no page's armed loss rewrote a frame, so no relay lost a forward.`];
}

function readRewrites(
    release: AlmRelayedLossRelease,
    participants: readonly RecordedAlmConformanceParticipant[]
): number {
    const participant = participants.find((candidate) => candidate.participant.role === release.role);
    const command = participant?.participant.recipe.commands.find((candidate) =>
        candidate.commandId === release.commandId
    );
    const value = participant === undefined
        ? undefined
        : toAlmJsonPathValue(toRecordedAlmResultValue(participant, command), 'acted.rewrite');
    return typeof value === 'number' ? value : 0;
}

function isAlmRelayedLossRelease(value: unknown): value is AlmRelayedLossRelease {
    return isJsonRecordValue(value) && typeof value.role === 'string' && isAlmConformanceRole(value.role) &&
        typeof value.commandId === 'string';
}
