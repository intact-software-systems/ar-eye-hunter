# UI User Manual

The Rallar Black Box UI is an operational test surface. It is not a landing page. In simulated mode the blank URL and
provider-only URLs open Recipe Console `Execute`. In `browser-rallar` mode the first screen is the Rallar Server login
gate unless a browser auth session can be restored; after authentication the requested experience opens.

## Startup Modes

Recipe Console is the default:

```text
http://localhost:5176/
```

The URL canonicalizes to the versioned Recipe Console `Execute` route. The
repository catalog and simulated provider let you prepare a deterministic
recipe without editing JSON. Start the local control server to resolve live
agent evidence and exercise create/stage/start lifecycle mutations. A URL
containing only a provider selection, such as `/?provider=simulated`, follows
the same default and keeps that selection.

The local UI does not require login. It uses demo defaults and the simulated provider. Login/auth values are only needed
when `provider=browser-rallar` targets a real environment. After login, REST-capable commands use the stored access
token and client ID.

The Recipe Console command bar shows the active provider mode. The preserved Local Workbench header, bootstrap panel,
configuration panel, and report snapshot show it too. `browser-rallar` requires a real API base URL plus
username/password or `restoreSession=true`; it does not fall back to simulated RTC loopback.

Local Workbench, Shared Test, and the direct diagnostic tabs remain operational, but they are not the blank-URL
experience. Open them from Recipe Console `Advanced` or use an explicit legacy deep link. Local Workbench is:

```text
http://localhost:5176/?experience=legacy&workspace=black-box-runner&tab=local-workbench
```

Control-agent mode configures the browser as a remote agent:

```text
http://localhost:5176/?mode=control&controlUrl=ws%3A%2F%2Flocalhost%3A5180%2Fcontrol&runId=demo-run&agentId=agent-1
```

Useful query parameters:

- `v=1`: select the current Recipe Console URL schema
- `experience=recipe-console` or `experience=legacy`: select the product or preserved diagnostic experience
- `view=execute`, `monitor`, `analyze`, `tune`, `fleet`, or `advanced`: select a Recipe Console primary view
- `mode=control`: start in remote control mode
- `autoConnect=1`: connect to the control server after bootstrap
- `provider=simulated` or `provider=browser-rallar`: select simulated or real-provider execution mode
- `controlUrl`: WebSocket URL, for example `ws://localhost:5180/control`
- `controlToken`: optional run token
- `runId`: stable run identifier
- `agentId`: stable browser agent identifier
- `environment`: logical environment label
- `apiBaseUrl`: base URL used by HTTP commands with relative paths
- `actor`: actor identity
- `sessionId`: browser session/client identity
- `roomId`: Rallar group or room ID
- `transport`: `realtime`, `messages.rtc`, `ws`, or `http`
- `tab` (legacy experience): `auth`, `manual-rallar`, `rooms-clients`, `websocket`, `topology`, `rtc-diagnostics`,
  `local-workbench`,
  `run-manager`, `event-stream`, `rallar-server`, `flow-builder`, or `shared-test`
- `rallarUsername` and `rallarPassword`: login credentials for `browser-rallar`
- `rallarRestoreSession=1`: restore an existing browser auth session for `browser-rallar`
- `rallarRegister=1`: register and log in before connecting when the target environment supports test-user creation
- `rallarLogoutOnClose=1`: log out during real-provider close/reset cleanup instead of only disconnecting
- `rallarLeaveRoomOnClose=0`: opt out of the default best-effort room leave during real-provider close/reset cleanup
- `statsIntervalMs`: periodic control stats interval
- `browserCensusIntervalMs`: browser census interval; `0`, the default, turns it off, otherwise 5000 to 600000
- `reportUploadUrl`: optional REST endpoint for final reports

The page uses `controlUrl`, `apiBaseUrl` and `reportUploadUrl` only when it was built with their origin, or when the page
and the address are both loopback. Otherwise it keeps its own address, says so, and starts no agent. The same holds for
the agent pages you open after typing another control or API address on the page.

## Recipe Console Navigation

Recipe Console keeps the current provider, control state, operational run, and URL normalization state in its top
command bar. Its primary views are:

- `Execute`: choose a repository recipe, open or copy links for local browser agents when needed, resolve targets,
  inspect the compact preflight and manifest details, then follow the single next action through draft, stage, Start confirmation, and Monitor
- `Monitor`: follow lifecycle and participant progress with the first failure and correlated evidence kept prominent
- `Analyze`: import or load bounded artifacts, search evidence, inspect failures, and export redacted findings
- `Tune`: inspect timing distributions and cadence, compare runs and recipe knobs, browse History, apply saved filters,
  and preview retention before an explicit cleanup confirmation
- `Fleet`: inspect bounded cross-run agent, region, route, timing, and failure evidence
- `Advanced`: open preserved direct Rallar and black-box-runner diagnostics with Recipe Console context and a return path

The active view and shareable filters are stored in the versioned URL. Recipe Console views and preserved legacy
surfaces are loaded at their route boundaries rather than retained as one hidden application tree.

## Execute: Launch Agents And Run A Recipe

Stay on `experience=recipe-console&view=execute`. In `Targets`, expand **Add
browser agents** when it is not already open, then:

1. Enter the exact **Control run ID for new agents**.
2. Enter an **Agent ID prefix** and choose an **Agent count** from 1 through 6.
3. Select the recipe. For the deterministic ACK flow, choose **Composite Evidence**.
4. Choose **Open 3 browser agents**. The UI opens blank tabs synchronously, prepares fresh per-agent authority, and then navigates the reserved tabs.
5. Wait for “3 launched browser agents are ready and selected as targets.”
6. Follow **Resolve 3 targets**, **Create draft**, **Stage 3 agents**, **Review and start**, **Start distributed run**, and **Monitor run**.

