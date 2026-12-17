import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';

/** Only a recipient's channel receives, so only its connect installs the lane's recording track break listener. */
export function installsTrackBreakListener(step: AlmConformanceStepInput): boolean {
    return step.input.trackBreakListener === 'record' && (step.role === 'receiver' || step.role === 'recipient-b');
}
