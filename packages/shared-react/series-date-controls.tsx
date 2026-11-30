import type { AuthSession } from '@shared/api/api-config.ts';
import type { SeriesCommand, SeriesEdit, SeriesHostView, SeriesOccurrence, SeriesPreview, SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { RallarSessionSeries } from '@shared-web/browser/rooms/sessions/rallar-session-series.ts';
import { useEffect, useRef, useState } from 'react';
import { CalendarFields, weeklyFields } from './series-calendar-fields.tsx';

interface SeriesDateControlsProps {
    readonly series: RallarSessionSeries;
    readonly session: AuthSession;
    readonly selected: SeriesOccurrence;
    readonly view: SeriesView;
    readonly busy: boolean;
    readonly run: (action: () => Promise<void>) => Promise<void>;
    readonly change: (command: SeriesCommand) => Promise<void>;
}

export function SeriesDateControls({ series, session, selected, view, busy, run, change }: SeriesDateControlsProps) {
    const [host, setHost] = useState<SeriesHostView>();
    const [reviewed, setReviewed] = useState<{ edit: SeriesEdit; preview: SeriesPreview }>();
    const [error, report] = useState('');
    const controller = useRef(new AbortController());
    useEffect(() => {
        const lifetime = new AbortController();
        controller.current = lifetime;
        void series.host(selected.ordinal, session, lifetime.signal).then(current => {
            if (!lifetime.signal.aborted) { setHost(current); report(''); }
        }).catch(reason => {
            if (lifetime.signal.aborted) return;
            setHost(undefined);
            if (!(reason instanceof ApiHttpError && [401, 403, 404].includes(reason.status))) report(toError(reason).message);
        });
        setReviewed(undefined);
        return () => lifetime.abort();
    }, [series, session.sessionId, selected.ordinal, view]);
    return <>
        {error && <p role="alert">{error}</p>}
            {host?.canManageSeries && <>
                <form key={selected.ordinal} onSubmit={event => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    const edit: SeriesEdit = { scope: data.get('apply') === 'future' ? 'future' : 'date',
                        ordinal: selected.ordinal, schedule: data.get('operation') === 'cancel' ? null : weeklyFields(data) };
                    void run(async () => {
                        const signal = controller.current.signal;
                        const preview = await series.preview(edit, session, signal);
                        signal.throwIfAborted();
                        setReviewed({ edit, preview });
                    });
                }} onChange={() => setReviewed(undefined)}>
                    <label>Apply to<select name="apply"><option value="date">This date only</option><option value="future">This and future dates</option></select></label>
                    <label>Date change<select aria-label="Date change" name="operation"><option value="reschedule">Reschedule</option><option value="cancel">Cancel</option></select></label>
                    <CalendarFields schedule={{ ...view.schedule, firstDate: selected.localDate }} />
                    <button disabled={busy}>Preview changes</button>
                </form>
                {reviewed && <><ul>{reviewed.preview.changes.map(change => <li key={change.ordinal}>
                    {change.before === null ? 'New date' : new Date(change.before).toLocaleString()} · {change.outcome} · {change.bookings} bookings
                    {change.after !== null && ' · ' + new Date(change.after).toLocaleString()}
                </li>)}</ul>
                    <button disabled={busy} onClick={() => void run(() => change({ action: 'edit', edit: reviewed.edit, previewId: reviewed.preview.previewId }))}>Confirm changes</button></>}
                <form onSubmit={event => {
                    event.preventDefault();
                    const recipientId = String(new FormData(event.currentTarget).get('recipient'));
                    void run(() => change({ action: 'offer-host', ordinal: selected.ordinal, recipientId }));
                }}><label>Present participant ID<input required name="recipient" /></label><button disabled={busy}>Offer hosting for this date</button></form>
            </>}
            {host?.offer?.recipientId === session.clientId && <button disabled={busy} onClick={() => {
                if (host.offer) void run(() => change({ action: 'accept-host', ordinal: selected.ordinal, offerId: host.offer!.offerId }));
            }}>Accept hosting for this date</button>}
    </>;
}
