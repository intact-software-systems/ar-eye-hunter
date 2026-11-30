import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { requireExactKeys, requirePositiveInteger, requireRecord } from '@shared/api/exact-object-decoding.ts';
import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { SessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';
import { decodeSeriesHostView, decodeSeriesView } from '@shared/api/group-sessions/decode-session-series-view.ts';
import { decodeSeriesCommand, type SeriesCommand, type SeriesEdit, type SeriesHostView, type SeriesOccurrence, type SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import type { RallarServerAppInbox } from '../../../rallar-server/rallar-server-app-inbox.ts';
import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { ViewInvalidationPublication } from '../../websocket/outbox/compute-view-invalidation-publication.ts';
import type { RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import type { AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import type { AuthSessionPersistence } from '../../auth/persistence/auth-session-persistence.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE } from '../../auth/persistence/auth-storage-keys.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import { remainingAuthorityFences } from '../../room-events/remaining-authority-fences.ts';
import { computeGuardedViewPublication, writeGuardedViewPublication } from '../../websocket/outbox/guarded-view-publication.ts';
import { GroupMutationAuthorizationError } from '../group-mutation-authority.ts';
import type { GroupMutationComputedWrite } from '../mutation/group-mutation-contracts.ts';
import { writeGroupMutation } from '../mutation/write/write-group-mutation.ts';
import { groupStateGroupStorageKey } from '../persistence/aggregate/group-aggregate-storage-keys.ts';
import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import { publishWeeklySeries, planSeriesEdit } from './plan-session-series.ts';
import { prepareSeriesOccurrence } from './series-occurrence-write.ts';
import { computeSessionViewNotices } from './compute-group-session-view-publication.ts';
import { readGroupSessionViewAudience } from './read-group-session-view-audience.ts';
import { readSeriesHostPresence } from './series-host-presence.ts';

const SERIES_NAMESPACE = 'group-sessions:weekly-series';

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
        readonly offerWindowsByApplication?: Readonly<Record<string, SessionOfferWindows>>;
        readonly handoverWindowMs?: number;
        readonly nowEpochMs: () => number;
    }
}

interface StoredSeries {
    readonly organizer: string;
    readonly view: SeriesView;
    readonly hosts: readonly { readonly ordinal: number; readonly hostId: string; readonly offer: SeriesHostView['offer'] }[];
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
            handle: (mutation, context) => this.execute(mutation, context)
        });
    }

    async read(ref: GroupRef): Promise<SeriesView | null> {
        return (await this.stored(ref))?.value.view ?? null;
    }

    async preview(ref: GroupRef, actor: GroupSessionSeriesService.Actor, edit: SeriesEdit) {
        const stored = await this.stored(ref);
        if (!stored || actor.principalId !== stored.value.organizer) throw new GroupMutationAuthorizationError('Series organizer required.');
        await this.session(actor, null);
        const { changes, previewId } = await this.plan(stored.value.view, edit, this.dependencies.nowEpochMs());
        return { changes, previewId };
    }

    async readHost(ref: GroupRef, ordinal: number, actor: GroupSessionSeriesService.Actor): Promise<SeriesHostView> {
        const stored = await this.stored(ref);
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

    private async execute(mutation: GroupSessionSeriesService.Mutation, context: AppInboxMessageContext<{revision:number}>) {
        const { series, actor, command } = mutation;
        const now = this.dependencies.nowEpochMs();
        const traceId = context.message.id.traceId;
        const before = await this.stored(series);
        const date = 'ordinal' in command ? before?.value.view.occurrences.find(row => row.ordinal === command.ordinal) : undefined;
        const issued = await this.session(actor, date?.roomRef ?? null);
        const fences = [fenceRuntimeStateEntry(AUTH_SESSIONS_BY_SESSION_NAMESPACE, issued.entry)];
        const writes: GroupMutationComputedWrite[] = [];
        const prepare = (view: SeriesView, date: SeriesOccurrence, action: 'create' | 'reschedule' | 'cancel' | 'accept-host', reservationsRevision?: number) =>
            prepareSeriesOccurrence({ dependencies: this.dependencies, mutation, view, date, action, reservationsRevision, now, traceId });
        let after: StoredSeries;
        let hostNotice: ViewInvalidationPublication | undefined;
        if (command.action === 'publish') {
            if (before) throw new TypeError('Series already exists.');
            const view = publishWeeklySeries(series, command, now);
            after = { organizer: actor.principalId, view, hosts: [] };
            for (const date of view.occurrences) writes.push(await prepare(view, date, 'create'));
        } else if (!before) throw new TypeError('Unknown series.');
        else if (command.action === 'edit') {
            if (before.value.organizer !== actor.principalId) throw new GroupMutationAuthorizationError('Series organizer required.');
            const plan = await this.plan(before.value.view, command.edit, now);
            if (plan.previewId !== command.previewId) throw new TypeError('The series preview has changed.');
            const changed = new Set<number>();
            for (const change of plan.changes) {
                if (change.outcome === 'create' || change.outcome === 'reschedule' || change.outcome === 'cancel') {
                    writes.push(await prepare(plan.after, plan.after.occurrences[change.ordinal - 1]!, change.outcome, plan.revisions.get(change.ordinal)));
                    changed.add(change.ordinal);
                }
            }
            after = { ...before.value, view: plan.after, hosts: before.value.hosts.filter(row => !changed.has(row.ordinal)) };
        } else {
            if (!date || date.cancelled) throw new TypeError('Unknown or cancelled host occurrence.');
            const host = before.value.hosts.find(row => row.ordinal === date.ordinal);
            const hostId = host?.hostId ?? before.value.organizer;
            const view = { ...before.value.view, revision: before.value.view.revision + 1 };
            let next;
            if (command.action === 'offer-host') {
                if (actor.principalId !== hostId || command.recipientId === hostId) throw new GroupMutationAuthorizationError('Only the date host can offer control to another participant.');
                const recipient = await readSeriesHostPresence(this.dependencies, date.roomRef, command.recipientId, now);
                fences.push(...recipient.fences);
                const audience = await readGroupSessionViewAudience(this.dependencies.runtime, date.roomRef, now);
                hostNotice = computeSessionViewNotices(recipient.group, true, { createdAtEpochMs: now, traceId,
                    changeId: computeSha256CanonicalJson({ series, ordinal: date.ordinal, revision: view.revision }),
                    serviceId: this.dependencies.serviceId, retentionMs: this.dependencies.finishedRetentionMs,
                    principalIds: [...audience.principalIds, hostId, command.recipientId, ...(host?.offer ? [host.offer.recipientId] : [])] });
                next = { ordinal: date.ordinal, hostId, offer: { recipientId: command.recipientId, offerId: 'host-' + view.revision, expiresAtEpochMs: now + (this.dependencies.handoverWindowMs ?? 60_000) } };
            } else {
                if (!host?.offer || host.offer.recipientId !== actor.principalId || host.offer.offerId !== command.offerId || now >= host.offer.expiresAtEpochMs) {
                    throw new GroupMutationAuthorizationError('Date host offer has changed or expired.');
                }
                const recipient = await readSeriesHostPresence(this.dependencies, date.roomRef, actor.principalId, now, actor.sessionId);
                fences.push(...recipient.fences);
                writes.push(await prepare(view, date, 'accept-host'));
                next = { ordinal: date.ordinal, hostId: actor.principalId, offer: null };
            }
            after = { ...before.value, view, hosts: [...before.value.hosts.filter(row => row.ordinal !== date.ordinal), next] };
        }
        const row = { namespace: SERIES_NAMESPACE, key: groupStateGroupStorageKey(series), value: JSON.stringify(after), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
        const guard = before ? { ...row, operation: 'update' as const, expectedRevision: before.entry.revision } : { ...row, operation: 'insert' as const };
        const publication = computeGuardedViewPublication({ guard, effects: [...remainingAuthorityFences(fences, writes), ...(hostNotice?.provenance ?? [])] }, hostNotice?.outbox ?? []);
        return await this.dependencies.appInbox.commit(context, { revision: after.view.revision }, async tx => {
            await writeGuardedViewPublication(tx, publication);
            for (const write of writes) await writeGroupMutation(tx, write);
        });
    }

    private async session(actor: GroupSessionSeriesService.Actor, room: GroupRef | null) {
        const issued = await this.dependencies.authSessions.findSessionBySessionIdEntry(actor.sessionId);
        if (!issued || issued.value.clientId !== actor.principalId || issued.value.expiresAtEpochMs <= this.dependencies.nowEpochMs() ||
            (issued.value.guestRoom && (!room || !isSameGroupRef(room, issued.value.guestRoom)))) {
            throw new GroupMutationAuthorizationError('A current session with authority in this scope is required.');
        }
        return issued;
    }

    private async plan(view: SeriesView, edit: SeriesEdit, now: number) {
        const bookings = new Map<number, number>();
        const revisions = new Map<number, number>();
        for (const date of view.occurrences) {
            if (date.ordinal < edit.ordinal || (edit.scope === 'date' && date.ordinal !== edit.ordinal)) continue;
            const row = await this.dependencies.groups.findSessionReservationsEntry(date.roomRef);
            if (!row) continue;
            bookings.set(date.ordinal, row.value.principalIds.length + (row.value.waitlist?.filter(waiter => waiter.state !== 'expired').length ?? 0));
            revisions.set(date.ordinal, row.entry.revision);
        }
        const plan = planSeriesEdit(view, edit, bookings, now);
        // Crossing lobby opening can only protect a date. The current attempt applies the remaining approved edits.
        const previewId = computeSha256CanonicalJson({ series: view.occurrences[0]?.roomRef, revision: view.revision, edit, revisions: [...revisions] });
        return { ...plan, previewId, revisions };
    }

    private async stored(series: GroupRef) {
        const entry = await this.dependencies.runtime.findEntry(SERIES_NAMESPACE, groupStateGroupStorageKey(series));
        if (!entry) return null;
        const row = requireRecord(JSON.parse(entry.value), 'Stored series');
        requireExactKeys(row, ['organizer', 'view', 'hosts'], 'Stored series');
        const view = decodeSeriesView(row.view);
        if (view.seriesId !== series.groupId || view.occurrences.some(date => !isSameGroupScope(date.roomRef, series)) || !Array.isArray(row.hosts)) throw new TypeError('Invalid stored series scope.');
        const hosts = row.hosts.map(value => {
            const host = requireRecord(value, 'Occurrence host');
            requireExactKeys(host, ['ordinal', 'hostId', 'offer'], 'Occurrence host');
            const { ordinal, ...fields } = host;
            requirePositiveInteger(ordinal, 'Host occurrence');
            const { hostId, offer } = decodeSeriesHostView({ ...fields, canManageSeries: false });
            return { ordinal: Number(ordinal), hostId, offer };
        });
        return { entry, value: { organizer: assertValidRallarRouteId(row.organizer), view, hosts } };
    }
}
