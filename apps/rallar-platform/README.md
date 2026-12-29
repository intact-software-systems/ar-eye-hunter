# Rallar Platform

The default build publishes static lessons and the agent index. The controller pilot runs only at
`http://127.0.0.1:5385` with a dedicated in-memory API. No production demo is configured.

Run `PLATFORM_DEMO=local npm run test:browser -w rallar-platform` for the local exercise.
For manual testing, start these commands from this directory in separate terminals.

```sh
PLATFORM_DEMO=local bun run --no-env-file --preload ./local-api.ts ../api-v1/src/main.ts
PLATFORM_DEMO=local npm run dev -- --host 127.0.0.1
```

Open **Try it** on the display and start a room. Open the private link in a separate browser
profile or on a phone with loopback port 5385 forwarded to the display computer. A phone on
ordinary Wi-Fi cannot reach the computer through its own loopback address. Accept the preview
on the controller and move the marker by touch or arrow keys. Close the room on the display
to rotate the invitation, remove the controller and disconnect. Rallar expires the temporary
room after five minutes. Stop both processes and omit the flag to disable the pilot.

Keep the public build disabled until a dedicated origin and workspace, guest admission limits,
traffic limits, expiry and a physical device run have been verified together.

For the shared deadline exercise, only the local Vite command is needed. Open **Shared
deadline poll** and **Try a delayed ballot**. Hold Yes and deliver at the cutoff. Start
over and deliver immediately to compare the receipts. The example runs in one tab with
synthetic times. The default build omits the exercise. A change to the reviewed recipe
excerpts withdraws this lesson until review.