Create and Stage happen on the first click. Start opens a confirmation dialog
that names the run, recipe, group, control origin, and target count. Registration
and staging acknowledgements update through normal control polling, so do not
use Refresh on the happy path. Refresh, artifact export, preflight/manifest
details, and cancellation remain secondary controls.

If the browser blocks tabs, use **Copy 3 launch links** or an individual **Copy
link for _agent ID_** action and paste each short-lived link into another
tab/window. Copying a link does not by itself prove registration; the manually
opened control-agent page must connect. A wholly blocked Open action mints no
tokens. Partially blocked cohorts mint only for tabs that were successfully
reserved, with fresh Copy actions for the remainder.

In `browser-rallar` mode, sign in at the Rallar Server login gate first. Every
agent gets a fresh one-time API session and a distinct run-scoped control
token. Tokens and tickets are fragment bootstrap data: the child consumes and
immediately scrubs them. Do not copy URLs from history or logs; use the provided
Copy actions for the intentional short-lived handoff.

The setup opens automatically only after control truth shows that the selected
run has no current-safe targets. Polling never opens, closes, or focuses it on
your behalf afterward. Existing connected-agent and restored-run workflows can
leave the setup collapsed and continue directly to Resolve or the current run
phase.

Legacy launch remains available for rollback at:

```text
/?experience=legacy&workspace=black-box-runner&tab=recipes
```

## Analyze: Follow Result Failure Evidence

Stay on `experience=recipe-console&view=analyze`, then import a distributed-
run bundle or load one from Control. Analyze keeps the synthesized first
actionable failure as the main verdict and preserves **Inspect evidence** for
that failure.

Analyze needs `distributed-run.json` and `control-run.json` that match the
control server's snapshot contracts. When either is missing or incomplete,
Analyze rejects the import as unusable instead of showing an invented run;
optional files may be missing. A Hetzner folder from a rejected create request
holds no distributed run; read its `analysis/fix-proposal.md` instead.

When the correlated failed command result contains structured error data, use
this denser path:

1. Read the result failure code, runtime name, actionable message, and first
   retained stack frame directly in the verdict.
2. Choose **Inspect result** to select that correlated result and open the
   normal inspector. This is separate from **Inspect evidence**.
3. Read the retained multiline stack at the top of the inspector, before the
   source and command metadata.
4. Expand **Raw payload JSON** only when you need to verify the result's
   preserved error details against the source artifact.

Failed-result rows repeat compact code and runtime markers plus the actionable
message, so filtered evidence remains identifiable before opening the
inspector. A result without structured failure details shows its value under
**Detail**, as a failure shows its next action. An event or a diagnostic shows
its **Identity summary**: the message, trace and scope identifiers, never the
payload.

## Legacy Header And Tabs

The following header and tab controls belong to the explicit legacy experience. They remain available for diagnostic
and compatibility workflows, including existing deep links.

The header summarizes the current runtime:

- run state
- control connection state
- run ID and agent ID
- actor, session, room, and selected environment
- signaling WebSocket status for browser-rallar RTC work
- RTC connection status derived from Rallar browser status/lifecycle events
- active command and first failure
- last action performed by the UI or bootstrap path

Use this first when a run looks idle. It tells you whether the app is waiting locally, running a command, connected to a
control server, or stuck in reconnect.

On narrow screens the top `Rallar Kit` header starts compact. Use `Show status` to expand the runtime metrics and action
buttons, including logout; use `Hide status` to return to the compact view.

The top tabs split the workspace into:

- `Auth`
- `Manual Rallar`
- `Groups/Clients`
- `WebSocket`
- `Topology`
- `RTC Diagnostics`
- `Local Workbench`
- `Run Manager`
- `Event Stream`
- `Rallar Server`
- `Flow Builder`
- `Shared Test`

Within the legacy experience, the active tab is written to `?tab=...` and saved in browser storage. A blank URL does
not restore that legacy tab; it opens Recipe Console `Execute`. Documented stateful legacy panes retain drafts and live
state while moving between legacy tabs, while other inactive surfaces are lazy or unmounted.

Above the tabs, the `Global Context` bar holds the common values used by the command-center panels:

- API base URL
- application ID
- workspace ID
- room/group ID
- client ID
- session ID

When a user logs in, the client ID and session ID are populated from the authenticated browser session. Editing the
global values updates the defaults used by Manual Rallar, Groups/Clients, WebSocket, RTC Diagnostics, Rallar Server, and
Flow Builder without changing payloads, timeouts, or endpoint-specific fields. `Use login/context` resets the global
values back to the current bootstrap/login context.

On narrow screens `Global Context` starts collapsed so the tabs and active command surface stay close to the top. Use
`Show values` when you need to edit API, application, workspace, group, client, or session defaults.

The `Rallar Browser Trace` strip sits below Global Context. It shows the signaling WebSocket status, RTC status, active
group, peer counts, and newest events whose source topic is `rallar.browser.*`. These events are emitted by the
browser-side Rallar runtime and then bridged into the command-center event store. Each trace item includes wall-clock
time, relative age, delta from the previous trace event, source, kind, severity, transport, connection, actor when
available, and a short payload/failure summary. Use `Rallar Trace` for expanded Rallar browser/direct/server events with
full redacted payloads and complete failure messages. Use `Event Stream` for the generic event table and filters across
every command-center event.

The trace strip can be collapsed with `Hide` when you need more vertical space. Its heading remains visible with mode
and latest severity, and `Show` restores the status summary and recent event rows.

Between Global Context and the trace strip, the legacy `Workspace Mode` switch separates direct live Rallar work from
black-box-runner work:

- `Rallar`: Quick Test, Auth, Groups/Clients, WebSocket, RTC/Realtimes, Topology, RTC Diagnostics, Rallar Data, Media,
  Rallar Server, Rallar Trace, and Event Stream. These tabs execute live operations through the browser Rallar facade or
  Rallar Server directly; they do not execute black-box-runner commands.
