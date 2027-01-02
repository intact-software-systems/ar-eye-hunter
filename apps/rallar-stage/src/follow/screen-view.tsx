import type { CSSProperties } from 'react';

import { ShownCheers } from '../cheers/shown-cheers.tsx';
import { ConnectionNotice } from '../connection/connection-notice.tsx';
import { JoinCode } from '../show/join-code.tsx';
import type { GuestScene, PollScene, ResultScene, Scene } from '../show/scene.ts';
import { toStageLink } from '../show/stage-link.ts';
import { toVotesText } from '../show/to-votes-text.ts';
import type { ShowFollower } from './show-follower.ts';

interface ScreenViewProps {
    readonly view: ShowFollower.State;
    readonly follower: ShowFollower;
    readonly roomId: string;
}

/** Text takes an area, so the size at which a line fills the screen falls with the root of its length. */
function toLineFit(line: string): CSSProperties {
    return { '--line-fit': 1 / Math.sqrt(line.length) } as CSSProperties;
}

export function ScreenView({ view, follower, roomId }: ScreenViewProps) {
    const { show, isHostHere, connection } = view;
    // Without the host nobody renews the invitation, so the code could be an old one.
    const invitationSecret = isHostHere && connection.kind === 'here' ? show?.invitationSecret : undefined;
    const isLobby = show?.scene.kind === 'line' && show.scene.line === '';
    return (
        <>
            <header>
                <h1>{show?.showName ?? 'Rallar Stage'}</h1>
            </header>
            <ConnectionNotice connection={connection} reconnect={() => follower.reconnect()} />
            {!isHostHere && <p className="notice" role="status">The host will be right back</p>}
            {!show && <p className="centre" role="status">Getting the show…</p>}
            <div className="scene" aria-live="polite">{show && !isLobby && <ScreenScene scene={show.scene} />}</div>
            {invitationSecret && (
                <aside className={isLobby ? 'large' : undefined}>
                    <JoinCode joinLink={toStageLink(location.origin, { page: 'join', roomId, invitationSecret })} />
                    <div>
                        <h2>Point your phone here to join</h2>
                        <p>No account needed</p>
                    </div>
                </aside>
            )}
            <ShownCheers feed={follower.cheers} />
        </>
    );
}

function ScreenScene({ scene }: { readonly scene: Scene; }) {
    switch (scene.kind) {
        case 'line':
            return <p className="line" style={toLineFit(scene.line)}>{scene.line}</p>;
        case 'poll':
        case 'result':
            return <ScreenPoll scene={scene} />;
        case 'guest':
            return <ScreenGuest {...scene} />;
        case 'questions':
            return scene.shown
                ? (
                    <>
                        <p className="line" style={toLineFit(scene.shown.text)}>{scene.shown.text}</p>
                        <p className="asked-by">Asked by {scene.shown.askedBy}</p>
                    </>
                )
                : (
                    <>
                        <p className="line" style={toLineFit('What would you like to ask?')}>
                            What would you like to ask?
                        </p>
                        <p>Send it from your phone.</p>
                    </>
                );
    }
}

function ScreenGuest({ name, line }: GuestScene) {
    const title = `${name} is on stage`;
    return line
        ? (
            <>
                <p className="on-stage">{title}</p>
                <p className="line" style={toLineFit(line.text)}>{line.text}</p>
            </>
        )
        : <p className="line" style={toLineFit(title)}>{title}</p>;
}

function ScreenPoll({ scene }: { readonly scene: PollScene | ResultScene; }) {
    return (
        <>
            <h2 className="poll-question" style={toLineFit(scene.question)}>{scene.question}</h2>
            {scene.kind === 'result'
                ? <ScreenTotals result={scene} />
                : (
                    <ul className="screen-choices">
                        {scene.choices.map((text, choice) => <li key={choice}>{text}</li>)}
                    </ul>
                )}
            <p>
                {scene.kind === 'result'
                    ? toResultText(scene)
                    : `${scene.receivedIds.length} ${scene.receivedIds.length === 1 ? 'has' : 'have'} voted`}
            </p>
        </>
    );
}

/** The longest bar belongs to the choice with the most votes. */
function ScreenTotals({ result }: { readonly result: ResultScene; }) {
    const mostVotes = Math.max(1, ...result.totals);
    return (
        <ul className="screen-choices">
            {result.choices.map((text, choice) => {
                const total = result.totals[choice]!;
                const isRight = choice === result.rightChoice;
                return (
                    <li
                        key={choice}
                        className={isRight ? 'right' : undefined}
                        style={{ '--share': total / mostVotes } as CSSProperties}
                    >
                        <span>{isRight && '✓\u00a0'}{text}</span>
                        <span>{total}</span>
                    </li>
                );
            })}
        </ul>
    );
}

function toResultText({ totals, rightChoice }: ResultScene): string {
    const voteCount = totals.reduce((sum, count) => sum + count, 0);
    return rightChoice === null
        ? toVotesText(voteCount)
        : `${totals[rightChoice]} of ${voteCount} had the right answer`;
}
