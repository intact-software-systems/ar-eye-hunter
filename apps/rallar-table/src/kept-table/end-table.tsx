import { useState } from 'react';

/** `game`: the game goes on and can be ended for both players. `table`: there is only a table to close. */
export type TableEnding = 'game' | 'table';

interface EndTableProps {
    /** Undefined while the page does not know whether the game started. Nothing can be ended then. */
    readonly ending: TableEnding | undefined;
    /** Rejects when it could not. */
    end(ending: TableEnding): Promise<void>;
}

/** Ends a kept game, or closes its table, after a second press, because nobody can take that back. */
export function EndTable({ ending, end }: EndTableProps) {
    const [asked, setAsked] = useState<TableEnding>();
    const [isEnding, setEnding] = useState(false);
    const [hasFailed, setFailed] = useState(false);
    // A question stays as it was asked. When the game started meanwhile, the player decides again.
    if (!asked || (ending && ending !== asked)) {
        return ending && <button className="link" onClick={() => setAsked(ending)}>{wordsOf[ending].open}</button>;
    }
    const words = wordsOf[asked];
    async function confirm(confirmed: TableEnding) {
        setEnding(true);
        setFailed(false);
        try {
            await end(confirmed);
        }
        catch {
            setEnding(false);
            setFailed(true);
        }
    }
    return (
        <fieldset disabled={isEnding}>
            <legend>{words.question}</legend>
            <button onClick={() => setAsked(undefined)}>{words.stay}</button>
            <button disabled={!ending} onClick={() => void confirm(asked)}>{words.confirm}</button>
            {hasFailed && <p role="alert">{words.failed} Check your connection and try again.</p>}
        </fieldset>
    );
}

const wordsOf = {
    game: {
        open: 'End game',
        question: 'End this game for both of you? You cannot continue it later.',
        stay: 'Keep playing',
        confirm: 'End for both',
        failed: 'Could not end the game.'
    },
    table: {
        open: 'Close table',
        question: 'Close this table? You cannot return to it later.',
        stay: 'Keep table',
        confirm: 'Close now',
        failed: 'Could not close the table.'
    }
};
