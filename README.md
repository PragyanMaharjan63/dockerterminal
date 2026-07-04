# Landing page with an embedded Ubuntu terminal

A Next.js landing page whose homepage (`/`) embeds a small, real Ubuntu
terminal. Keystrokes are streamed over a same-origin WebSocket
(`/api/terminal`) to a Node.js gateway, which attaches to an interactive
Bash session running as a non-root user inside a dedicated `ubuntu-terminal`
Docker container. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full
request-flow breakdown and a map of which tool does what.

## Project layout

```
src/app/                     Next.js App Router (page.tsx = homepage)
src/app/api/auth/            Login / logout / session-check routes
src/components/              TerminalWidget, Navbar
server.js                    Custom Node server (Next.js + WebSocket)
server/terminalGateway.js    WebSocket <-> Docker exec bridge
lib/session.js               Shared signed-cookie session helper
docker/ubuntu-terminal/      Dockerfile for the Ubuntu shell container
nginx/nginx.conf             Reverse proxy + WebSocket upgrade config
docker-compose.yml           nginx + web + docker-proxy + ubuntu-terminal
```

## Quick start (local, no Docker Compose)

Useful for iterating on the UI. You still need a local Ubuntu container to
exec into.

```bash
cp .env.example .env         # then edit TERMINAL_PASSWORD / SESSION_SECRET
npm install

# Build and run the terminal container once:
docker build -t ubuntu-terminal ./docker/ubuntu-terminal
docker run -d --name ubuntu-terminal \
  -v workspace_home:/home/workspace \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --pids-limit 128 --memory 512m --cpus 1.0 \
  ubuntu-terminal

# In this mode the app talks to the local Docker socket directly, so
# unset DOCKER_HOST (or leave it out of .env) and run:
npm run dev
```

Open `http://localhost:3000`.

## Running the full stack with Docker Compose

This is the architecture described in the prompt: nginx in front, the
Next.js app + gateway behind it, a `docker-socket-proxy` sidecar guarding
the Docker API, and the isolated `ubuntu-terminal` container.

```bash
cp .env.example .env         # then edit TERMINAL_PASSWORD / SESSION_SECRET

# Build and start everything
docker compose up -d --build

# Open the site
xdg-open http://localhost   # or just visit http://localhost in a browser
```

### Common operations

```bash
# Build (or rebuild after Dockerfile/deps changes)
docker compose build

# Start (detached)
docker compose up -d

# Stop (containers removed, volumes kept)
docker compose down

# Restart a single service
docker compose restart web
docker compose restart ubuntu-terminal

# Tail logs
docker compose logs -f web
docker compose logs -f ubuntu-terminal
docker compose logs -f nginx

# Inspect the running terminal container
docker inspect ubuntu-terminal
docker exec -it ubuntu-terminal bash   # debugging only, as root's exec user

# Reset the terminal container completely (drops the persisted
# /home/workspace volume — files created via the web terminal are lost)
docker compose down
docker volume rm dockerinsidedocker_workspace_home
docker compose up -d --build
```

## Deployment: Ubuntu server with Docker, Nginx, optional Cloudflare Tunnel

1. **Provision the server**
   - Ubuntu 22.04/24.04 LTS, Docker Engine + Docker Compose plugin installed
     (`curl -fsSL https://get.docker.com | sh`).
   - Open inbound port 80 (and 443 if you terminate TLS locally). No other
     ports need to be open — the terminal container publishes nothing.

2. **Copy the project to the server**
   ```bash
   git clone <your-repo-url> dockerinsidedocker
   cd dockerinsidedocker
   ```

3. **Configure secrets**
   ```bash
   cp .env.example .env
   # Set a strong TERMINAL_PASSWORD and a random SESSION_SECRET:
   openssl rand -hex 32   # paste the output as SESSION_SECRET
   ```
   Do not commit `.env`.

4. **Build and start**
   ```bash
   docker compose up -d --build
   docker compose ps        # confirm nginx, web, docker-proxy, ubuntu-terminal are all "Up"
   ```

