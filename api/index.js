const APEX = "taipei-rush" + ".app";
const HOST = "www." + APEX;
const ORIGIN = "https://" + HOST;

const BINARY_EXT =
  /\.(?:png|jpe?g|webp|gif|svg|ico|glb|gltf|bin|wasm|mp3|wav|ogg|woff2?|ttf)$/i;

function rewriteUrls(text, pubOrigin, pubHost) {
  return text
    .replaceAll("https://" + HOST, pubOrigin)
    .replaceAll("https://" + APEX, pubOrigin)
    .replaceAll("http://" + HOST, pubOrigin)
    .replaceAll("http://" + APEX, pubOrigin)
    .replaceAll("//" + HOST, "//" + pubHost)
    .replaceAll("//" + APEX, "//" + pubHost);
}

export default async function handler(req, res) {
  try {
    const pubHost = req.headers["x-forwarded-host"] || req.headers.host;
    const pubOrigin = "https://" + pubHost;
    const upstreamUrl = new URL(req.url || "/", ORIGIN);
    const isBinary = BINARY_EXT.test(upstreamUrl.pathname);

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase();
      if (!v || lower === "host" || lower === "connection" || lower === "content-length") continue;
      if (!isBinary && lower === "accept-encoding") continue;
      headers.set(k, Array.isArray(v) ? v.join(", ") : v);
    }
    headers.set("host", HOST);
    headers.set("origin", ORIGIN);
    headers.set("referer", ORIGIN + "/");

    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers,
      redirect: "follow",
    });

    upstream.headers.forEach((v, k) => {
      const lower = k.toLowerCase();
      if (
        lower === "content-encoding" ||
        lower === "content-length" ||
        lower === "transfer-encoding" ||
        lower === "content-security-policy" ||
        lower === "content-security-policy-report-only" ||
        lower === "x-frame-options"
      ) {
        return;
      }
      if (lower === "location" || lower === "refresh") {
        res.setHeader(k, rewriteUrls(v, pubOrigin, pubHost));
        return;
      }
      if (lower === "set-cookie") {
        res.setHeader(k, v.replace(/;\s*domain=[^;]+/gi, ""));
        return;
      }
      res.setHeader(k, v);
    });

    if (isBinary && upstream.status === 200) {
      res.setHeader("cache-control", "public, max-age=604800, immutable");
    }

    const ct = upstream.headers.get("content-type") || "";
    if (!isBinary && ct.includes("text/html")) {
      const html = await upstream.text();
      res.status(upstream.status).send(rewriteUrls(html, pubOrigin, pubHost));
      return;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.status(upstream.status).send(buf);
  } catch (err) {
    res.status(502).send("Proxy error: " + err.message);
  }
}
