import {
    createContext,
    useContext,
    useLayoutEffect,
    useState,
    type ReactNode
} from 'react';

import type { StudioView } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import type { Adventure } from './adventures.ts';
import { hasChallengeAbility } from './challenge-progress.ts';
import type { useChallenge } from './use-challenge.ts';

type ChallengeState = ReturnType<typeof useChallenge>;
type ChallengeGoal = 'Make 3D' | 'Place' | 'Place in world' | NonNullable<ChallengeState['challenge']>['ability'];
export const ChallengeGoalContext = createContext<ChallengeGoal | undefined>(undefined);
type WorkshopStep = 'Powers' | 'Abilities' | 'Keep ability';
const CurrentStep = createContext<WorkshopStep | undefined>(undefined);
const ReportStep = createContext<((step: WorkshopStep | undefined) => void) | undefined>(undefined);

export function ChallengeGuide({ goal, children }: { goal: ChallengeGoal | undefined; children: ReactNode; }) {
    const [step, report] = useState<WorkshopStep>();
    return (
        <ChallengeGoalContext value={goal}>
            <ReportStep value={report}>
                <CurrentStep value={step}>{children}</CurrentStep>
            </ReportStep>
        </ChallengeGoalContext>
    );
}

export function useWorkshopStep(step: WorkshopStep | undefined) {
    const report = useContext(ReportStep);
    useLayoutEffect(() => {
        if (step && report) {
            report(step);
            return () => report(undefined);
        }
    }, [step, report]);
    return step ? 'step' : undefined;
}

export function resolveChallengeGoal(view: StudioView, state: ChallengeState): ChallengeGoal | undefined {
    if (!state.challenge || state.placed || view.editing) {
        return;
    }
    if (view.mode === 'Draw') {
        return 'Make 3D';
    }
    if (view.pending) {
        return 'Place';
    }
    if (view.mode === 'Create' && view.draft) {
        const ability = state.challenge.ability;
        return hasChallengeAbility(view.draft, ability) ? 'Place in world' : ability;
    }
}

export function placementLabel(studio: Studio, action: 'Place' | 'Place in world') {
    if (studio.room) {
        return action;
    }
    if (action === 'Place in world') {
        return 'Choose spot';
    }
    return studio.snapshot().placement === 'move' ? 'Move here' : 'Place here';
}

export function ChallengeHints(
    { studio, challengeState }: { studio: Studio; challengeState: ChallengeState; }
) {
    const { begin, challenge, placed, done, adventure, learned } = challengeState;
    const view = studio.snapshot();
    const { mode } = view;
    function instructions(entry: Adventure) {
        if (entry.name === 'Fish' && mode === 'Create') {
            return 'Play in world → Swim → This world';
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
    const goal = useContext(ChallengeGoalContext);
    const step = useContext(CurrentStep);
    const next = goal === 'Place' || goal === 'Place in world' ? placementLabel(studio, goal) : goal;
    const hint = placed ? 'Saving progress…' : next ?? 'Return to Create';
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
                    {done ? challenge.name + ' complete' : (
                        <>
                            <span>{challenge.name} · {step ? step + ' (' + hint + ')' : hint}</span>
                            <span>Dismiss</span>
                        </>
                    )}
                </button>
            )}
        </>
    );
}
