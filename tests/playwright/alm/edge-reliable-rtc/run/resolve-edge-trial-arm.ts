import { EDGE_TRIAL_ARMS, type EdgeTrialArm } from '../edge-trial-contract.ts';

/** The way a command names. A name that is none is refused: a run under a wrong name would be judged as that way. */
export function resolveEdgeTrialArm(option: string, name: string): EdgeTrialArm {
    const arm = EDGE_TRIAL_ARMS.find((known) => known === name);
    if (arm === undefined) {
        throw new Error(`${option} is one of ${EDGE_TRIAL_ARMS.join(', ')}, and not ${name}`);
    }
    return arm;
}