- `Rallar black-box-runner`: Shared Test, Manual Rallar, Local Workbench, Flow Builder, Run Manager, and Event Stream.
  These tabs work with recipes, command execution, control runs, or runner artifacts. The local sample replay control
  is shown only in this workspace.

The active mode is stored in the `workspace` query parameter. Existing `tab` deep links still work; opening a
runner-owned tab such as `shared-test` or `run-manager` automatically selects the black-box-runner workspace.

## Mobile And Tablet Use

Recipe Console and the preserved legacy experience support phone, tablet, laptop, and large desktop widths. On iPhone
Max-sized screens the command-center panels
collapse to one-column controls, action buttons use touch-friendly heights, JSON editors stay full width, and dense
state/event rows render as stacked cards instead of compressed tables. Inputs use mobile-safe font sizes to avoid iOS
auto-zoom while editing API URLs, groups, selectors, and JSON.

Large sections are collapsible so the active operation stays close to the top of the screen. The runtime header, Global
Context, Rallar Browser Trace, Direct Rallar Operations, Quick Test summary, and the main input/payload sections in each
mode can be hidden and shown without losing form values or active subscriptions.

On iPad-sized screens the UI keeps compact two-column layouts where there is enough room, while laptops and larger
screens use the wider dashboard grids. Ultra-wide screens keep the same desktop layout in a centered maximum-width shell
instead of stretching controls indefinitely.

In `Rallar` mode, the `Direct Rallar Operations` panel establishes the direct-operation boundary. Its `Check Direct
Rallar` action calls the browser Rallar facade directly, applies the current Global Context defaults, starts/connects
Rallar, and emits `rallar.direct.*` diagnostics into the trace and event stream. If the app is running with the
simulated provider, the panel shows `real backend required` and does not fall back to fake data. The panel is
collapsible; the boundary/status heading remains visible when its details are hidden.

Within the legacy Rallar workspace, `Quick Test` is the default tab and the fastest path for real WS group traffic with
two browser sessions: create or join the group, subscribe the receiving browser, send JSON from either browser, and
inspect received messages in the same tab.

The UI also persists selected command ID, Manual Rallar drafts, Event Stream filters, and Rallar Server request drafts
across reloads. Persisted drafts are sanitized first: Manual Rallar passwords are not stored, JSON editor drafts are
redacted by sensitive keys/known secret values, and invalid JSON editor drafts are dropped instead of being saved with
possible secrets.

## Quick Test

The `Quick Test` tab is a guided Rallar-mode screen for real WS group messaging. It uses the current Global Context
values for API base URL, application, workspace, and group, plus the logged-in browser session.

The top summary shows provider mode, API, user, session, group, signaling WS status, subscription status, receive count,
wait status, and last direct action result. The route preview shows the active destination group, type/topic selector,
context, and whether this browser is subscribed.

Quick Test is split into collapsible `Quick Test Info`, `Quick Test Inputs`, and `Quick Test Payload` sections. Collapse
the summary or payload sections on phones to keep the group/join/send buttons immediately reachable.

Controls include:

- `Create and join group`: create a Rallar Server group using the current Group text as both group ID and display name,
  join it, and keep that value in Global Context.
- `Join group`: join the current Group ID.
- `Subscribe WS`: register `rallar.messages.ws.onMessage(...)`, connect signaling if needed, and join the current group.
- `Unsubscribe WS`: remove the active receive listener.
- `Send WS JSON`: send the payload editor JSON to the group through `rallar.messages.ws.send(...)`.
- `Wait for receive`: wait for one new received message in this browser.
- `Copy diagnostics`: copy redacted context, subscription, last result, error, wait, and recent receive details.

With two logged-in browsers, set the same Group/type/topic in both. Subscribe the receiving browser first, then send from
the other browser. Received payloads appear under `Received Messages` with sender, group, type, topic, context, resource,
and payload. Rallar Server WS tickets are single-use; the browser Rallar facade requests a fresh ticket whenever it opens
or reconnects the signaling socket.

## Auth Command Center

The `Auth` tab is for manual auth/session testing against Rallar Server.
It shows username, client ID, session ID, access-token presence, session expiry, session TTL, WS-ticket presence,
ticket expiry, and ticket TTL. Use separate browser contexts for Alice, Bob, and Charlie so each browser owns a distinct
`auth.session`; REST, WS, RTC, and Rallar Data actions should use the matching Global Context session.

Controls:

- API base URL
- username
- password

Actions:

- `Login`: authenticate and store the browser session
- `Register and login`: create a test user when the target server allows it, then authenticate
- `Restore session`: reload a valid browser auth session from local storage
- `Logout`: call the browser Rallar logout path and close active runtime connections
- `Clear local session`: remove the browser session without calling the server
- `Create WS ticket`: call `/api/auth/ws-ticket` with the active access token
- `Bad credentials`: send an intentional negative login request
- `Missing auth ticket`: request a WS ticket without attaching auth
- `Copy diagnostics`: copy redacted session, ticket, and action-log state
- `Copy auth recipe`: copy a JSON recipe snippet for login and WS-ticket checks

The panel shows provider mode, user, client ID, session ID, token presence, session expiry, WS-ticket presence, and
ticket expiry. Token, ticket, and password values are redacted in visible output.

## Groups/Clients

The `Groups/Clients` tab is for state evidence around groups, clients, sessions, and presence.

Variables:

- API base URL
- application ID
- workspace ID
- group ID
- principal/client ID
- client instance ID
- session ID
- timeout

