import http from "node:http";
import { Readable } from "node:stream";

const APEX_HOST = "taipei-rush" + ".app";
const TARGET_HOST = "www." + APEX_HOST;
const TARGET = "https://" + TARGET_HOST;
const PORT = Number(process.env.PORT || 3000);

const STATIC_EXT =
  /\.(?:png|jpe?g|webp|gif|svg|ico|glb|gltf|bin|wasm|mp3|wav|ogg|woff2?|ttf)$/i;
const CACHE_SCRIPT_EXT = /\.(?:js|mjs|css)$/i;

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

function rewriteUrls(text, publicOrigin, publicHost) {
  return text
    .replaceAll("https://" + TARGET_HOST, publicOrigin)
    .replaceAll("https://" + APEX_HOST, publicOrigin)
    .replaceAll("http://" + TARGET_HOST, publicOrigin)
    .replaceAll("http://" + APEX_HOST, publicOrigin)
    .replaceAll("//" + TARGET_HOST, "//" + publicHost)
    .replaceAll("//" + APEX_HOST, "//" + publicHost)
    .replaceAll(TARGET_HOST, publicHost)
    .replaceAll(APEX_HOST, publicHost);
}

const server = http.createServer(async (req, res) => {
  try {
    const reqPath = req.url || "/";
    const proto = req.headers["x-forwarded-proto"] || "https";
    const publicHost = req.headers["x-forwarded-host"] || req.headers.host;
    const publicOrigin = `${proto}://${publicHost}`;
    const upstreamUrl = new URL(reqPath, TARGET);
    const isBinary = STATIC_EXT.test(upstreamUrl.pathname);

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase();
      if (!v || SKIP_REQ.has(lower)) continue;
      if (!isBinary && lower === "accept-encoding") continue;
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
      redirect: "follow",
    });

    const outHeaders = {};
    upstream.headers.forEach((v, k) => {
      const lower = k.toLowerCase();
      if (SKIP_RES.has(lower)) return;
      if (isBinary && lower === "content-encoding") {
        outHeaders[k] = v;
        return;
      }
      if (lower === "location" || lower === "refresh") {
        outHeaders[k] = rewriteUrls(v, publicOrigin, publicHost);
        return;
      }
      if (lower === "set-cookie") {
        outHeaders[k] = v.replace(/;\s*domain=[^;]+/gi, "");
        return;
      }
      outHeaders[k] = v;
    });

    if (
      upstream.status === 200 &&
      (isBinary || CACHE_SCRIPT_EXT.test(upstreamUrl.pathname))
    ) {
      outHeaders["cache-control"] = "public, max-age=604800, immutable";
    }

    const contentType = upstream.headers.get("content-type") || "";
    const shouldRewrite =
      !isBinary &&
      (contentType.includes("text/html") ||
        contentType.includes("javascript") ||
        contentType.includes("application/json"));

    if (shouldRewrite) {
      const text = await upstream.text();
      res.writeHead(upstream.status, outHeaders);
      res.end(rewriteUrls(text, publicOrigin, publicHost));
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
