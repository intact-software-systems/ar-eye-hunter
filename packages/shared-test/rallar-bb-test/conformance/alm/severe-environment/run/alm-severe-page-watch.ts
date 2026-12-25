import { isAlmSevereRecipeEnd } from '../record/decode-alm-severe-agent-runs.ts';
import { ALM_SEVERE_REJOIN_TOPIC_PREFIX, type AlmSeverePageEvent } from '../record/decode-alm-severe-page-events.ts';
import type { AlmSevereRunEvidence } from './alm-severe-run-evidence.ts';
import { ALM_SEVERE_PLAYER_ROLES, type AlmSeverePlayerRole } from './create-alm-severe-stream-recipes.ts';

export const ALM_SEVERE_SEND_STARTED_TOPIC = 'rallar.browser.messages.send_started';
const GAVE_UP_TOPIC = `${ALM_SEVERE_REJOIN_TOPIC_PREFIX}gave_up`;
const CONNECTED_TOPIC = `${ALM_SEVERE_REJOIN_TOPIC_PREFIX}connected`;

/** Each event a watch reads has one of these texts in its line of the journal, so no other line need be parsed. */
export const ALM_SEVERE_WATCHED_TEXTS: readonly string[] = [
    ALM_SEVERE_SEND_STARTED_TOPIC,
    ALM_SEVERE_REJOIN_TOPIC_PREFIX,
    'recipe.run'
];

/** What the pages' logs have said so far of a run that is still going on: what the harness waits for and reacts to. */
export class AlmSeverePageWatch {
    readonly #playerIds: ReadonlyMap<string, AlmSeverePlayerRole>;
    readonly #firstSends = new Map<AlmSeverePlayerRole, number>();
    /** The last end of a way back: a page that gave up, or that connected. */
    readonly #lastWayBackEnds = new Map<AlmSeverePlayerRole, AlmSeverePageEvent>();
    readonly #recipeEnds = new Map<AlmSeverePlayerRole, AlmSeverePageEvent>();

    constructor(agentIds: AlmSevereRunEvidence['agentIds']) {
        this.#playerIds = new Map(ALM_SEVERE_PLAYER_ROLES.map((playerId) => [agentIds[playerId], playerId]));
    }

    /** Takes each page's events in the order it logged them, whatever their topic. */
    recordEvents(events: readonly AlmSeverePageEvent[]): void {
        for (const event of events) {
            const playerId = this.#playerIds.get(event.agentId);
            if (playerId !== undefined) {
                this.#recordEvent(playerId, event);
            }
        }
    }

    getFirstSendAtEpochMs(playerId: AlmSeverePlayerRole): number | undefined {
        return this.#firstSends.get(playerId);
    }

    getRecipeEnd(playerId: AlmSeverePlayerRole): AlmSeverePageEvent | undefined {
        return this.#recipeEnds.get(playerId);
    }

    /** When the page's own way back ended without a connection; absent once the page connected again. */
    getGaveUpAtEpochMs(playerId: AlmSeverePlayerRole): number | undefined {
        const last = this.#lastWayBackEnds.get(playerId);
        return last?.topic === GAVE_UP_TOPIC ? last.atEpochMs : undefined;
    }

    #recordEvent(playerId: AlmSeverePlayerRole, event: AlmSeverePageEvent): void {
        if (event.topic === ALM_SEVERE_SEND_STARTED_TOPIC && !this.#firstSends.has(playerId)) {
            this.#firstSends.set(playerId, event.atEpochMs);
        }
        if (event.topic === GAVE_UP_TOPIC || event.topic === CONNECTED_TOPIC) {
            this.#lastWayBackEnds.set(playerId, event);
        }
        if (isAlmSevereRecipeEnd(event)) {
            this.#recipeEnds.set(playerId, event);
        }
    }
}
