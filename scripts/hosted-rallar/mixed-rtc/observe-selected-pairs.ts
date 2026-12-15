// Playwright installs this function in each new document before the application constructs its peers.
export function observeSelectedPairs(): void {
    const native = window.RTCPeerConnection;
    const samples: object[] = [];
    Reflect.set(window, 'mixedRtcSamples', samples);
    window.RTCPeerConnection = class extends native {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            let sampling = false;
            const timer = setInterval(async () => {
                if (this.connectionState === 'closed' || samples.length >= 2500) {
                    clearInterval(timer);
                    return;
                }
                const endurance = window.mixedRtcEndurance;
                if (endurance && sampling) {
                    return;
                }
                sampling = true;
                const capture = endurance ? { endurance, atMs: performance.now() } : undefined;
                const stats = await this.getStats().catch(() => undefined);
                sampling = false;
                if (!stats) {
                    return;
                }
                stats.forEach((transport) => {
                    if (transport.type !== 'transport' || !transport.selectedCandidatePairId) {
                        return;
                    }
                    const pair = stats.get(transport.selectedCandidatePairId);
                    if (pair?.state !== 'succeeded') {
                        return;
                    }
                    const sample = {
                        selected: true,
                        local: stats.get(pair.localCandidateId)?.candidateType,
                        remote: stats.get(pair.remoteCandidateId)?.candidateType,
                        currentRoundTripTime: pair.currentRoundTripTime
                    };
                    if (capture) {
                        const { endurance, atMs } = capture;
                        if (!endurance.latestIce || endurance.latestIce.atMs <= atMs) {
                            endurance.latestIce = { sample, atMs };
                        }
                    }
                    else {
                        samples.push(sample);
                    }
                });
            }, 200);
        }
    };
}
