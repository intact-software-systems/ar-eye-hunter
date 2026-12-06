import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { requireExactKeys, requirePositiveInteger, requireRecord } from '@shared/api/exact-object-decoding.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { SessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';
import { decodeSeriesCommand, type SeriesCommand, type SeriesEdit, type SeriesHostView, type SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import type { RallarServerAppInbox } from '../../../../rallar-server/rallar-server-app-inbox.ts';
import { fenceRuntimeStateEntry } from '../../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { ViewInvalidationPublication } from '../../../websocket/outbox/compute-view-invalidation-publication.ts';
import type { RuntimeStateRepositoryLike } from '../../../../runtime-state/runtime-state-repository.ts';
import type { AppInboxMessageContext } from '../../../app-inbox/app-inbox-contracts.ts';
import type { AuthSessionPersistence } from '../../../auth/persistence/auth-session-persistence.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../../auth/persistence/auth-storage-keys.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { remainingAuthorityFences } from '../../mutation/write/remaining-authority-fences.ts';
import { computeGuardedViewPublication, writeGuardedViewPublication } from '../../../websocket/outbox/guarded-view-publication.ts';
import { GroupMutationAuthorizationError } from '../../group-mutation-authority.ts';
import type { GroupMutationComputedWrite } from '../../mutation/group-mutation-contracts.ts';
import { writeGroupMutation } from '../../mutation/write/write-group-mutation.ts';
import { groupStateGroupStorageKey } from '../../persistence/aggregate/group-aggregate-storage-keys.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import { previewSeriesEdit } from './preview-series-edit.ts';
import { publishWeeklySeries } from './plan-session-series.ts';
import { prepareSeriesOccurrence } from './prepare-series-occurrence.ts';
import { prepareSeriesHostChange } from './prepare-series-host-change.ts';
import { readStoredSessionSeries, SERIES_NAMESPACE, type StoredSessionSeries } from './read-stored-session-series.ts';

export namespace GroupSessionSeriesService {

    export interface Actor { readonly principalId: string; readonly sessionId: string; }
    export interface Mutation { readonly series: GroupRef; readonly actor: Actor; readonly requestId: string; readonly command: SeriesCommand; }
    export interface Dependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly runtime: RuntimeStateRepositoryLike;
        readonly groups: GroupStateRepository;
        readonly authSessions: Pick<AuthSessionPersistence, 'findSessionBySessionIdEntry'>;
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly offerWindowsByApplication?: Readonly<{ [applicationId: string]: SessionOfferWindows }>;
        readonly handoverWindowMs: number;
        readonly nowEpochMs: () => number;
    }
}

export class GroupSessionSeriesService {
    readonly mutate: RallarServerAppInbox.Operation<GroupSessionSeriesService.Mutation, {revision: number}>;
    private readonly dependencies: GroupSessionSeriesService.Dependencies;

    constructor(dependencies: GroupSessionSeriesService.Dependencies) {
        this.dependencies = dependencies;
        this.mutate = dependencies.appInbox.register({
            type: 'app:rallar-sessions:series',
            decodeEnvelope: ({data}) => {
                const row = requireRecord(data, 'Series mutation');
                requireExactKeys(row, ['series', 'actor', 'requestId', 'command'], 'Series mutation');
                const actor = requireRecord(row.actor, 'Series actor');
                requireExactKeys(actor, ['principalId', 'sessionId'], 'Series actor');
                return { series: decodeExactGroupRef(row.series, 'Series scope'), actor: {
                    principalId: assertValidRallarRouteId(actor.principalId), sessionId: assertValidRallarRouteId(actor.sessionId)
                }, requestId: assertValidRallarRouteId(row.requestId), command: decodeSeriesCommand(row.command) };
            },
            encodeEnvelope: command => ({ data: decodeJsonWireValue(command) }),
            toBinding: command => ({ contextId: computeSha256CanonicalJson({ series: command.series, principal: command.actor.principalId }), resourceId: command.requestId }),
            toLogicalCommand: command => decodeJsonWireValue(command),
            materialize: command => command,
            encodeResult: result => ({ revision: result.revision }),
            decodeResult: value => { const row = requireRecord(value, 'Series result'); requirePositiveInteger(row.revision, 'Series revision'); return { revision: Number(row.revision) }; },
            writeQueuedCommand: (mutation, context) => this.writeQueuedCommand(mutation, context)
        });
    }

    async read(ref: GroupRef): Promise<SeriesView | null> {
        return (await readStoredSessionSeries(this.dependencies.runtime, ref))?.value.view ?? null;
    }

    async preview(ref: GroupRef, actor: GroupSessionSeriesService.Actor, edit: SeriesEdit) {
        const stored = await readStoredSessionSeries(this.dependencies.runtime, ref);
        if (!stored || actor.principalId !== stored.value.organizer) throw new GroupMutationAuthorizationError('Series organizer required.');
        await this.session(actor, null);
        const { changes, previewId } = await previewSeriesEdit({ groups: this.dependencies.groups, view: stored.value.view, edit, now: this.dependencies.nowEpochMs() });
        return { changes, previewId };
    }