Actions are grouped into `Groups` and `Clients`. Group actions include Rallar facade refresh/create/join/leave buttons
plus REST buttons for list, create, read, join, leave, group presence, and group events. Client actions include REST
buttons for list, client session connect/heartbeat/disconnect, and client events. `Refresh state` and `Copy state recipe`
remain as shared utility actions.

The latest operation is shown in a request-style status strip with target, status, duration, and the most useful message.
Use that strip for immediate success/failure feedback, then use the recent action list and state tables for historical
evidence.

The tab renders group rows, client rows, state event rows, recent REST actions, and expected/observed/missing client
metrics from RTC diagnostics. Use this tab when you need server-side evidence that a group, membership row, client
session, or presence record exists before testing WS or RTC delivery.

The visible state tables can be filtered to show only groups with at least one member and only clients that are online
or have active sessions. These filters are local UI filters; the REST calls still retrieve the normal server result.
Groups can be sorted by recently active, mutated newest, created newest, online members, member count, name/ID, or
status. Clients can be sorted by online first, recently active, mutated newest, created newest, active session count,
name/ID, or status.

The direct room buttons call the browser Rallar facade for refresh, create, join, and leave. The REST buttons remain the
server evidence path for group/client/session/presence/event endpoints. The assertion metrics show whether the current
client/session appears as a member and whether an expected other browser is visible before you send WS or RTC messages.

## WebSocket Command Center

The `WebSocket` tab is for focused WS testing against Rallar directly. App-level WS group/all sends call
`rallar.messages.ws.send(...)`, and subscriptions call `rallar.messages.ws.onMessage(...)`; they do not execute
black-box-runner `ws.send` commands or use the SPA `browser-rallar-runtime.ts` adapter. Raw `Open`/`Open API WS`
sockets are native browser WebSocket diagnostics for ticket and socket checks; use black-box-runner recipes when those
raw socket checks need repeatable command execution.

Controls include:

- API base URL
- connection name
- application and workspace
- group ID for room-scoped messages
- WS scope: `room`, `all`, or `world`
- type ID, topic ID, context ID, and optional resource ID
- WebSocket URL
- timeout
- payload preset
- JSON payload

The payload presets set both payload and routing fields:

- `Ping - all WS subscribers`: uses `scope = all` and ignores the Group field.
- `Group Message - current group`: uses `scope = room` and sends to the configured Group.
- `Compare WS vs RTC - current group`: uses `scope = room` with comparison type/topic fields for checking WS and RTC
  delivery against the same group.

The default preset is `Group Message - current group`, so the WebSocket tab starts from the joined/global group instead
of broadcasting to all subscribers. `Ping - all WS subscribers` is still available when you intentionally want an
all-scope liveness probe.

The route preview below the payload editor shows the exact destination, selector, context, and transport before send.
The latest-operation status strip shows target, status, duration, and failure text for sends, subscribes, waits, ticket
creation, and raw socket actions. The live status row makes the current app-level WS subscription explicit: subscribed
yes/no, subscribed group, selector, subscribed-since time, signaling WS status, and raw WS status. The `Received WS
Messages` panel shows the same listening state plus received message count and latest payloads. A browser must be
`listening` before it can display app-level Rallar WS messages from another browser.

Actions are split into two groups. `Rallar WS Messages` contains the app-message actions that call
`rallar.messages.ws.*` and `rallar.ws.waitForOpen(...)`. `Raw WebSocket Diagnostics` contains ticket and socket-level
checks such as opening the API WebSocket URL or testing a missing ticket. API-v1 WS tickets are consumed on successful
socket upgrade, so every raw `Open` should use a fresh ticket.

For a group message, set `WS Scope` to `room`, set `Group` to the same group joined by the browsers, and use the same
`Type ID` and `Topic ID` on every sender and receiver. Groups joined from Quick Test, Manual Rallar actions, or
Groups/Clients create/join actions are promoted into Global Context, and the WebSocket tab follows that value while its
group field has not been intentionally changed. Changing `Group` also updates `Context ID` while it still matches the
previous default, so the normal group path is `Group = my-group` and `Context ID = my-group`.

To see received Rallar WebSocket messages on a browser client, open the `WebSocket` tab in that browser and click
`Subscribe WS` before another browser sends. Subscribe registers `rallar.messages.ws.onMessage(...)` for the selected
type/topic, connects Rallar signaling if needed, and joins the selected group for room-scoped subscriptions. The receive
panel moves from `not listening` to `listening` only after the browser has a real app-level WS subscription. Received
app messages appear as `rallar.direct.ws.message` rows in the WebSocket event list plus the dedicated `Received WS
Messages` panel. `Wait for message` watches those rows and the inbound counter.

Actions:

- `Configure WS`: update runtime config for WS testing
- `Create WS ticket`: request `/api/auth/ws-ticket` with the logged-in browser session
- `Open`: execute the current `ws.open` command
- `Open API WS`: open the API-derived URL that uses `{auth.sessionId}` and `{auth.wsTicket}` placeholders
- `Send JSON`: execute `ws.send` with the current payload; in `browser-rallar` this sends through Rallar app-level WS
- `Subscribe WS`: subscribe the current browser to Rallar app-level WS messages for the selected type/topic, ensure
  signaling is connected, and join the selected group for room scope
- `Unsubscribe WS`: remove the active app-level WS subscription
- `Wait for message`: wait for a new inbound WS message event
- `Reconnect`: close and reopen the current WS connection
- `Close`: close the WS connection
- `Cleanup`: close WS and runtime connections for the current tab flow
- `Missing ticket open`: run a negative open against the API WS URL without a usable ticket
- `Copy diagnostics`: copy redacted WS status and recent event evidence
- `Copy WS recipe`: copy a repeatable configure/open/send/close recipe
- `Copy WS/RTC recipe`: copy a parity recipe that sends the same payload over WS and RTC

