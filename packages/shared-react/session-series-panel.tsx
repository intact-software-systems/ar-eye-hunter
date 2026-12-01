import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { lazy, Suspense, useState } from 'react';

export interface SessionSeriesPanelProps {
    readonly scope: StateScope;
    readonly session: AuthSession | undefined;
}

const SeriesEditor = lazy(async () => ({ default: (await import('./session-series-editor.tsx')).SessionSeriesEditor }));

export function SessionSeriesPanel(props: SessionSeriesPanelProps) {
    const [opened, setOpened] = useState(false);
    const invited = new URL(location.href).searchParams.get('series');
    if (invited !== null && !validateRallarRouteId(invited).ok) return <p role="alert">Invalid weekly series invitation.</p>;
    const mayPublish = props.session && !props.session.guestRoom;
    if (!invited && !mayPublish) return null;
    return <>
        {!invited && <button type="button" aria-expanded={opened} onClick={() => setOpened(value => !value)}>Host a weekly series</button>}
        {(invited || opened) && <Suspense fallback={<p role="status">Opening weekly series…</p>}><SeriesEditor {...props} /></Suspense>}
    </>;
}
