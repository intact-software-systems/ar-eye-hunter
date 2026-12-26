import { PUBLICATION_WORKLOAD_FRAMES_COMMAND_ID } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/to-publication-workload-run.ts';
import type {
    RallarBlackBoxDistributedGroupRef,
    RallarBlackBoxDistributedRunManifest
} from '@shared-test/rallar-bb-test/distributed-run.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    PUBLICATION_WORKLOAD_HOSTED_POINTS,
    type PublicationWorkloadPoint
} from './publication-workload-manifest-entries.ts';

/**
 * The hosted point a manifest of the family was made from, as that manifest runs it: in the rooms a run's
 * materialization gave it, and over the window its publishers' loop holds. The left says why it is no such manifest.
 */
export function resolvePublicationWorkloadManifestPoint(
    manifest: RallarBlackBoxDistributedRunManifest
): Either<string, PublicationWorkloadPoint> {
    const { family, point: pointName } = manifest.metadata;
    if (family !== 'publication-workload') {
        return Either.ofLeft(`${manifest.distributedRunId} is no manifest of the publication workload family`);
    }
    const hosted = PUBLICATION_WORKLOAD_HOSTED_POINTS.find(({ point }) => point.name === pointName);
    if (hosted === undefined) {
        return Either.ofLeft(`${manifest.distributedRunId} names ${String(pointName)}, no hosted point of the family`);
    }
    const loop = manifest.recipes
        .flatMap((selection) => selection.recipe?.commands ?? [])
        .find((command) => command.commandId === PUBLICATION_WORKLOAD_FRAMES_COMMAND_ID);
    if (loop?.kind !== 'loop' || loop.count === undefined || loop.intervalMs === undefined) {
        return Either.ofLeft(
            `${manifest.distributedRunId} holds no paced ${PUBLICATION_WORKLOAD_FRAMES_COMMAND_ID} loop`
        );
    }
    const { count, intervalMs } = loop;
    return decodeManifestRooms(manifest, hosted.point).mapRight((groups) => ({
        ...hosted.point,
        parameters: {
            ...hosted.point.parameters,
            groups,
            publishIntervalMs: intervalMs,
            windowMs: count * intervalMs
        }
    }));
}

/** The manifest's group, then the rooms its materializer wrote into `metadata.furtherRooms`, as many as the point has. */
function decodeManifestRooms(
    { distributedRunId, group, metadata }: RallarBlackBoxDistributedRunManifest,
    point: PublicationWorkloadPoint
): Either<string, readonly RallarBlackBoxDistributedGroupRef[]> {
    const { furtherRooms } = metadata;
    if (furtherRooms !== undefined && !isRoomIdList(furtherRooms)) {
        return Either.ofLeft(`${distributedRunId} holds metadata.furtherRooms that is no list of room ids`);
    }
    const groups = [group, ...(furtherRooms ?? []).map((groupId) => ({ ...group, groupId }))];
    const roomCount = point.parameters.groups.length;
    return groups.length === roomCount
        ? Either.ofRight(groups)
        : Either.ofLeft(`${distributedRunId} names ${groups.length} rooms, and ${point.name} has ${roomCount}`);
}

function isRoomIdList(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.length > 0 &&
        value.every((roomId) => typeof roomId === 'string' && roomId.trim().length > 0);
}