The tab shows provider mode, raw WS state, Rallar signaling WS state, group, selector, subscription, inbound/outbound/
error counts, wait state, ticket presence and expiry, last open/close timestamps, close code, close reason, and recent
WS events. Payloads and ticket-shaped values are redacted before display or copy.

## RTC/Realtimes

The `RTC/Realtimes` tab is for direct browser Rallar RTC work. It can subscribe to realtime JSON lanes, subscribe to
typed `messages.rtc` messages, send realtime JSON, send `messages.rtc` payloads with reliability/ack/ownership and
min-snapshot controls, wait for a room lane, refresh lane health, and copy an RTC runner recipe.

For interactive testing, `messages.rtc` defaults to `best-effort` so an open data channel sends immediately. Choose
`at-least-once` when the test specifically needs durable local-outbox behavior. The tab records
`rallar.direct.rtc_realtime.phase` timing events for facade load, configure, start, join, and send/subscribe actions.
After the browser session is already active in the selected group, later sends skip the repeated join call.

The latest-operation status strip shows target, status, duration, and failure text for subscribe/send/wait/health
actions. The live subscription row shows whether realtime lane and `messages.rtc` listeners are active, which group/lane
or selector they use, and when the newest subscription was installed. Received RTC/Realtimes payloads stay visible in
the tab until cleared by page reload or navigation cleanup.

## Rallar Data

The `Rallar Data` tab exposes scoped browser stores. Select app, principal, session, or custom scope; choose durability
and hydration; then run store lifecycle, read/write/update, compare-and-set, delete, export, usage estimate, and scope
cleanup operations. Results and change events are rendered with the normal UI redaction.

## Media

The optional `Media` tab exposes local stream attach, audio/video toggles, stop controls, media policy JSON, remote
stream subscription, and diagnostics. It is separate from Quick Test so media permissions and device errors do not
clutter message/data testing.

## Local Recipe Workbench

The preserved `Local Workbench` tab is for quick recipe testing without a server. Open it from Recipe Console
`Advanced` or directly with
`/?experience=legacy&workspace=black-box-runner&tab=local-workbench`.

Use it to:

- select a built-in fixture
- edit recipe JSON
- load a recipe
- run the loaded recipe
- cancel a running recipe
- reset the workbench
- execute one raw command JSON payload

Recipe JSON and command JSON are validated with the shared `rallar-bb-test` schemas next to the editors. Invalid JSON
or schema-invalid content blocks load/execute actions. The command editor also has generated snippets for every command
kind with provider modes, runtime surfaces, live-service requirements, expected artifacts, and distributed compatibility.

The built-in fixtures cover RTC smoke, WebSocket plus HTTP smoke, provider parity, RTC realtime position traffic,
expected failure, and a cancellable long-running recipe. These fixtures use the current SPA executor, so they validate
the command and UI path rather than live Rallar network traffic.

The shared-test runner has a larger recipe catalog for HTTP, WS, RTC, soak, seeded traffic, bounded parallel groups,
and artifact generation. Use the `Shared Test` tab to browse selected shared-test entries, copy runner commands, and
import runner artifact bundles.

## Manual Rallar Workbench

The `Manual Rallar` tab lives in `Rallar black-box-runner` mode because it is a command/recipe scratchpad. It remains
useful for older black-box-runner flows and repeatable command generation, but direct live Rallar work should use
`Quick Test`, `WebSocket`, `RTC/Realtimes`, `Rallar Data`, and `Media`. It contains the manual controls, received data
inbox, and completed-command history.

Controls include:

- environment
- API base URL
- application ID
- workspace ID
- actor
- session/client ID
- group/room ID
- scope JSON
- room ref JSON
- minimum snapshot version
- connection name
- target client
- multicast client list
- transport
- delivery mode
- timeout
- WebSocket URL
- topic, type ID, and topic ID
- JSON payload

Actions:

- `Configure`: set the runtime config for the current manual test
- `Create and join group`: configure and connect in one operation; for real RTC with `browser-rallar`, this first
  creates the group through the authenticated Rallar Server API
- `Connect`: open the selected RTC or WebSocket connection
- `Send`: send the JSON payload using direct, multicast, or broadcast metadata
- `Health`: collect current health
- `Close`: close active runtime connections
- `Reset`: clear runtime state for the next test
- `Run Realtime Matrix`: configure, connect, then direct, multicast, and broadcast over `realtime`
- `Run Messages Matrix`: configure, connect, then direct, multicast, and broadcast over `messages.rtc`
- `NACK Probe`: send a not-yet-in-sync probe with a high minimum snapshot version
- `Copy Matrix Recipe`: copy a realtime plus `messages.rtc` delivery matrix recipe
- `Copy Negative Recipe`: copy missing-peer, stale-agent, duplicate-session, permission-denied, closed-transport, and
  not-yet-in-sync/NACK probes

For real RTC sends, `Send` is expected to fail when the browser has no routable RTC peers. A one-browser test can
create and join a group successfully, but direct, multicast, and broadcast RTC delivery still need another browser
session in the group with an open route. The UI reports those cases as no-peer or no-route send failures.

The command preview shows the redacted `rallar-bb-test` command or command list that will be executed. The manual action
history links back to command results, and the recipe output can turn the manual session into a repeatable redacted
recipe. Scoped RTC fields are passed through to `rtc.connect` and `rtc.send` so real-provider tests can exercise the
same application, workspace, scope, room reference, and snapshot-version constraints that Rallar Server uses.
Generated preview, matrix, negative, and history recipes are schema-validated in the tab so export mistakes are visible
before the copied recipe is reused by an agent or runner.

## Received Data Inbox

The received-data inbox is in the `Manual Rallar` tab and is derived from runtime `message` events.

Use it to answer:

- what payload arrived?
- which connection received it?
- which transport carried it?
- who was the sender?
- which topic was observed?
- which command produced the message event?

