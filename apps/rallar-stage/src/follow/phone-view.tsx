import { useState } from 'react';

import { CheerControls } from '../cheers/cheer-controls.tsx';
import { ConnectionNotice } from '../connection/connection-notice.tsx';
import { AskForm } from './ask-form.tsx';
import { PhonePoll, PhoneResult } from './phone-poll.tsx';
import type { ShowFollower } from './show-follower.ts';

interface PhoneViewProps {
    readonly view: ShowFollower.State;
    readonly follower: ShowFollower;
}

export function PhoneView({ view, follower }: PhoneViewProps) {
    const { show, displayName, isHostHere, connection } = view;
    return (
        <>
            <header>
                <h1>{show?.showName ?? 'Rallar Stage'}</h1>
                {displayName && <p>You’re in, {displayName}</p>}
            </header>
            <ConnectionNotice connection={connection} reconnect={() => follower.reconnect()} />
            {!isHostHere && <p className="notice" role="status">The host will be right back</p>}
            <PhoneScene view={view} follower={follower} />
            {show && <CheerControls feed={follower.cheers} />}
        </>
    );
}

function PhoneScene({ view, follower }: PhoneViewProps) {
    const { told, isHostHere, connection } = view;
    const scene = view.show?.scene;
    // Kept here, where it outlives the scenes that come between.
    const [questionDraft, setQuestionDraft] = useState('');
    const isHostInReach = isHostHere && connection.kind === 'here';
    switch (scene?.kind) {
        case 'poll':
            return (
                <PhonePoll
                    poll={scene}
                    votes={told.votes}
                    isHostInReach={isHostInReach}
                    choose={(choice) => follower.toHost.vote(scene.pollId, choice)}
                />
            );
        case 'result':
            return <PhoneResult result={scene} votes={told.votes} />;
        case 'questions':
            return (
                <AskForm
                    scene={scene}
                    asked={told.question}
                    isHostInReach={isHostInReach}
                    draft={questionDraft}
                    write={setQuestionDraft}
                    ask={(text) => follower.toHost.ask(text)}
                />
            );
        case 'line':
        case undefined:
            return (
                <div className="centre" aria-live="polite">
                    {scene?.line
                        ? <p className="line">{scene.line}</p>
                        : <p>{scene ? 'Watch the big screen.' : 'Getting the show…'}</p>}
                </div>
            );
    }
}
