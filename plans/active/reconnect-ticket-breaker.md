# Short outages cost about 15 seconds offline

Evidence and options only. Nothing is changed.

## What happens

A page that loses its connection for more than about 1.5 s stays offline until about 15.6 s after the drop, however soon the network returns.

1. The page tries to reconnect at once, then after waits of 0.5, 1, 2, 4, 8 and 16 s, and then every 20 s. That puts its tries at about 0, 0.5, 1.5, 3.5, 7.5, 15.5 and 31.5 s.
2. Each try first asks the server for a WebSocket ticket. A circuit breaker in the page guards that request.
3. The third failed ticket request, at 1.5 s, opens the breaker for 10 s. The tries at 3.5 and 7.5 s are refused inside the page and never reach the network.
4. The next request that leaves the page is the one at 15.5 s.

The breaker is in `packages/shared-web/browser/auth/websocket-ticket-http-api.ts`:

| Setting                  | Value                          |
| ------------------------ | ------------------------------ |
| `maxConsecutiveFailures` | 2 (the third failure opens it) |
| `resetTimeoutMs`         | 10 s                           |
| `halfOpenTimeoutMs`      | 10 s                           |
| `slidingWindowMs`        | 10 s                           |

It counts a request that never reached the server the same as a 5xx answer. No application code changes these settings. The reconnect waits are `DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS` in `packages/shared/services/ws-queue-box-client-service.ts`: 12 tries, 0.5 s doubling to 20 s, no jitter.

## Measured

Real browser object in Chromium, API-v1 on PostgreSQL, a proxy that cuts all of the page's traffic to the API. Four runs per cell, 2026-12-22. Seconds from the drop until the socket was open again (median; the spread in a cell was at most 0.5 s):

| Outage | `main` | Trial A | Trial B |
| ------ | ------ | ------- | ------- |
| 0 s    | 0.2    | 0.3     | 0.3     |
| 0.5 s  | 0.7    | 0.7     | 0.7     |
| 1 s    | 1.7    | 1.7     | 1.7     |
| 1.5 s  | 1.7    | 1.7     | 1.7     |
| 2 s    | 15.6   | 3.6     | 3.7     |
| 3 s    | 15.6   | 3.6     | 3.6     |
| 5 s    | 15.7   | 7.6     | 5.6     |
| 8 s    | 15.6   | 15.6    | 9.7     |
| 12 s   | 15.6   | 15.6    | 13.6    |
| 20 s   | 31.6   | 31.6    | 21.6    |

- **Trial A:** a request that got no answer no longer counts as a server failure.
- **Trial B:** trial A, and the wait between tries stops growing at 2 s.

Trial B also raised the number of tries, because 12 tries at 2 s would end after about 20 s.

## What the breaker protects

It limits how often one page asks for a ticket while the server is failing. Ticket requests sent by one page while the ticket endpoint answered 503:

| 503 for | `main` | Trial A | Trial B |
| ------- | ------ | ------- | ------- |
| 5 s     | 3      | 3       | 3       |
| 20 s    | 4      | 4       | 4       |

Both trials keep that protection. During a network outage the requests do not reach the server, so there is nothing to protect. In 20 s of outage the page made 4 attempts on `main`, 6 in trial A and 12 in trial B.

Two other limits stay in place in every variant: 30 ticket requests a minute per session in the page, and 30 a minute per session on the server. Trial B's rate is 30 a minute, so a build of it should wait slightly longer than 2 s.

## Options

1. **Shorter waits, and no-answer does not count (trial B). Recommended.** The page is back about 2 s after the network at every length measured. Two files. After a server restart, pages retry more often: up to one request every 2 to 3 s each instead of every 20 s. The waits have no jitter today, so pages that dropped together retry together; jitter should come with this.
2. **No-answer does not count (trial A).** One file. Helps outages of about 1.5 to 7.5 s; longer ones stay as they are.
3. **State it as a limit.** No code. A drop of over 1.5 s costs about 15 s offline, and one of over 15.5 s about 31 s.

## Not measured

- Many pages reconnecting at once after a server restart.
- Outages over 20 s. From about 30 s the page's server clock runs out and it ends its own connection (#1255). By the settings, tries also stop after 12, about 2 minutes in.
- A real load balancer in front of a stopped server. If it answers 502 or 503, expect the 503 behaviour: after a 5 s failure the page was back at 15.6 s on `main` and in trial A, and at 11.6 s in trial B.
- Firefox and WebKit.

The trial code and scripts are not committed.