This panel is useful when comparing RTC and WebSocket behavior for the same JSON payload.

## RTC Diagnostics

The `RTC Diagnostics` tab focuses on the sensitive connect path.

It derives:

- auth phase
- runtime bootstrap phase
- group join phase
- signaling phase
- peer discovery phase
- data-channel readiness phase
- first-payload phase
- expected versus observed clients
- ready peer IDs
- active peer IDs
- missing, extra, and stale clients
- lane health
- NACK codes
- command and connect latency
- RTC event/message/failure/phase-duration time-series graphs
- focused failure details
- copyable diagnostic bundle

Actions in this panel execute normal runtime commands:

- reconnect
- rejoin
- health
- close
- cleanup
- show bundle
- copy bundle

Use this panel before reading low-level events. It provides a compact view of whether connect reached the expected
stages and where it failed.

## Topology

The `Topology` tab derives a graphology graph from runtime events and renders it with Sigma.js.

It shows:

- run, agent, actor, connection, room, session, and message/diagnostic nodes
- control, identity, connection, membership, route, and diagnostic edges
- active, degraded, and failed status
- filters for all, active, degraded, and failed graph elements
- search across node id, label, kind, and status
- node limit controls for 18, 50, 100, or 200 visible node rows
- summary counts for edges, rooms, sessions, routes, degraded elements, failed elements, route commands, RTC routes, WS
  routes, and route failures
- a visible node list that reports how many matching nodes are currently shown
- recent RTC and WebSocket route command links

Use this view when a failure involves group membership, session identity, route behavior, or degraded links.

## Control Client

The control panel lives in the `Local Workbench` tab and connects the browser to a control server.

Fields:

- WebSocket URL
- run ID
- agent ID

Actions:

- connect
- disconnect

Stats:

- sent envelope count
- received envelope count
- reconnect attempt count
- last heartbeat time
- last socket or protocol error

After registration, commands can be posted to the control server and dispatched over the open WebSocket. Results and
events stream back to the server automatically.

## Run Manager

The `Run Manager` tab is the visible control-server orchestrator for multi-agent runs.

Fields:

- Control HTTP base URL
- optional admin/run token
- selected run
- command JSON

Actions:

- refresh bounded run snapshots
- select a run
- select one or more agents as an ad hoc group
- apply Health, Stats, or Browser Reset command presets
- enqueue the command to all selected agents
- reset the selected run snapshot
- delete the selected run
- load and validate a redacted run artifact bundle
- copy artifact bundle files, events JSONL, results JSONL, and failure bundle JSON

Command JSON is validated with the shared command schema before enqueue. The editor shows schema errors inline and has
generated snippets for every command kind. Snippets can be inserted or copied, and each snippet shows provider modes,
runtime surfaces, live-service requirements, expected artifacts, and whether it is suitable for distributed control-agent
execution.

It shows:

- run, agent, connected, queued, completed, result, event, and report counts
- known runs sorted by update time
- connected/offline agent state, heartbeat time, queue count, and completed count
- recent queued/dispatched/completed commands
- recent results and events
- artifact summary and imported failure/result preview

`Reset Run` clears the control-server in-memory snapshot for that run while keeping known agents and tokens. `Delete Run`
removes the in-memory run and closes connected control sockets for that run. Browser-side cleanup still requires
enqueueing a `reset` command to the selected agents.

The control server can export a shared-test-compatible artifact bundle from a run. The Run Manager validates that bundle
with the same parser used by the `Shared Test` artifact import panel, so the copied files can be attached to issues or
loaded back into the SPA.

## Fleet

The `Fleet` tab is the cross-run operator view for distributed browser agents.

Use it after the control server has terminal distributed-run reports, or while live control agents are connected. The
tab reads Fleet reports from the control server and refreshes the live run snapshot for the selected control run.

It shows:

- live control-agent targetability and heartbeat status
- a Fleet World Map with layer toggles for live agents, historical regions, failures, and observed routes
- an agent x run heatmap
- region summaries, repeated failure signatures, and timing distributions
- selected failure and selected agent drilldowns
- shareable report export files

The map uses explicit agent coordinates when agents provide `fleetLatitude` and `fleetLongitude`. If those are absent,
it falls back to known datacenter or broad region centers and counts agents with unresolved locations. Observed routes
are drawn only when control events explicitly name source and target agents that both have map locations.

Layer state is stored in the `fleetMapLayers` query parameter, and `Copy share link` preserves both Fleet filters and
map layer state.

## Distributed Recipes

The `Distributed Recipes` tab is the group-aware front end for distributed browser-agent tests.

Use it after at least one browser is connected to the control server as an agent. The tab uses Global Context for
application, workspace, and group. `Resolve targets` compares those values with each agent's reported Rallar identity
and marks agents as matched, stale, offline, different group, or missing identity.

Main workflow:

- choose one or more app-local recipes from the catalog
- select the control run and resolve target agents
- choose target policy, ACK timeout, optional barrier synchronization, start
  mode, and optional role pattern
- configure recipe-specific options when shown, such as the `RTC Realtime` length in seconds
- review the generated distributed-run manifest
- create or stage the run
- start or cancel it
- export the distributed-run artifact bundle

For already-running worldwide agents, choose `All online group members`, set
`Expected Participants` to the fleet size, and click `Resolve targets`. The SPA
calls the control server's `POST /distributed-runs/resolve-targets` endpoint and
shows the server-selected count, derived roles, blocker count, and
region/provider distribution. Stage and Start stay disabled for world-fleet
runs until the server preview or created run resolves exactly the expected
participant count.

World-fleet manifests live under `apps/rallar-black-box/manifests/world-fleet`.
They are no-spawn manifests: they assume agents are already connected to the
same control server and `controlRunId`. Run them from a terminal with:

