import { PROOF_DIRECT_MESSAGE_ENVIRONMENT } from './rtc-signals/create-proof-direct-message.mts';
import { runManagedClusterProof } from './run-managed-cluster-proof.mts';
import { SessionOwnershipClusterScenario } from './session-ownership/session-ownership-cluster-scenario.mts';

async function runSessionOwnershipClusterProof(): Promise<void> {
    const artifactDir = await runManagedClusterProof({
        applicationNamePrefix: 'session-ownership-proof',
        environmentOverrides: PROOF_DIRECT_MESSAGE_ENVIRONMENT,
        // The faulted process must hold the work a production process holds: see the process fault scenarios.
        queueWorkers: 'every-process',
        runScenario: (scenario) => new SessionOwnershipClusterScenario(scenario).run()
    });
    console.log(`Artifacts: ${artifactDir}`);
}

if (import.meta.main) {
    await runSessionOwnershipClusterProof();
}
