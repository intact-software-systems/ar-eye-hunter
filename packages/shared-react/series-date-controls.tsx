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
    const [editScope, setEditScope] = useState<SeriesEdit['scope']>('date');
    const [host, setHost] = useState<SeriesHostView>();
    const [reviewed, setReviewed] = useState<{ edit: SeriesEdit; preview: SeriesPreview }>();
    const [error, report] = useState('');
    const previewLifetime = useRef(new AbortController());
    useEffect(() => {
        const lifetime = new AbortController();
        previewLifetime.current = lifetime;
        return () => lifetime.abort();
    }, []);
    useEffect(() => {
        const lifetime = new AbortController();
        void series.host(selected.ordinal, session, lifetime.signal).then(current => {
            if (lifetime.signal.aborted) return;
            setHost(current);
            if (!current.canManageSeries) setReviewed(undefined);
            report('');
        }).catch(reason => {
            if (lifetime.signal.aborted) return;
            setHost(undefined);
            setReviewed(undefined);
            if (!(reason instanceof ApiHttpError && [401, 403, 404].includes(reason.status))) report(toError(reason).message);
        });
        return () => lifetime.abort();
    }, [series, session.sessionId, selected.ordinal, view]);
    const selectedStart = new Date(selected.startsAtEpochMs);
    const zone = { timeZone: view.schedule.timeZone };
    const selectedDate = selectedStart.toLocaleDateString('sv-SE', { ...zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const selectedTime = selectedStart.toLocaleTimeString('en-GB', { ...zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return <>
        {error && <p role="alert">{error}</p>}
        {host?.canManageSeries && <>
            <form onSubmit={event => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const edit: SeriesEdit = { scope: editScope,
                    ordinal: selected.ordinal, schedule: data.get('operation') === 'cancel' ? null : weeklyFields(data) };
                void run(async () => {
                    const signal = previewLifetime.current.signal;
                    const preview = await series.preview(edit, session, signal);
                    signal.throwIfAborted();
                    setReviewed({ edit, preview });
                });
            }} onChange={() => setReviewed(undefined)}>
                <fieldset disabled={busy}>
                    <label>Apply to<select value={editScope} onChange={event => setEditScope(event.target.value === 'future' ? 'future' : 'date')}>
                        <option value="date">This date only</option>
                        <option value="future">This and future dates</option>
                    </select></label>
                    <label>Date change<select name="operation">
                        <option value="reschedule">Reschedule</option>
                        <option value="cancel">Cancel</option>
                    </select></label>
                    <CalendarFields key={editScope} singleDate={editScope === 'date'} schedule={{ ...view.schedule, firstDate: editScope === 'date' ? selectedDate : selected.localDate,
                        localTime: editScope === 'date' ? selectedTime : view.schedule.localTime }} />
                    <button>Preview changes</button>
                </fieldset>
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