```sh
npx tsx apps/rallar-black-box/scripts/run-world-fleet-distributed-recipe.ts \
  --control http://127.0.0.1:5180 \
  --manifest apps/rallar-black-box/manifests/world-fleet/01-rtc-messages-principal-50-agent-30s-20hz-tree.json \
  --control-run-id live-world-fleet-control-run \
  --token "$RALLAR_CONTROL_ADMIN_TOKEN" \
  --timeout-ms 3900000
```

That runner never starts, stops, installs, or restarts headless agents. It only
preflights targets, creates the distributed run, stages, starts, polls terminal
state, and exports artifacts. Pass `--control-run-id` or set
`RALLAR_CONTROL_RUN_ID` when the live agents use a run ID different from the
checked-in template manifest.

`Generate With AI` is the schema-aware authoring surface for assisted recipe writing. Choose a prompt template for live
group ACK, WS send/receive, RTC position streaming, looped RTC load, parallel WS/RTC smoke, or wait/assert evidence.
Copy the prompt or schema context into any AI assistant, then paste the generated JSON back into the panel. The SPA
validates it as either a distributed manifest or browser-agent recipe, redacts secret-like Global Context values in the
prompt variables, shows schema errors and distributed preflight warnings/errors, and provides copyable feedback for the
next prompt iteration.

Role patterns support all agents running the same recipes, sender/receiver pairs, one sender with many receivers, and a
three-browser matrix. Live recipes are marked because they can send real HTTP, WebSocket, or RTC traffic through
connected browsers.
`RTC Realtime` builds one browser-agent recipe named `rtc-realtime`: it connects to the current Global Context group,
then runs one `loop` command that sends game-style position payloads over `realtime` at a target 20 Hz cadence for the
configured duration. The manifest stays compact, while the catalog row shows both manifest commands and the effective
frame count before the run is created.
Catalog entries expose command capability help, including provider modes, runtime surfaces, live-service requirements,
artifact expectations, and whether the commands can run through distributed control agents. Each entry also has a
preflight panel. Select a recipe to see top-level command count, effective operations, frame estimates, loop cadence,
parallel group/concurrency details, wait/assert predicates, live-service badges, compatibility warnings, and a compact
execution tree. The manifest preview repeats the selected-recipe preflight totals next to the raw JSON so the scheduled
work is understandable before staging.
The generated manifest is validated with the same shared schema and distributed-run contract used by the control server.

The optional barrier inserts a server-mediated synchronization point after
stage ACKs and before recipe start. Each selected browser must report
`barrier.ready` through a linked control command before `auto-after-ready` or
eligible `scheduled` starts run. Use it for live RTC tests where static start
delays are too coarse.

The monitor section appears after a distributed run is selected. It shows:

- command/result counts and latency summaries
- failures first
- per-agent progress, ACK readiness, and barrier readiness when enabled
- per-recipe progress
- composite drilldowns for distributed recipe runs that contain `loop`, `parallel`, `wait`, or `assert` results
- structured runtime diagnostics for WS and RTC warnings, with filters for transport, severity, agent, group, and search
- failure correlation when a diagnostic matches a failed command or same-agent near-time failure
- linked control-run events for the distributed run, including compact payload summaries for received-message evidence
- lifecycle timeline
- artifact validation status after `Export artifact`

Distributed artifact bundles include `target-resolution.json` after preview or
stage. Artifact analysis summarizes selected/expected target counts, blockers,
role counts, and region/provider breakdown.

Use `Composite Drilldowns` when a recipe-run parent failed but the interesting evidence is nested inside a loop,
parallel group, wait, or assert child result. The drilldown opens failed composites by default, shows the first failed
child command, summarizes loop iterations and cadence, shows parallel group pass/fail state, displays wait match
selectors, and surfaces failed assert expected/actual details while retaining the parent command, agent, recipe, and
artifact reference.

Use `Runtime Diagnostics` when a live distributed test looks successful at the command level but browser-agent transport
warnings explain missing or ignored traffic. WS diagnostics show selector IDs such as type/topic/context/resource and
sender metadata. RTC diagnostics show peer and lane metadata, including expected versus observed data-channel labels
when the runtime reports a lane mismatch.
Live warning-regression coverage keeps known harmless WS/RTC browser warnings visible in the monitor and Playwright
artifacts, while high-severity runtime diagnostics remain fail-fast evidence.

Use `Historical Runs` to filter previous distributed runs by group, recipe, profile, user, status, date, failure type, or
free-text query. Use `Compare Runs` to inspect recipe/profile changes, participant changes, failure deltas, timing
deltas, and received-message deltas for two runs.

## Bootstrap

The bootstrap panel lives in the `Local Workbench` tab and shows how the app started:

- local workbench or control-agent mode
- config source
- auto-connect setting
- control URL
- run ID and agent ID

Use this when a headless browser starts with unexpected identity or control settings.

## Configuration

The configuration panel lives in the `Local Workbench` tab and shows the effective runtime config:

- run ID
- agent ID
- environment
- API base URL
- actor
- session ID
- room ID
- transport
- control mode

Sensitive values should be redacted by the shared runtime redaction rules.

## Command Queue

The command queue lives in the `Local Workbench` tab and shows loaded recipe commands and their current status:

- pending
- running
- completed
- failed
- cancelled

Click a command to inspect its details in the active command and history panels.

## Current Focus

The current focus panel lives in the `Event Stream` tab and shows the active command or selected completed result.

It includes:

- command ID
- command kind
- status
- elapsed time
- deadline and remaining time when available
- retry metadata
- raw command or result JSON

Use this panel when a command is stuck, slow, failed, or unexpectedly replayed.

## Completed Commands

The completed commands panel lists historical command results with status and duration. It appears in the `Manual
Rallar` and `Event Stream` tabs.

Click a row to inspect the selected result in the current focus panel. Manual action history and topology route rows also
link to these command IDs.

