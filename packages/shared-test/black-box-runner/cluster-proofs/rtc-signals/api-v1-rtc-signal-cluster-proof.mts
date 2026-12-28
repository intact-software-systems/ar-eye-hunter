import { runManagedClusterProof } from '../run-managed-cluster-proof.mts';
import { RtcSignalClusterScenario } from './rtc-signal-cluster-scenario.mts';

async function runRtcSignalClusterProof(): Promise<void> {
    const artifactDir = await runManagedClusterProof({
        applicationNamePrefix: 'rtc-signal-proof',
        queueWorkers: 'every-process',
        runScenario: (scenario) => new RtcSignalClusterScenario(scenario).run()
    });
    console.log(`Artifacts: ${artifactDir}`);
}

if (import.meta.main) {
    await runRtcSignalClusterProof();
}
