# Mixed RTC pilot

Run from the repository root after npm ci. Choose a globally fresh run ID of up to 64 lowercase letters, digits or hyphens, starting with a letter or digit.

```sh
node --import tsx scripts/hosted-rallar/mixed-rtc/prepare.ts mixed-20261212-01 /tmp
```

Use the new directory's manifest.json with the external distributed controller and roster.json for launch. Start only github-01 on GitHub and cloudflare-02 on Browser Run. The controller expects both. Provisioning and teardown are still manual. The command refuses to overwrite a directory. Discard incomplete output after an error.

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
