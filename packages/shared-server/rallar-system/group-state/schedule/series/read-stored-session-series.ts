import { requireExactKeys, requirePositiveInteger, requireRecord } from '@shared/api/exact-object-decoding.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeSeriesHostView, decodeSeriesView } from '@shared/api/group-sessions/decode-session-series-view.ts';
import type { SeriesHostView, SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../../../runtime-state/runtime-state-repository.ts';
import { groupStateGroupStorageKey } from '../../persistence/aggregate/group-aggregate-storage-keys.ts';

export const SERIES_NAMESPACE = 'group-sessions:weekly-series';

export interface StoredSessionSeries {
    readonly organizer: string;
    readonly view: SeriesView;
    readonly hosts: readonly { readonly ordinal: number; readonly hostId: string; readonly offer: SeriesHostView['offer'] }[];
}

interface SessionSeriesEntry {
    readonly entry: RuntimeStateEntry;
    readonly value: StoredSessionSeries;
}

export async function readStoredSessionSeries(
    runtime: RuntimeStateRepositoryLike, series: GroupRef
): Promise<SessionSeriesEntry | null> {
    const entry = await runtime.findEntry(SERIES_NAMESPACE, groupStateGroupStorageKey(series));
    if (!entry) return null;
    const row = requireRecord(JSON.parse(entry.value), 'Stored series');
    requireExactKeys(row, ['organizer', 'view', 'hosts'], 'Stored series');
    const view = decodeSeriesView(row.view);
    if (view.seriesId !== series.groupId || !view.occurrences.length || view.occurrences.length > 104 ||
        view.occurrences.some((date, index) => date.ordinal !== index + 1 || !isSameGroupScope(date.roomRef, series)) || !Array.isArray(row.hosts)) throw new TypeError('Invalid stored series scope.');
    const hosts = row.hosts.map(value => {
        const host = requireRecord(value, 'Occurrence host');
        requireExactKeys(host, ['ordinal', 'hostId', 'offer'], 'Occurrence host');
        const { ordinal, ...fields } = host;
        requirePositiveInteger(ordinal, 'Host occurrence');
        const { hostId, offer } = decodeSeriesHostView({ ...fields, canManageSeries: false });
        return { ordinal: Number(ordinal), hostId, offer };
    });
    if (new Set(hosts.map(host => host.ordinal)).size !== hosts.length || hosts.some(host => !view.occurrences[host.ordinal - 1] || view.occurrences[host.ordinal - 1]!.cancelled)) throw new TypeError('Invalid stored occurrence host.');
    return { entry, value: { organizer: assertValidRallarRouteId(row.organizer), view, hosts } };
}
