/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // We run our own custom server (server.js) so we can attach a `ws`
  // WebSocket server to the same HTTP server/port that Next.js uses.
  // This keeps the website and the terminal gateway on one origin,
  // which is required by the "same-origin WebSocket" architecture.
};

module.exports = nextConfig;
