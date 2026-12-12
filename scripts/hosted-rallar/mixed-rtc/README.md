# Mixed RTC pilot

## One dispatch from a signed-in workstation

Use Node 26, npm ci, authenticated gh and cf CLIs, and set CLOUDFLARE_ACCOUNT_ID for the pilot account. From the repository root run

```sh
node scripts/hosted-rallar/mixed-rtc/dispatch.ts codex/mixed-provider-rtc
```

Use main after merge. This starts the mixed-rtc-cli workflow mode and waits up to five minutes for the runner. Keep the terminal open. The CLI acquires one Browser Run session, joins the workflow room, monitors the result and deletes the owned session. The workflow observes ICE from GitHub and reports runner cleanup. The terminal reports Cloudflare deletion separately. A hard interruption leaves the session subject to its nine-minute inactivity timeout. Start a fresh dispatch for retries. Selecting this mode in the Actions UI alone will leave the runner waiting for its peer.

## Unattended GitHub dispatch

Select **mixed-rtc** in **Run GitHub Free Distributed Recipe**. Choose a trusted ref containing this mode. For example, run the following from the PR checkout.

```sh
gh workflow run github-free-distributed-recipe.yml --ref codex/mixed-provider-rtc -f execution_mode=mixed-rtc -f rollout_control_plane=false -f target_agent_count=2
```

After merge, use main. Mixed mode ignores all other workflow inputs. It launches one GitHub Chromium and one fresh Browser Run session against the deployed Rallar services, using the existing TURN policy. It shares the production recipe queue. No rollout, VM changes or scheduling occur.

Both modes use the production environment's pinned Hetzner SSH settings and control read access. Unattended mode additionally needs CLOUDFLARE_ACCOUNT_ID and a dedicated RALLAR_BROWSER_RUN_TOKEN secret with [Browser Rendering Edit](https://developers.cloudflare.com/browser-run/cdp/playwright/). Keep the deployment token separate. The controller must have its deployed recipe script and admin configuration. Both browsers need ticket login and registration on a new control run without separate agent control tokens.

Each attempt gets a fresh room and two disposable accounts. Only agent session tickets go in launch fragments. Browser Run acquisition is attempted once. Cancellation triggers cleanup, with a 60-second provider inactivity timeout as backup. The eight-minute pilot deadline excludes runner setup. The hosted controller keeps private artifacts in its temporary directory under normal host retention.

Inspect the job summary and the seven-day artifact named for the run. The outcome records the last stage and cleanup result. HTTP 429 at acquisition indicates throttling. Check account permissions for 401 or 403. A readiness failure means the exact pair could not be confirmed. A controller failure can still have partial receipts. Delivery requires two matching positive controls. The ICE check requires a known route and measured RTT from at least one endpoint. The workflow publishes sanitized observations and excludes credentials and raw control snapshots.

## Offline preparation and replay

Run from the repository root after npm ci. Choose a globally fresh run ID of up to 64 lowercase letters, digits or hyphens, starting with a letter or digit.

```sh
node --import tsx scripts/hosted-rallar/mixed-rtc/prepare.ts mixed-20261212-01 /tmp
```

Use the new directory's manifest.json with the external distributed controller and roster.json for launch. Start only github-01 on GitHub and cloudflare-02 on Browser Run. The controller expects both. The offline command leaves provisioning and teardown to the caller and refuses to overwrite a directory. Discard incomplete output after an error.

After collecting results.jsonl, run the verifier with the same ID. Omit the last argument if no ICE observations were captured.

```sh
node --import tsx scripts/hosted-rallar/mixed-rtc/verify.ts mixed-20261212-01 results.jsonl selected-pairs.jsonl
```

Each optional JSON line describes a selected ICE pair. Example input follows.

```json
{"runId":"mixed-20261212-01","agentId":"cloudflare-02","selected":true,"local":"prflx","remote":"relay","currentRoundTripTime":0.171}
```

Use candidate types from the active transport's selected pair. The RTT input is in seconds. Output is in milliseconds. A missing RTT is omitted. An empty observations array means the route is unknown. Samples retain input order. A relay on either end indicates TURN.

Exit 0 means both deliveries are proven and both recipe starts succeeded. Exit 1 means proof is incomplete or a recipe failed. A false direction means unverified delivery. Exit 2 means invalid invocation or unreadable JSON lines. Route evidence is independent of delivery. Keep raw artifacts private.
