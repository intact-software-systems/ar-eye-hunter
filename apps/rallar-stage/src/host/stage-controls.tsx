import { useRef, useState } from 'react';

import { isTakenUp, type GuestScene, type Scene } from '../show/scene.ts';
import { toVotesText } from '../show/to-votes-text.ts';
import { takeStageBack } from './guest-turn.ts';
import type { HostStage } from './host-stage.ts';
import { toScene, type HostedShow, type PresentGuest } from './hosted-show.ts';
import { LineForm } from './line-form.tsx';
import { PollAnswers } from './poll/poll-answers.tsx';
import { PollForm } from './poll/poll-form.tsx';
import { openPoll, showResult } from './poll/poll.ts';

interface StageControlsProps {
    readonly stage: HostStage;
    readonly hosted: HostedShow;
    readonly present: readonly PresentGuest[] | undefined;
    readonly isDisabled: boolean;
}

/** What is on the big screen and what comes next. An open vote or a guest on stage comes first. */
export function StageControls({ stage, hosted, present, isDisabled }: StageControlsProps) {
    const [next, setNext] = useState<'line' | 'poll'>('line');
    const { scene } = hosted.show;
    const onScreen = useRef<HTMLOutputElement>(null);
    // A vote and a guest's turn end with a button that then goes away, so the focus goes to what stays.
    const step = (change: (show: HostedShow) => HostedShow) => {
        onScreen.current?.focus();
        stage.update(change);
    };
    const toLine = (line: string) => (show: HostedShow) => toScene(show, { kind: 'line', line });
    const isVoting = scene.kind === 'poll';
    return (
        <>
            <div className="on-screen" data-scene={scene.kind}>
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
            {scene.kind === 'guest' && (
                <GuestControls
                    guest={scene}
                    present={present}
                    isDisabled={isDisabled}
                    takeBack={() => step(takeStageBack)}
                />
            )}
            {/* Hidden and not removed, so that what the host has written so far stays. */}
            <div className="next" hidden={isTakenUp(scene)}>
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

interface GuestControlsProps {
    readonly guest: GuestScene;
    readonly present: readonly PresentGuest[] | undefined;
    readonly isDisabled: boolean;
    takeBack(): void;
}

function GuestControls({ guest, present, isDisabled, takeBack }: GuestControlsProps) {
    return (
        <>
            <p role="status">{toGuestStatus(guest, present)}</p>
            <div className="actions">
                <button type="button" disabled={isDisabled} onClick={takeBack}>Take the stage back</button>
            </div>
        </>
    );
}

/** Nothing while this page is not connected and cannot know. */
function toGuestStatus({ principalId, name }: GuestScene, present: readonly PresentGuest[] | undefined): string {
    if (!present) {
        return '';
    }
    const guest = present.find((candidate) => candidate.principalId === principalId);
    if (!guest) {
        return `${name} is away. Wait a moment, or take the stage back.`;
    }
    return guest.canSend ? `What ${name} sends goes straight to everyone.` : `Getting ${name} on stage…`;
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
        case 'guest':
            return scene.line ? `${scene.name}: ${scene.line.text}` : `${scene.name} is on stage`;
    }
}
