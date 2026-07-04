# Architecture breakdown

Read this whenever you need to re-orient yourself in the project. It
explains the request flow end-to-end and, for every moving part, which
file/tool is responsible for it.

## 1. The one-sentence version

A visitor loads a normal Next.js landing page; a small terminal card on
that page opens a WebSocket back to the same server; that server exec's a
real Bash shell inside an already-running Ubuntu container and pipes
bytes in both directions — the browser never talks to Docker, only to the
website.

## 2. Full request flow (diagram)

```
┌─────────────────────────────────────────────────────────────────────┐
│ Browser                                                              │
│  - loads https://your-domain/  (or http://localhost:3000 in dev)    │
│  - renders TerminalWidget.tsx (xterm.js terminal UI)                 │
│  - opens WebSocket to  {ws|wss}://<same host>/api/terminal           │
└───────────────────────────────┬───────────────────────────────────────┘
                                 │  HTTP(S) + WebSocket, one origin
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ nginx (nginx/nginx.conf)                                             │
│  - listens on :80 (or :443)                                          │
│  - proxies "/"            -> web:3000   (normal HTTP)                │
│  - proxies "/api/terminal" -> web:3000  (WebSocket upgrade headers)  │
└───────────────────────────────┬───────────────────────────────────────┘
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ web (server.js, Node.js, one process)                                 │
│                                                                       │
│  Next.js app (src/app/**)                                            │
│   - GET /            -> page.tsx (landing page + <TerminalWidget/>)  │
│   - POST /api/auth/login   -> checks TERMINAL_PASSWORD, sets cookie  │
│   - POST /api/auth/logout  -> clears cookie                          │
│   - GET  /api/auth/session -> { authenticated: boolean }             │
│                                                                       │
│  WebSocket gateway (server/terminalGateway.js)                       │
│   - intercepts the "upgrade" event for path /api/terminal            │
│   - rejects with HTTP 401 if the session cookie is missing/invalid   │
│   - otherwise: docker.getContainer("ubuntu-terminal").exec(...)      │
│     - Cmd: ["/bin/bash", "-l"], User: "workspace", Tty: true         │
│   - pipes exec stdout/stderr -> ws.send(...)                         │
│   - pipes ws "input"/"resize" messages -> exec stdin / exec.resize() │
└───────────────────────────────┬───────────────────────────────────────┘
                                 │  Docker Engine API (HTTP over TCP)
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ docker-proxy (tecnativa/docker-socket-proxy)                         │
│  - the ONLY thing that touches /var/run/docker.sock directly         │
│  - allow-lists just CONTAINERS (inspect) + EXEC (create/start/resize)│
│  - refuses everything else (images, volumes, networks, build, ...)   │
└───────────────────────────────┬───────────────────────────────────────┘
                                 │  docker.sock (root-equivalent, guarded)
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ Docker Engine (on the host)                                          │
│  - executes `docker exec -u workspace -it ubuntu-terminal bash -l`   │
│    equivalent on the already-running "ubuntu-terminal" container     │
└───────────────────────────────┬───────────────────────────────────────┘
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ubuntu-terminal container (docker/ubuntu-terminal/Dockerfile)        │
│  - Ubuntu 22.04 LTS, main process: `sleep infinity` (stays alive)    │
│  - non-root "workspace" user (uid 1000), home dir on a named volume  │
│  - packages: bash curl git nano vim python3 pip nodejs npm ping dig  │
│  - no published ports, no privileged mode, no host mounts,           │
│    cap_drop: ALL, no-new-privileges, cpu/mem/pids limits              │
└─────────────────────────────────────────────────────────────────────┘
```

## 3. Who does what (file-by-file)

