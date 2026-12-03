import type { StoredSessionSeries } from './read-stored-session-series.ts';
import type { SeriesCommand, SeriesOccurrence, SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import type { ViewInvalidationPublication } from '../../../websocket/outbox/compute-view-invalidation-publication.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { GroupMutationAuthorizationError } from '../../group-mutation-authority.ts';
import type { GroupMutationComputedWrite } from '../../mutation/group-mutation-contracts.ts';
import { readPresentGroupParticipant } from '../../presence/read-present-group-participant.ts';
import { computeSessionViewNotices } from '../compute-group-session-view-publication.ts';
import type { GroupSessionSeriesService } from './group-session-series-service.ts';
import { readGroupSessionViewAudience } from '../read-group-session-view-audience.ts';
import { prepareSeriesOccurrence } from './prepare-series-occurrence.ts';

interface SeriesHostChangeInput {
    readonly before: StoredSessionSeries;
    readonly dependencies: GroupSessionSeriesService.Dependencies;
    readonly mutation: GroupSessionSeriesService.Mutation;
    readonly command: Extract<SeriesCommand, { action: 'offer-host' | 'accept-host' }>;
    readonly date: SeriesOccurrence;
    readonly now: number;
    readonly traceId: string;
}
interface SeriesHostChange {
    readonly after: StoredSessionSeries;
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
    readonly notice?: ViewInvalidationPublication;
    readonly write?: GroupMutationComputedWrite;
}

export async function prepareSeriesHostChange(input: SeriesHostChangeInput): Promise<SeriesHostChange> {
    const { before, dependencies, mutation, command, date, now, traceId } = input;
    const host = before.hosts.find(row => row.ordinal === date.ordinal);
    const hostId = host?.hostId ?? before.organizer;
    const view: SeriesView = { ...before.view, revision: before.view.revision + 1 };
    const { actor } = mutation;
    const remaining = before.hosts.filter(row => row.ordinal !== date.ordinal);
    if (command.action === 'offer-host') {
        if (actor.principalId !== before.organizer || command.recipientId === hostId) throw new GroupMutationAuthorizationError('Only the series organizer can offer control to another participant.');
        const recipient = await readPresentGroupParticipant({ ...dependencies, scope: date.roomRef, player: command.recipientId, now, allowSpectator: false });
        if (!recipient) throw new GroupMutationAuthorizationError('A present player must receive the host offer.');
        const audience = await readGroupSessionViewAudience(dependencies.runtime, date.roomRef, now);
        const notice = computeSessionViewNotices(recipient.group, true, { createdAtEpochMs: now, traceId,
            changeId: computeSha256CanonicalJson({ series: mutation.series, ordinal: date.ordinal, revision: view.revision }),
            serviceId: dependencies.serviceId, retentionMs: dependencies.finishedRetentionMs,
            principalIds: [...audience.principalIds, hostId, before.organizer, command.recipientId, ...(host?.offer ? [host.offer.recipientId] : [])] });
        const offer = { recipientId: command.recipientId, offerId: 'host-' + view.revision, expiresAtEpochMs: now + dependencies.handoverWindowMs };
        return { notice, fences: recipient.fences, after: { ...before, view, hosts: [...remaining, { ordinal: date.ordinal, hostId, offer }] } };
    }
    if (!host?.offer || host.offer.recipientId !== actor.principalId || host.offer.offerId !== command.offerId || now >= host.offer.expiresAtEpochMs) {
        throw new GroupMutationAuthorizationError('Date host offer has changed or expired.');
    }
    const recipient = await readPresentGroupParticipant({ ...dependencies, scope: date.roomRef, player: actor.principalId, now, sessionId: actor.sessionId, allowSpectator: false });
    if (!recipient) throw new GroupMutationAuthorizationError('The accepting player must be present.');
    const write = await prepareSeriesOccurrence({ ...input, view, action: 'accept-host' });
    return { write, fences: recipient.fences, after: { ...before, view, hosts: [...remaining, { ordinal: date.ordinal, hostId: actor.principalId, offer: null }] } };
}
