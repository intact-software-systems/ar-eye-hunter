// Playwright installs this function in each new document before the application constructs its peers.
export function observeSelectedPairs(): void {
    const native = window.RTCPeerConnection;
    const samples: object[] = [];
    Reflect.set(window, 'mixedRtcSamples', samples);
    window.RTCPeerConnection = class extends native {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            const timer = setInterval(async () => {
                if (this.connectionState === 'closed' || samples.length >= 2500) {
                    clearInterval(timer);
                    return;
                }
                const stats = await this.getStats().catch(() => undefined);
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
                    samples.push({
                        selected: true,
                        local: stats.get(pair.localCandidateId)?.candidateType,
                        remote: stats.get(pair.remoteCandidateId)?.candidateType,
                        currentRoundTripTime: pair.currentRoundTripTime
                    });
                });
            }, 200);
        }
    };
}
