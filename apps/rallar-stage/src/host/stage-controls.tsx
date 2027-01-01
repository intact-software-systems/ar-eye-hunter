import { useRef, useState } from 'react';

import type { Scene } from '../show/scene.ts';
import { toVotesText } from '../show/to-votes-text.ts';
import type { HostStage } from './host-stage.ts';
import { toScene, type HostedShow } from './hosted-show.ts';
import { LineForm } from './line-form.tsx';
import { PollAnswers } from './poll/poll-answers.tsx';
import { PollForm } from './poll/poll-form.tsx';
import { openPoll, showResult } from './poll/poll.ts';

interface StageControlsProps {
    readonly stage: HostStage;
    readonly hosted: HostedShow;
    readonly isDisabled: boolean;
}

/** What is on the big screen and what comes next. An open vote comes first: another step would throw its votes away. */
export function StageControls({ stage, hosted, isDisabled }: StageControlsProps) {
    const [next, setNext] = useState<'line' | 'poll'>('line');
    const { scene } = hosted.show;
    const onScreen = useRef<HTMLOutputElement>(null);
    // A vote opens and ends with a button that then goes away, so the focus goes to what stays.
    const step = (change: (show: HostedShow) => HostedShow) => {
        onScreen.current?.focus();
        stage.update(change);
    };
    const toLine = (line: string) => (show: HostedShow) => toScene(show, { kind: 'line', line });
    const isVoting = scene.kind === 'poll';
    return (
        <>
            <div className={scene.kind === 'result' ? 'on-screen one-line' : 'on-screen'}>
                <span>On the big screen now</span>
                <output ref={onScreen} tabIndex={-1} aria-label="On the big screen now">{toScreenText(scene)}</output>
                {(isVoting || scene.kind === 'result') && (
                    <PollAnswers scene={scene} rightChoice={isVoting ? hosted.rightChoice : scene.rightChoice} />
                )}
            </div>
            {isVoting && (
                <>
                    <p role="status">{toVotesText(scene.receivedIds.length)} so far</p>
                    <div className="actions">
                        <button type="button" disabled={isDisabled} onClick={() => step(showResult)}>
                            Show the result
                        </button>
                        <button type="button" className="quiet" disabled={isDisabled} onClick={() => step(toLine(''))}>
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
                    <LineForm putOnScreen={(line) => stage.update(toLine(line))} isDisabled={isDisabled} />
                </div>
                <div hidden={next !== 'poll'}>
                    <PollForm
                        openPoll={(draft) => step((show) => openPoll(show, draft))}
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
            return scene.line || 'The join code';
        case 'poll':
            return scene.question;
        case 'result':
            return `The result of: ${scene.question}`;
        case 'questions':
            return scene.shown ? `${scene.shown.askedBy}: ${scene.shown.text}` : 'What would you like to ask?';
    }
}
