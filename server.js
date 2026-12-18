import http from "node:http";
import { Readable } from "node:stream";

const TARGET = "https://taipei-rush.app";
const TARGET_HOST = "www.taipei-rush.app";
const PORT = Number(process.env.PORT || 3000);

const STATIC_EXT =
  /\.(?:js|mjs|css|png|jpe?g|webp|gif|svg|ico|glb|gltf|bin|wasm|mp3|wav|ogg|woff2?|ttf)$/i;

const SKIP_REQ = new Set(["host", "connection", "content-length"]);
const SKIP_RES = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "content-security-policy",
  "content-security-policy-report-only",
  "x-frame-options",
]);

const server = http.createServer(async (req, res) => {
  try {
    const reqPath = req.url || "/";
    const proto = req.headers["x-forwarded-proto"] || "https";
    const publicHost = req.headers["x-forwarded-host"] || req.headers.host;
    const publicOrigin = `${proto}://${publicHost}`;
    const upstreamUrl = new URL(reqPath, TARGET);
    const isHtml = !STATIC_EXT.test(upstreamUrl.pathname);

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase();
      if (!v || SKIP_REQ.has(lower)) continue;
      if (isHtml && lower === "accept-encoding") continue;
      headers.set(k, Array.isArray(v) ? v.join(", ") : v);
    }
    headers.set("host", TARGET_HOST);
    headers.set("origin", TARGET);
    headers.set("referer", `${TARGET}/`);

    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers,
      body: hasBody ? Readable.toWeb(req) : undefined,
      duplex: hasBody ? "half" : undefined,
      redirect: "manual",
    });

    const outHeaders = {};
    upstream.headers.forEach((v, k) => {
      const lower = k.toLowerCase();
      if (SKIP_RES.has(lower)) return;
      if (lower === "location") {
        outHeaders[k] = v
          .replaceAll("https://taipei-rush.app", publicOrigin)
          .replaceAll("https://taipei-rush.app", publicOrigin);
        return;
      }
      outHeaders[k] = v;
    });

    if (STATIC_EXT.test(upstreamUrl.pathname) && upstream.status === 200) {
      outHeaders["cache-control"] = "public, max-age=604800, immutable";
    }

    const contentType = upstream.headers.get("content-type") || "";
    if (contentType.includes("text/html")) {
      const html = (await upstream.text())
        .replaceAll("https://taipei-rush.app", publicOrigin)
        .replaceAll("https://taipei-rush.app", publicOrigin)
        .replaceAll("https://taipei-rush.app", `//${publicHost}`);
      res.writeHead(upstream.status, outHeaders);
      res.end(html);
      return;
    }

    res.writeHead(upstream.status, outHeaders);
    if (!upstream.body) {
      res.end();
      return;
    }
    Readable.fromWeb(upstream.body).pipe(res);
  } catch (err) {
    res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    res.end(`Proxy error: ${err.message}`);
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Listening on ${PORT}`);
});