    async readHost(ref: GroupRef, ordinal: number, actor: GroupSessionSeriesService.Actor): Promise<SeriesHostView> {
        const stored = await readStoredSessionSeries(this.dependencies.runtime, ref);
        const date = stored?.value.view.occurrences.find(row => row.ordinal === ordinal);
        if (!stored || !date) throw new TypeError('Unknown occurrence.');
        const issued = await this.session(actor, date.roomRef);
        const canManageSeries = !issued.value.guestRoom && stored.value.organizer === actor.principalId;
        if (!canManageSeries) {
            const member = await this.dependencies.groups.findMember({ ...date.roomRef, principalId: actor.principalId });
            if (member?.status !== 'active') throw new GroupMutationAuthorizationError('Date membership required.');
        }
        const host = stored.value.hosts.find(row => row.ordinal === ordinal);
        const hostId = host?.hostId ?? stored.value.organizer;
        const offer = host?.offer;
        return { hostId, canManageSeries, offer: offer && !date.cancelled && offer.expiresAtEpochMs > this.dependencies.nowEpochMs() &&
            (hostId === actor.principalId || offer.recipientId === actor.principalId) ? offer : null };
    }

    private async writeQueuedCommand(mutation: GroupSessionSeriesService.Mutation, context: AppInboxMessageContext<{revision:number}>) {
        const { series, actor, command } = mutation;
        const now = this.dependencies.nowEpochMs();
        const traceId = context.message.id.traceId;
        const before = await readStoredSessionSeries(this.dependencies.runtime, series);
        const date = 'ordinal' in command ? before?.value.view.occurrences.find(row => row.ordinal === command.ordinal) : undefined;
        const issued = await this.session(actor, date?.roomRef ?? null);
        const fences = [fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, issued.entry)];
        const writes: GroupMutationComputedWrite[] = [];
        const attempt = { dependencies: this.dependencies, mutation, now, traceId };
        let after: StoredSessionSeries;
        let hostNotice: ViewInvalidationPublication | undefined;
        if (command.action === 'publish') {
            if (before) throw new TypeError('Series already exists.');
            const view = publishWeeklySeries(series, command, now);
            after = { organizer: actor.principalId, view, hosts: [] };
            for (const date of view.occurrences) writes.push(await prepareSeriesOccurrence({ ...attempt, view, date, action: 'create' }));
        } else if (!before) throw new TypeError('Unknown series.');
        else if (command.action === 'edit') {
            if (before.value.organizer !== actor.principalId) throw new GroupMutationAuthorizationError('Series organizer required.');
            const plan = await previewSeriesEdit({ groups: this.dependencies.groups, view: before.value.view, edit: command.edit, now });
            if (plan.previewId !== command.previewId) throw new TypeError('The series preview has changed.');
            const changed = new Set<number>();
            for (const change of plan.changes) {
                if (change.outcome === 'create' || change.outcome === 'reschedule' || change.outcome === 'cancel') {
                    writes.push(await prepareSeriesOccurrence({ ...attempt, view: plan.after, date: plan.after.occurrences[change.ordinal - 1]!,
                        action: change.outcome, reservationsRevision: plan.revisions.get(change.ordinal) }));
                    changed.add(change.ordinal);
                }
            }
            after = { ...before.value, view: plan.after, hosts: before.value.hosts.filter(row => !changed.has(row.ordinal)) };
        } else {
            if (!date || date.cancelled) throw new TypeError('Unknown or cancelled host occurrence.');
            const change = await prepareSeriesHostChange({ ...attempt, before: before.value, command, date });
            after = change.after;
            fences.push(...change.fences);
            if (change.write) writes.push(change.write);
            hostNotice = change.notice;
        }
        const row = { namespace: SERIES_NAMESPACE, key: groupStateGroupStorageKey(series), value: JSON.stringify(after), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
        const guard = before ? { ...row, operation: 'update' as const, expectedRevision: before.entry.revision } : { ...row, operation: 'insert' as const };
        const publication = computeGuardedViewPublication({ guard, effects: [...remainingAuthorityFences(fences, writes), ...(hostNotice?.provenance ?? [])] }, hostNotice?.outbox ?? []);
        return await this.dependencies.appInbox.commit(context, { revision: after.view.revision }, async tx => {
            await writeGuardedViewPublication(tx, publication);
            for (const write of writes) await writeGroupMutation(tx, write);
        });
    }

    private async session(actor: GroupSessionSeriesService.Actor, scope: GroupRef | null) {
        const issued = await this.dependencies.authSessions.findSessionBySessionIdEntry(actor.sessionId);
        if (!issued || issued.value.clientId !== actor.principalId || issued.value.expiresAtEpochMs <= this.dependencies.nowEpochMs() ||
            (issued.value.guestRoom && (!scope || !isSameGroupRef(scope, issued.value.guestRoom)))) {
            throw new GroupMutationAuthorizationError('A current session with authority in this scope is required.');
        }
        return issued;
    }

}
