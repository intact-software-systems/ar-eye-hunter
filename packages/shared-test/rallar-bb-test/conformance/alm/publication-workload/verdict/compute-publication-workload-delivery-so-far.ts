import { Either } from '@shared/resilience/Either.ts';

import type { PublicationWorkloadRoomRecipes } from '../create-publication-workload-recipes.ts';
import {
    decodePublicationWorkloadPublisherFigures,
    type PublicationWorkloadPublisherResults
} from '../decode-publication-workload-publisher-figures.ts';
import type {
    PublicationWorkloadRoomResults,
    PublicationWorkloadRun
} from '../to-publication-workload-figures.ts';
import type { PublicationWorkloadParameters } from '../validate-publication-workload-parameters.ts';

import type { PublicationWorkloadDelivery } from './compute-publication-workload-deliveries.ts';
import {
    computePublicationWorkloadPublisherDeliveries,
    toPublicationWorkloadReadableArrivals
} from './compute-publication-workload-publisher-deliveries.ts';
import type { PublicationWorkloadAgentRun } from './decode-publication-workload-agent-runs.ts';

/** What the logs of a run show where they cannot show all of it. None of it is final: a log may be cut. */
export interface PublicationWorkloadDeliverySoFar {
    /**
     * What each subscriber's log lacks of a publisher whose own results are whole, every send on the point's clock. None
     * of it is told apart as overtaken.
     */
    readonly missingSoFar: readonly PublicationWorkloadDelivery[];
    readonly duplicatesSoFar: readonly PublicationWorkloadDuplicatesSoFar[];
    /** The publishers and stable subscribers `missingSoFar` says nothing of, each with the reason. */
    readonly notCompared: readonly string[];
}

export interface PublicationWorkloadDuplicatesSoFar {
    readonly subscriberAgentId: string;
    /** The frames its page logged more than one copy of. */
    readonly seqs: readonly number[];
}

export interface PublicationWorkloadRunSoFar {
    /** The run with every row of the journal: a frame arrived if any version of a row names it. */
    readonly recorded: PublicationWorkloadRun;
    /** The run with each event once: only two events are two copies. */
    readonly distinct: PublicationWorkloadRun;
    readonly rooms: readonly PublicationWorkloadRoomRecipes[];
    readonly agentRuns: readonly PublicationWorkloadAgentRun[];
}

export function computePublicationWorkloadDeliverySoFar(
    { recorded, distinct, rooms, agentRuns }: PublicationWorkloadRunSoFar
): PublicationWorkloadDeliverySoFar {
    const compared = recorded.rooms.flatMap((room) =>
        toDistinctAgents(room.publishers).map((publisher) => ({
            agentId: publisher.agentId,
            deliveries: computeMissing(publisher, toDistinctAgents(room.subscribers), recorded.parameters)
        }))
    );
    return {
        missingSoFar: compared.flatMap(({ deliveries }) => deliveries.right ?? []),
        duplicatesSoFar: distinct.rooms.flatMap(({ subscribers }) =>
            toDistinctAgents(subscribers).flatMap(toDuplicates)
        ),
        notCompared: [
            ...compared.flatMap(({ agentId, deliveries }) =>
                deliveries.left === undefined ? [] : [`publisher ${agentId}: ${deliveries.left.join('; ')}`]
            ),
            ...toAgentsWithoutRecipe(rooms, agentRuns)
        ]
    };
}

/** Each agent once, as its last start left it: an agent started twice stands for no other. */
function toDistinctAgents<TAgent extends { readonly agentId: string; }>(agents: readonly TAgent[]): readonly TAgent[] {
    return [...new Map(agents.map((agent) => [agent.agentId, agent])).values()];
}

function computeMissing(
    results: PublicationWorkloadPublisherResults,
    subscribers: PublicationWorkloadRoomResults['subscribers'],
    parameters: PublicationWorkloadParameters
): Either<readonly string[], readonly PublicationWorkloadDelivery[]> {
    const figures = decodePublicationWorkloadPublisherFigures(results, 'its results', parameters);
    if (figures.right === undefined) {
        return Either.ofLeft(figures.left ?? []);
    }
    const offsetMs = figures.right.clock?.before.offsetMs ?? 0;
    return computePublicationWorkloadPublisherDeliveries({ figures: figures.right, results, subscribers, parameters })
        .mapRight((deliveries) =>
            deliveries.map((delivery) => ({
                ...delivery,
                missing: delivery.missing.map((send) => ({ ...send, sentAtEpochMs: send.sentAtEpochMs + offsetMs }))
            }))
        );
}

function toDuplicates(
    subscriber: PublicationWorkloadRoomResults['subscribers'][number]
): readonly PublicationWorkloadDuplicatesSoFar[] {
    const copies = Map.groupBy(
        toPublicationWorkloadReadableArrivals(subscriber),
        ({ senderId, seq }) => JSON.stringify([senderId, seq])
    );
    const seqs = [...copies.values()].filter(({ length }) => length > 1).map(([{ seq }]) => seq);
    return seqs.length === 0 ? [] : [{ subscriberAgentId: subscriber.agentId, seqs }];
}

/** An agent whose start names no recipe of the point, and each recipe that fewer agents were started on than run it. */
function toAgentsWithoutRecipe(
    rooms: readonly PublicationWorkloadRoomRecipes[],
    agentRuns: readonly PublicationWorkloadAgentRun[]
): readonly string[] {
    const roles = rooms.flatMap((room) => room.roles);
    return [
        ...toDistinctAgents(
            agentRuns.filter(({ recipeId }) => !roles.some(({ recipe }) => recipe.recipeId === recipeId))
        )
            .map(({ agentId }) => `${agentId}, which ran no publisher or subscriber recipe of the point`),
        ...roles.filter(({ kind, role }) => kind === 'publisher' || role === 'subscriber')
            .flatMap(({ recipe: { recipeId }, agentCount }) => {
                const absent = agentCount -
                    toDistinctAgents(agentRuns.filter((run) => run.recipeId === recipeId)).length;
                return absent <= 0
                    ? []
                    : [`${absent} of the ${agentCount} agents meant to run ${recipeId}, which no start command names`];
            })
    ];
}
