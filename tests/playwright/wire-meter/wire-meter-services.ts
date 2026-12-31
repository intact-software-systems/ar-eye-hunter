/** The pages reach each API through the byte-counting proxy, so an API listens beside the port it advertises. */
export interface WireMeterApi {
    readonly advertisedPort: number;
    readonly listenPort: number;
}

/** An API that its pages reach over TLS and HTTP/2 through the hosted Caddy, which listens on the advertised port. */
export interface TlsWireMeterApi extends WireMeterApi {
    /** Where Caddy answers plain HTTP. No page uses it, but its configuration serves a second site there. */
    readonly caddyHttpPort: number;
}

export const ROOM_API: WireMeterApi = { advertisedPort: 18110, listenPort: 18111 };
export const TOWN_API: WireMeterApi = { advertisedPort: 18084, listenPort: 18114 };
export const IDLE_ROOM_API: TlsWireMeterApi = { advertisedPort: 18115, listenPort: 18116, caddyHttpPort: 18117 };
export const IDLE_ROOM_API_BASE_URL = `https://localhost:${IDLE_ROOM_API.advertisedPort}`;
export const IDLE_ROOM_PAGE_ORIGIN = 'http://localhost:18118';
export const TOWN_PAGE_ORIGIN = 'http://127.0.0.1:5182';
export const BROWSER_ARGUMENTS = [
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--enable-unsafe-swiftshader'
];
export const WIRE_FIGURES_DIRECTORY = 'tmp/perf/wire-meter';
export const WIRE_BUDGET_REPORT_NAME = 'budget-report.md';
/** Names the one workload of a budget to measure; a run without it measures every workload of the report. */
export const BUDGET_WORKLOAD = 'WIRE_METER_BUDGET_WORKLOAD';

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

export function readBudgetWorkload(): string | undefined {
    return process.env[BUDGET_WORKLOAD];
}
