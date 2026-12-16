import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';

/** Only a recipient's channel receives, so only its connect installs the lane's recording owner. */
export function installsRecoveryOwner(step: AlmConformanceStepInput): boolean {
    return step.input.recoveryOwner === 'record' && (step.role === 'receiver' || step.role === 'recipient-b');
}
