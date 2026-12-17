import type { Studio } from '../../world/studio.ts';
import type { Adventure } from './adventures.ts';
import type { useChallenge } from './use-challenge.ts';

export function ChallengeHints(
    { studio, challengeState }: { studio: Studio; challengeState: ReturnType<typeof useChallenge>; }
) {
    const { begin, challenge, placed, done, adventure, learned } = challengeState;
    const { mode, pending, draft } = studio.snapshot();
    function instructions(entry: Adventure) {
        if (entry.name === 'Fish' && mode === 'Create') {
            return 'Bring to life → Swim → This world';
        }
        if (entry.name !== 'Collaboration' || !studio.room) {
            return entry.steps;
        }
        const members = studio.room.access.members;
        if (members.size === 1) {
            return 'Worlds → Share the room code with a friend';
        }
        if ([...members.values()].every((member) => member.role === 'Owner' || member.role === 'Spectator')) {
            return 'Worlds → Host controls → Player';
        }
        return 'Enter world → Carry one crate each';
    }
    const hint = placed ? 'Saving progress…' : mode === 'Draw'
        ? 'Choose Make 3D'
        : pending
        ? 'Choose Place'
        : draft?.abilities?.enabled.includes(challenge?.ability ?? 'Float')
        ? 'Place in world'
        : 'Life → Abilities → ' + challenge?.ability + ' → Keep ability';
    return (
        <>
            {adventure && (
                <button
                    className="challenge"
                    onClick={challengeState.hideAdventure}
                    title="Dismiss adventure"
                >
                    {adventure.name}
                    {learned ? ' complete' : ' · ' + instructions(adventure)}
                </button>
            )}
            {challenge && (
                <button className="challenge" onClick={() => begin(undefined)} title="Dismiss challenge">
                    {done ? challenge.name + ' complete' : challenge.name + ' · ' + hint}
                </button>
            )}
        </>
    );
}
