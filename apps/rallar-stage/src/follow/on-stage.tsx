import type { SubmitEvent } from 'react';

import { GUEST_LINE_MAX_LENGTH } from '../show/scene.ts';
import type { StageTurn } from './stage-turn.ts';

interface OnStageProps {
    readonly turn: StageTurn.State;
    readonly isHostInReach: boolean;
    write(draft: string): void;
    say(text: string): void;
}

/** The phone of the guest on stage. */
export function OnStage({ turn, isHostInReach, write, say }: OnStageProps) {
    const submit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const text = turn.draft.trim();
        if (text) {
            say(text);
        }
    };
    return (
        <section className="centre ask">
            <div role="status">
                <h2>{turn.isReady ? 'You’re on stage' : 'Getting you on stage…'}</h2>
            </div>
            <form onSubmit={submit} hidden={!turn.isReady}>
                <label htmlFor="stage-line">Your line for the big screen</label>
                <input
                    id="stage-line"
                    value={turn.draft}
                    onChange={(event) => write(event.target.value)}
                    maxLength={GUEST_LINE_MAX_LENGTH}
                    autoComplete="off"
                    required
                />
                <button type="submit">Put it on the screen</button>
            </form>
            <p role="status">{toLineStatus(turn, isHostInReach)}</p>
        </section>
    );
}

function toLineStatus({ isReady, line, isLineShown }: StageTurn.State, isHostInReach: boolean): string {
    if (!line) {
        return isReady ? 'What you send goes straight to everyone, until the host takes the stage back.' : '';
    }
    if (isLineShown) {
        return `Your line is in the show: “${line.text}”`;
    }
    return isHostInReach
        ? `Sending “${line.text}”…`
        : `This phone keeps “${line.text}” and sends it to the host as soon as the host is in reach.`;
}