5. **Verify**
   - Visit `http://<server-ip>/` — the landing page and terminal card
     should render. Log in with `TERMINAL_PASSWORD` and confirm `pwd`,
     `ls`, `whoami`, `python3 --version`, `git --version` work.

6. **Put it on a real domain / HTTPS (choose one)**

   **Option A — Cloudflare Tunnel (no public port needed at all):**
   ```bash
   # On the server, after installing cloudflared:
   cloudflared tunnel login
   cloudflared tunnel create terminal-site
   cloudflared tunnel route dns terminal-site your-domain.example.com
   cloudflared tunnel run --url http://localhost:80 terminal-site
   ```
   Cloudflare terminates TLS and forwards to nginx on `localhost:80`. You
   can now close port 80 to the public internet entirely and only allow
   the tunnel's outbound connection.

   **Option B — Direct TLS termination in nginx:**
   - Obtain a certificate (e.g. `certbot --nginx`) for your domain.
   - Uncomment the `443:443` port and `certs` volume in `docker-compose.yml`,
     add a `listen 443 ssl;` server block to `nginx/nginx.conf` pointing at
     your cert/key, and redirect port 80 to 443.

   Either way, **no frontend code changes are needed** — `TerminalWidget`
   derives the WebSocket URL from `window.location` at runtime, so it
   automatically becomes `wss://your-domain.example.com/api/terminal`.

7. **Day-2 operations**: use the commands in "Common operations" above
   (`docker compose logs -f`, `restart`, `down`, volume reset, etc).

## Security limitations (read before exposing this publicly)

This project is built as an **internal/private prototype**, not a
multi-tenant public product. Concretely, it currently has:

- **One shared container, one shared filesystem.** Every authenticated
  visitor execs into the *same* `ubuntu-terminal` container and the same
  `/home/workspace` volume. There is no per-user isolation — one user can
  see/modify another user's files and running processes.
- **One shared password**, not per-user accounts. `TERMINAL_PASSWORD`
  grants full shell access to whoever has it; there's no user directory,
  no MFA, and no way to revoke one user without rotating the password for
  everyone.
- **No command allow/deny list or output filtering.** Anything the
  `workspace` user is permitted to do inside the container, an
  authenticated visitor can do — including installing arbitrary packages,
  making outbound network connections, or consuming disk/CPU/PIDs up to
  the configured limits.
- **No audit logging.** Keystrokes/commands are not currently recorded
  anywhere; there's no session transcript to review after the fact.
- **`web` has Docker control-plane access** (via `docker-proxy`, scoped to
  container inspect/exec only — never the raw socket, and never
  images/volumes/networks/build). That scoping meaningfully reduces the
  blast radius versus mounting `/var/run/docker.sock` directly, but it is
  still more privilege than a pure static site needs, and a bug in the
  gateway is a more sensitive target than in a typical web backend.
- **Resource limits are per-container, not per-session.** CPU/memory/PID
  caps (`cpus`, `mem_limit`, `pids_limit` in `docker-compose.yml`) bound
  the *one* `ubuntu-terminal` container in aggregate; a single abusive
  session can still starve every other concurrent session sharing it.

**Before allowing public or multi-user access**, you would need at minimum:
- Per-user (or per-session) ephemeral containers instead of one shared
  container — spin one up on login, tear it down on logout/idle-timeout.
- Real accounts/authorization (not a single shared password), ideally
  behind your existing auth/SSO.
- A command allowlist/denylist or a restricted shell, plus network egress
  restrictions (e.g. deny outbound internet from the terminal container).
- Session transcript / audit logging shipped to a log store you control.
- Per-session resource quotas and idle/absolute session timeouts.
- Rate limiting and abuse monitoring in front of `/api/terminal` and
  `/api/auth/login`.

## Tech stack

Next.js (App Router) + TypeScript, Tailwind CSS, xterm.js +
xterm-addon-fit, a custom Node HTTP server with `ws` for the WebSocket
gateway, `dockerode` for the Docker Exec API, Docker Compose, and nginx.
