import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { requireEpoch, requireExactKeys, requireRecord } from '@shared/api/exact-object-decoding.ts';
import { decodeSeriesHostView, decodeSeriesPreview, decodeSeriesView } from '@shared/api/group-sessions/decode-session-series-view.ts';
import type { SeriesCommand, SeriesEdit } from '@shared/api/group-sessions/group-session-series.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { readApiBaseUrl } from '../../api-client-config.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import type { SubscribeViewRecovery } from '../../api/subscribe-view-recovery.ts';
import { subscribeViewInvalidations } from '../../api/subscribe-view-invalidations.ts';
import { toStateScopeHttpPath } from '../../api/state-http-path.ts';

/** The invitation identifies a series; each published date has an independent room and booking. */
export class RallarSessionSeries {
    private readonly scope: StateScope;
    private readonly seriesId: string;
    private readonly path: string;

    constructor(scope: StateScope, seriesId: string) {
        this.scope = scope;
        this.seriesId = assertValidRallarRouteId(seriesId);
        this.path = toStateScopeHttpPath(scope) + '/series/' + encodeURIComponent(this.seriesId);
    }

    watch(browser: SubscribeViewRecovery.Browser, changed: () => void): () => void {
        return subscribeViewInvalidations({ browser, scope: this.scope, resource: 'sessions', changed });
    }

    async read(signal?: AbortSignal) {
        const view = decodeSeriesView(await this.request(this.path, null, undefined, signal));
        if (view.seriesId !== this.seriesId || view.occurrences.some(date => !isSameGroupScope(date.roomRef, this.scope))) {
            throw new TypeError('Series dates do not belong to the requested scope.');
        }
        return view;
    }

    async preview(edit: SeriesEdit, session: AuthSession, signal?: AbortSignal) {
        const preview = decodeSeriesPreview(await this.request(this.path + '/preview', session, edit, signal));
        if (preview.changes.some(change => !isSameGroupScope(change.roomRef, this.scope))) throw new TypeError('Preview contains a date outside the series scope.');
        return preview;
    }

    async host(ordinal: number, session: AuthSession, signal?: AbortSignal) {
        if (!Number.isSafeInteger(ordinal) || ordinal < 1) throw new TypeError('Invalid occurrence ordinal.');
        return decodeSeriesHostView(await this.request(this.path + '/dates/' + ordinal + '/host', session, undefined, signal));
    }

    async change(command: SeriesCommand, requestId: string, session: AuthSession, signal?: AbortSignal): Promise<number> {
        const result = requireRecord(await this.request(toApiMutationRequestPath(this.path, requestId), session, command, signal), 'Series acknowledgement');
        requireExactKeys(result, ['revision'], 'Series acknowledgement');
        requireEpoch(result.revision, 'Series revision');
        return result.revision;
    }

    private request(path: string, authSession: AuthSession | null, body: object | undefined, signal?: AbortSignal): Promise<ApiJsonValue> {
        return sendApiHttpRequest({ baseUrl: readApiBaseUrl(), path, body, method: body ? 'POST' : 'GET', options: { authSession, signal } });
    }
}
