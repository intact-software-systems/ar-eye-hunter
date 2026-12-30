# My First Friend

A private, single-player island experiment on its own origin. It reuses the Creature Studio drawing and volume code without changing either the reference prototype or Fjordfall production. The island has a separate local save and no multiplayer or model service.

From the repository root, use the Node version in .nvmrc or later.

```sh
node_modules/.bin/vite build --config apps/fjordfall/friend/vite.config.ts
node_modules/.bin/vite preview --config apps/fjordfall/friend/vite.config.ts --port 4795 --strictPort
```

Serve the entire contents of `tmp/friend-build` at the root of a dedicated HTTPS origin. On first visit wait for **Ready offline** before disconnecting. Keep one editing tab open. Clearing this site's data removes its saved drawing and offline copy.
