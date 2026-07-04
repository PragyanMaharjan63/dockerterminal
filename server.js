/**
 * Custom Next.js server.
 *
 * We need a plain Node `http.Server` (instead of `next start`) so a `ws`
 * WebSocket server can be attached to the exact same port/origin the
 * website is served from. That's what makes `/api/terminal` reachable as
 * a same-origin WebSocket with no separate host, port, or subdomain.
 */

const { createServer } = require("http");
const { parse } = require("url");
const next = require("next");
const { attachTerminalGateway, TERMINAL_PATH } = require("./server/terminalGateway");

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = parseInt(process.env.PORT || "3000", 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app
  .prepare()
  .then(() => {
    const server = createServer((req, res) => {
      const parsedUrl = parse(req.url, true);
      handle(req, res, parsedUrl);
    });

    // Owns the `/api/terminal` upgrade path end-to-end (auth + Docker exec).
    attachTerminalGateway(server);

    // Let Next.js handle any other upgrade requests it cares about (e.g.
    // Fast Refresh's dev-mode websocket) so `next dev` keeps working.
    if (typeof app.getUpgradeHandler === "function") {
      const nextUpgradeHandler = app.getUpgradeHandler();
      server.on("upgrade", (req, socket, head) => {
        const { pathname } = parse(req.url);
        if (pathname === TERMINAL_PATH) return; // already handled above
        nextUpgradeHandler(req, socket, head);
      });
    }

    server.listen(port, hostname, () => {
      console.log(`> Ready on http://${hostname}:${port} (${dev ? "development" : "production"})`);
    });
  })
  .catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
