import { useState } from 'react';

import type { Scene } from '../show/scene.ts';
import { toVotesText } from '../show/to-votes-text.ts';
import type { HostStage } from './host-stage.ts';
import { toScene } from './hosted-show.ts';
import { LineForm } from './line-form.tsx';
import { PollForm } from './poll-form.tsx';
import { openPoll, showResult } from './poll.ts';

interface StageControlsProps {
    readonly stage: HostStage;
    readonly scene: Scene;
    readonly isDisabled: boolean;
}

/** What is on the big screen and what comes next. An open vote comes first: another step would throw its votes away. */
export function StageControls({ stage, scene, isDisabled }: StageControlsProps) {
    const [next, setNext] = useState<'line' | 'poll'>('line');
    const putOnScreen = (line: string) => stage.update((hosted) => toScene(hosted, { kind: 'line', line }));
    const isVoting = scene.kind === 'poll';
    return (
        <>
            <div className="on-screen">
                <span>On the big screen now</span>
                <output aria-label="On the big screen now">{toScreenText(scene)}</output>
            </div>
            {isVoting && (
                <>
                    <p role="status">{toVotesText(scene.receivedIds.length)} so far</p>
                    <div className="actions">
                        <button type="button" disabled={isDisabled} onClick={() => stage.update(showResult)}>
                            Show the result
                        </button>
                        <button type="button" className="quiet" disabled={isDisabled} onClick={() => putOnScreen('')}>
                            Drop this vote
                        </button>
                    </div>
                </>
            )}
            {/* Hidden and not removed, so that what the host has written so far stays. */}
            <div className="next" hidden={isVoting}>
                <div className="tabs" role="group" aria-label="What comes next">
                    <button type="button" aria-pressed={next === 'line'} onClick={() => setNext('line')}>A line</button>
                    <button type="button" aria-pressed={next === 'poll'} onClick={() => setNext('poll')}>A vote</button>
                </div>
                <div hidden={next !== 'line'}>
                    <LineForm putOnScreen={putOnScreen} isDisabled={isDisabled} />
                </div>
                <div hidden={next !== 'poll'}>
                    <PollForm
                        openPoll={(draft) => stage.update((hosted) => openPoll(hosted, draft))}
                        isDisabled={isDisabled}
                    />
                </div>
            </div>
        </>
    );
}

function toScreenText(scene: Scene): string {
    switch (scene.kind) {
        case 'line':
            return scene.line || 'Nothing yet';
        case 'poll':
            return scene.question;
        case 'result':
            return `The result of: ${scene.question}`;
        case 'questions':
            return scene.shown ? `${scene.shown.askedBy}: ${scene.shown.text}` : 'What would you like to ask?';
    }
}