| Concern | File | Responsibility |
|---|---|---|
| Landing page content | [src/app/page.tsx](./src/app/page.tsx) | Hero, CTA, about/contact sections, mounts `<TerminalWidget />` |
| Page shell / global CSS | [src/app/layout.tsx](./src/app/layout.tsx), [src/app/globals.css](./src/app/globals.css) | Dark theme background, font, Tailwind entrypoints |
| Nav bar | [src/components/Navbar.tsx](./src/components/Navbar.tsx) | Logo + About/Contact links from the example layout |
| Terminal UI | [src/components/TerminalWidget.tsx](./src/components/TerminalWidget.tsx) | Renders xterm.js, tracks connection status, builds the `ws(s)://<host>/api/terminal` URL from `window.location`, handles resize via `xterm-addon-fit` + `ResizeObserver`, login form when locked, Reconnect/Clear buttons |
| Login/session API | [src/app/api/auth/login/route.ts](./src/app/api/auth/login/route.ts), [.../logout/route.ts](./src/app/api/auth/logout/route.ts), [.../session/route.ts](./src/app/api/auth/session/route.ts) | Password check, signed cookie issue/clear/verify — this is the "authentication guard" gating terminal access |
| Shared auth logic | [lib/session.js](./lib/session.js) | HMAC-signed cookie create/verify, used by *both* the Next.js API routes and the raw WebSocket upgrade handler, so there's exactly one definition of "is this request authenticated" |
| Custom HTTP + WS server | [server.js](./server.js) | Boots Next.js programmatically so a plain `http.Server` exists to attach the `ws` server to — this is what makes the terminal WebSocket same-origin with the website (no separate port) |
| WebSocket <-> Docker bridge | [server/terminalGateway.js](./server/terminalGateway.js) | The actual gateway: verifies the cookie on upgrade, opens a Docker exec session via `dockerode`, streams bytes both directions, forwards resize events, cleans up on disconnect |
| Ubuntu image | [docker/ubuntu-terminal/Dockerfile](./docker/ubuntu-terminal/Dockerfile) | Defines the `ubuntu-terminal` container: base OS, `workspace` user, installed packages, persisted home volume |
| Container orchestration | [docker-compose.yml](./docker-compose.yml) | Wires up `nginx`, `web`, `docker-proxy`, `ubuntu-terminal`; sets resource limits, capability drops, and network segmentation |
| Reverse proxy | [nginx/nginx.conf](./nginx/nginx.conf) | Single public entrypoint; routes `/` and `/api/terminal` to `web`, with the `Upgrade`/`Connection` headers WebSockets need |
| Web app image | [Dockerfile](./Dockerfile) | Multi-stage build of the Next.js app + gateway into a slim runtime image |
| Config | [.env.example](./.env.example) | `TERMINAL_PASSWORD`, `SESSION_SECRET`, `DOCKER_HOST`, `TERMINAL_CONTAINER_NAME` |

## 4. Tool responsibilities (the "which tool is doing what" summary)

- **Next.js (App Router)** — serves the landing page and the three small
  JSON auth endpoints. It does *not* run the terminal; it only renders
  the widget and issues/checks the session cookie.
- **React + Tailwind CSS** — the landing page's visual layer (hero,
  navbar, terminal card chrome: traffic-light dots, status pill, buttons).
- **xterm.js** — renders the terminal grid in the browser (parses ANSI
  escape codes, handles the blinking cursor, scrollback, selection).
  `xterm-addon-fit` recalculates rows/cols to match the card's pixel size
  whenever the window or container resizes.
- **Browser `WebSocket` API** — the only channel between the browser and
  the server. Carries two kinds of client→server JSON messages
  (`{type:"input", data}`, `{type:"resize", cols, rows}`) and raw text
  frames server→client (decoded shell output).
- **Node.js `http` module** — the actual TCP/HTTP server process
  (`server.js`); both Next.js's request handler and the `ws` server
  attach to this one server/port.
- **`ws` (npm package)** — implements the WebSocket protocol on the
  server side; `server/terminalGateway.js` uses it to accept upgrades and
  send/receive frames.
- **`dockerode` (npm package)** — a Docker Engine API client for Node.
  Used only to call `container.inspect()` and `container.exec()` against
  one hardcoded container name; never used to create/remove containers,
  pull images, or touch anything else.
- **`docker-socket-proxy` (tecnativa image)** — sits between `web` and
  the real `/var/run/docker.sock`, allow-listing only the container
  inspect/exec endpoints `dockerode` needs. This is what keeps the "never
  give the browser (or even the web container) raw Docker socket access"
  requirement true in depth, not just in principle.
- **Docker Engine (dockerd)** — actually creates the exec process inside
  the target container and streams its stdio back over the API.
- **`ubuntu-terminal` container** — the real Ubuntu 22.04 environment the
  commands run in; the `workspace` user's home directory persists in the
  named volume `workspace_home` across restarts/rebuilds.
- **nginx** — terminates the public connection, is the one place that
  knows about ports 80/443, and is what makes `/` and `/api/terminal`
  reachable on the exact same domain with no frontend awareness of the
  backend topology.
- **Cloudflare Tunnel (optional, deployment-time only)** — if used, sits
  in front of nginx so no port ever needs to be opened on the host
  firewall; purely an operational choice, not part of the app's code path.

## 5. Why a custom `server.js` instead of `next start`?

`next start` only speaks HTTP. The architecture requires the terminal to
be reachable at `/api/terminal` on the *same* origin/port as the website
(no extra port, no subdomain — see the `.env`-free, `window.location`-derived
socket URL in `TerminalWidget.tsx`). The only way to attach a raw `ws`
WebSocket server to that same port is to own the underlying
`http.Server`, which means booting Next.js programmatically
(`next({ dev, hostname, port })` + `app.prepare()`) inside `server.js`
instead of using the `next` CLI.

## 6. Why exec into a long-lived container instead of one container per session?

The spec asks for "an interactive Bash shell inside an Ubuntu Docker
container" reached via "a backend-controlled Docker attach mechanism,"
not a fresh sandbox per visitor. `ubuntu-terminal` therefore runs once
(`CMD ["sleep", "infinity"]` keeps it alive) and every WebSocket
connection gets its own `docker exec -u workspace bash -l` session inside
it — cheap to open/close, but it does mean all sessions share one
filesystem and one resource budget. That tradeoff, and how to remove it
for multi-user use, is spelled out in the "Security limitations" section
of [README.md](./README.md).