## Event Stream

The `Event Stream` tab shows runtime events with filters for:

- event kind
- command ID
- connection
- actor
- transport
- topic text
- severity
- visible event window size

Use the `Window` control to keep the newest 40, 100, 250, or 500 matching events visible. When older matching events
are hidden, the tab shows a status line with the hidden count. Use event filtering when you need the lower-level
evidence behind a diagnostic, message, stat, or result. Event filters survive reloads, which makes it easier to keep a
narrowed failure view while iterating on a reproduction.

Real-provider browser events from Rallar use `rallar.browser.*` topics. For RTC connect investigations, filter the topic
to `rallar.browser` and compare it with the summarized stages in `RTC Diagnostics`.

## Rallar Server

The `Rallar Server` tab shows the current server-facing context and a REST request workbench.

- API base URL
- provider mode
- authenticated user and client ID
- session ID
- access-token presence with the token value redacted
- control connection state
- local or server-refreshed OpenAPI endpoint source

Request controls:

- endpoint preset
- API base URL
- method
- path
- timeout
- response body mode
- auth attachment
- query JSON
- headers JSON
- body JSON

Actions:

- `Send`: execute the request from the browser
- `Reset Preset`: restore the selected preset defaults
- `Refresh OpenAPI`: load endpoint rows from `/api/openapi.json`
- `Copy cURL`: copy a redacted cURL reproduction
- `Copy Command`: copy a redacted black-box `http.request` command

The REST Collection area turns repeated REST checks into a small runnable flow.

Collection controls:

- `Collection Template`: start from group membership, client presence, or negative auth/state templates
- `Variables JSON`: named values used by placeholders such as `{{groupId}}` or `${principalId}`
- `Collection JSON`: editable steps with request, expected status/body/header assertions, and extraction rules
- `Add Current Request`: append the current single-request workbench request as a collection step
- `Run Collection`: execute steps in order, stopping at the first failed assertion
- `Copy Collection`: copy the redacted collection plus current variables
- `Copy Collection Recipe`: copy a black-box `http.request` recipe with assertion/extraction metadata

For self-service group membership calls, the `principalId` path segment must be the authenticated client ID shown in the
Rallar Server context. A logged-in Alice session can join
`/groups/<groupId>/members/<alice-client-id>` with body `{"status":"active"}`. Using another principal ID is rejected,
and sending the join request without the body produces a server `400 Bad Request`.

After `Send`, the request feedback strip shows `sending`, `success`, or `failed`, plus endpoint, HTTP status, duration,
and the most useful error message. The response area shows status, duration, body kind, classified error, parsed JSON or
raw text, response headers, and the generated command. Single REST requests also emit `rallar.server.rest.request.*`
events that are visible in `Rallar Trace` with full redacted payloads and response bodies. Response text, response URLs,
command previews, copied output, and trace payloads are redacted for sensitive keys, access tokens, bearer values,
tickets, cookies, and known secret values from the active session. In `browser-rallar` mode the tab refuses to send
real-provider requests to the placeholder `https://api.example.invalid` API base URL.

## Flow Builder

The `Flow Builder` tab composes command-center flows without starting from an empty recipe file.

Controls:

- template selector
- variables JSON
- flow JSON
- add-step buttons for auth login, REST request, WS open/send, RTC connect/send, wait, and cleanup

Actions:

- `Normalize JSON`: reformat the editable flow JSON
- `Run Flow`: execute the generated SPA recipe through `recipe.run`
- `Copy SPA Recipe`: copy the generated `rallar-bb-test` recipe
- `Copy Runner Scenario`: copy a black-box-runner-style scenario

The tab shows step status, command links, expected result metadata, extraction metadata, a SPA recipe preview, and a
runner scenario preview. Variables can use `{{name}}`, `${name}`, or `{name}` placeholders. Exact placeholders preserve
structured values, so a payload variable can become a JSON object instead of a string.
Both generated previews are schema-validated: the SPA recipe uses the browser-agent recipe schema, and the runner
scenario uses the provider-neutral black-box-runner scenario schema.

## Shared Test

The preserved `Shared Test` tab bridges the SPA to `packages/shared-test/black-box-runner`. Open it from Recipe Console
`Advanced` or directly with `/?experience=legacy&workspace=black-box-runner&tab=shared-test`.

The recipe catalog shows:

- app-local example recipes
- selected shared-test fixture catalog entries
- provider mode
- live/dry-run support
- profiles and badges
- required env vars, HTTP services, and Playwright gates
- copyable root matrix and direct scenario commands

The browser does not execute shell commands. Commands are copied for explicit local use or later control-server
orchestration.

The artifact import panel accepts runner artifact bundle files:

- `report.json`
- `events.jsonl`
- `failures.json`
- `metadata.json`
- optional `artifact-index.json`
- optional `expanded-recipe.json`
- optional `expanded-plan.json`
- optional `reduced-plan.json`
- optional `matrix-summary.json`

Imported bundles are validated before display. Valid artifacts are projected into imported summary, event stream, RTC
diagnostics, failure-focus, expanded-recipe data, reduced-plan data, and replay-recipe views.

## Stats

The stats panel displays the latest runtime counters and Rallar health summary. It appears in the `RTC Diagnostics` and
`Event Stream` tabs.

- command count
- event count
- failure count
- message count
- diagnostic count
- reconnect count
- peer count
- RTC lane health
- command latency summary
- last command
- last event time

## Failure Focus

The failure panel highlights the first recorded failure and shows the redacted error details. It appears in the `RTC
Diagnostics` and `Event Stream` tabs.

## Report

The report panel lives in the `Local Workbench` tab and shows a redacted report snapshot built from runtime state:

- run/config summary
- latest stats
- command results
- events
- first failure

This is the payload shape intended for later durable ingestion and monitor-server analysis.
