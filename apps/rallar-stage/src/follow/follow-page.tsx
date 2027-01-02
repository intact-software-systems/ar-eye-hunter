import { useSyncExternalStore } from 'react';

import { SCREEN_NAME } from '../audience/resolve-guest-sender.ts';
import { JoinForm, JoinRefusalNotice } from './join-form.tsx';
import { PhoneView } from './phone-view.tsx';
import { ScreenView } from './screen-view.tsx';
import type { StageVisit } from './stage-visit.ts';

interface FollowPageProps {
    readonly page: 'join' | 'screen';
    /** Undefined for an address that names no show. */
    readonly visit: StageVisit | undefined;
}

/** The page of a guest's phone or of the big screen. */
export function FollowPage({ page, visit }: FollowPageProps) {
    return (
        <main className={page === 'screen' ? 'screen' : 'phone'}>
            {visit
                ? <Visit page={page} visit={visit} />
                : <p role="alert">This link opens no show. Ask the host for a new one.</p>}
        </main>
    );
}

function Visit({ page, visit }: FollowPageProps & { readonly visit: StageVisit; }) {
    const state = useSyncExternalStore(visit.onChange, visit.getState);
    switch (state.phase) {
        case 'opening':
            return <p role="status">Opening…</p>;
        case 'asks-name':
            return page === 'join'
                ? <JoinForm refusal={state.refusal} isJoining={state.isJoining} join={(name) => visit.join(name)} />
                : state.refusal
                ? <JoinRefusalNotice refusal={state.refusal} page={page} retry={() => visit.join(SCREEN_NAME)} />
                : <p role="status">Opening the big screen…</p>;
        case 'following': {
            const View = page === 'join' ? PhoneView : ScreenView;
            return <View view={state.view} follower={state.follower} roomId={visit.link.roomId} />;
        }
        case 'over':
            return <ShowOver />;
        case 'failed':
            return <VisitFailed />;
    }
}

function VisitFailed() {
    return (
        <div className="centre" role="alert">
            <p>Something went wrong in this browser.</p>
            <button type="button" onClick={() => location.reload()}>Try again</button>
        </div>
    );
}

function ShowOver() {
    return (
        <div className="centre">
            <h1>The show has ended</h1>
            <p>See you next time.</p>
        </div>
    );
}
