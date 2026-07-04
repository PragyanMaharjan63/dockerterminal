/**
 * WebSocket terminal gateway.
 *
 * Wires an HTTP server's `upgrade` event on the `/api/terminal` path to an
 * interactive Bash session running as the non-root `workspace` user inside
 * the already-running `ubuntu-terminal` Docker container.
 *
 *   browser <--WebSocket--> this gateway <--Docker Exec API--> ubuntu-terminal
 *
 * The browser never talks to Docker directly: this module is the only
 * thing that holds a Docker client, and it only ever calls `exec` against
 * one, pre-named container. See ARCHITECTURE.md for the full data flow.
 */

const { WebSocketServer } = require("ws");
const Docker = require("dockerode");
const { StringDecoder } = require("string_decoder");
const { isAuthenticated } = require("../lib/session");

const TERMINAL_PATH = "/api/terminal";
const CONTAINER_NAME = process.env.TERMINAL_CONTAINER_NAME || "ubuntu-terminal";

function createDockerClient() {
  const dockerHost = process.env.DOCKER_HOST;
  if (dockerHost) {
    // e.g. tcp://docker-proxy:2375 — talk to the docker-socket-proxy sidecar
    // instead of mounting /var/run/docker.sock directly into this container.
    const url = new URL(dockerHost.replace(/^tcp:/, "http:"));
    return new Docker({ host: url.hostname, port: Number(url.port) || 2375 });
  }
  // Local/dev fallback: talk to the socket directly (only safe when this
  // process itself is trusted, e.g. running outside a container).
  return new Docker({ socketPath: "/var/run/docker.sock" });
}

function parseControlMessage(raw) {
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Attaches the terminal WebSocket server to an existing Node `http.Server`.
 * Call once, after the HTTP server is created and before it starts listening.
 */
function attachTerminalGateway(httpServer) {
  const docker = createDockerClient();
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    let pathname;
    try {
      pathname = new URL(req.url, "http://internal").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== TERMINAL_PATH) return; // let Next.js's own HMR websocket etc. through

    if (!isAuthenticated(req.headers.cookie || "")) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", async (ws) => {
    /** @type {import('dockerode').Exec | null} */
    let exec = null;
    let execStream = null;
    let closed = false;
    const pending = [];
    const decoder = new StringDecoder("utf8");

    const cleanup = () => {
      closed = true;
      if (execStream) {
        try {
          execStream.end();
        } catch {
          /* stream already gone */
        }
      }
    };

    ws.on("close", cleanup);
    ws.on("error", cleanup);

    ws.on("message", (raw) => {
      const msg = parseControlMessage(raw);
      if (!msg) return;
      if (execStream) {
        handleMessage(msg);
      } else {
        pending.push(msg);
      }
    });

    function handleMessage(msg) {
      if (msg.type === "input" && typeof msg.data === "string") {
        execStream.write(msg.data);
      } else if (msg.type === "resize" && exec) {
        const cols = Number(msg.cols);
        const rows = Number(msg.rows);
        if (Number.isFinite(cols) && Number.isFinite(rows) && cols > 0 && rows > 0) {
          exec.resize({ h: rows, w: cols }).catch(() => {});
        }
      }
    }

    try {
      const container = docker.getContainer(CONTAINER_NAME);
      const info = await container.inspect();
      if (!info.State || !info.State.Running) {
        throw new Error(`Container "${CONTAINER_NAME}" is not running`);
      }

      exec = await container.exec({
        Cmd: ["/bin/bash", "-l"],
        User: "workspace",
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
        Tty: true,
        Env: ["TERM=xterm-256color"],
      });

      execStream = await exec.start({ hijack: true, stdin: true, Tty: true });

      if (closed) {
        execStream.end();
        return;
      }

      execStream.on("data", (chunk) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(decoder.write(chunk));
        }
      });

      execStream.on("end", () => {
        if (ws.readyState === ws.OPEN) ws.close(1000, "shell session ended");
      });

      execStream.on("error", () => {
        if (ws.readyState === ws.OPEN) ws.close(1011, "terminal stream error");
      });

      // Flush any input/resize messages that arrived while the exec session
      // was still being created.
      while (pending.length) handleMessage(pending.shift());
    } catch (err) {
      console.error("[terminal-gateway] failed to attach to container:", err.message);
      if (ws.readyState === ws.OPEN) {
        ws.close(1011, "terminal unavailable");
      }
    }
  });

  return wss;
}

module.exports = { attachTerminalGateway, TERMINAL_PATH };
