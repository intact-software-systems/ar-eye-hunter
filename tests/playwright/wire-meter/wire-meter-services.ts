/** The pages reach each API through the byte-counting proxy, so an API listens beside the port it advertises. */
export interface WireMeterApi {
    readonly advertisedPort: number;
    readonly listenPort: number;
}

export const ROOM_API: WireMeterApi = { advertisedPort: 18110, listenPort: 18111 };
export const TOWN_API: WireMeterApi = { advertisedPort: 18084, listenPort: 18114 };
export const TOWN_PAGE_ORIGIN = 'http://127.0.0.1:5182';
export const WIRE_FIGURES_DIRECTORY = 'tmp/perf/wire-meter';
export const WIRE_BUDGET_REPORT_NAME = 'budget-report.md';
/** Set to 1, a run measures only the windows that a budget names, and starts only the servers they need. */
export const BUDGET_WORKLOADS_ONLY = 'WIRE_METER_BUDGET_WORKLOADS_ONLY';

/** The full-stack helpers read where their servers are from these names. */
export const ROOM_ENVIRONMENT = {
    RALLAR_BLACK_BOX_FULL_STACK: '1',
    VITE_RALLAR_API_BASE_URL: toApiBaseUrl(ROOM_API),
    VITE_RALLAR_SPA_BASE_URL: 'http://localhost:18113',
    RALLAR_BLACK_BOX_CONTROL_BASE_URL: 'http://127.0.0.1:18112'
} as const;

export function toApiBaseUrl({ advertisedPort }: WireMeterApi): string {
    return `http://localhost:${advertisedPort}`;
}

export function isBudgetWorkloadsOnly(): boolean {
    return process.env[BUDGET_WORKLOADS_ONLY] === '1';
}
