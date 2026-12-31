import { runManagedClusterProof } from '../run-managed-cluster-proof.mts';
import { PROOF_DIRECT_MESSAGE_ENVIRONMENT } from './create-proof-direct-message.mts';
import { RtcSignalClusterScenario } from './rtc-signal-cluster-scenario.mts';

async function runRtcSignalClusterProof(): Promise<void> {
    const artifactDir = await runManagedClusterProof({
        applicationNamePrefix: 'rtc-signal-proof',
        environmentOverrides: PROOF_DIRECT_MESSAGE_ENVIRONMENT,
        queueWorkers: 'every-process',
        runScenario: (scenario) => new RtcSignalClusterScenario(scenario).run()
    });
    console.log(`Artifacts: ${artifactDir}`);
}

if (import.meta.main) {
    await runRtcSignalClusterProof();
}
