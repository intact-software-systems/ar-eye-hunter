import type { RallarBlackBoxTestState } from '../rallar-black-box-test-contracts.ts';
import { createRuntimeResultHistory } from './runtime-result-history.ts';

export function createInitialRuntimeState(
    eventHistory: RallarBlackBoxTestState['eventHistory']
): RallarBlackBoxTestState {
    return {
        eventHistory,
        resultHistory: createRuntimeResultHistory(),
        connection: { connected: false, peerCount: undefined, laneHealth: undefined },
        status: 'idle',
        commandHistory: [],
        events: [],
        failures: [],
        resultCache: {}
    };
}
