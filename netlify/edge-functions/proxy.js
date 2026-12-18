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

export default async (req) => {
  try {
    const incoming = new URL(req.url);
    const pubHost = req.headers.get("x-forwarded-host") || incoming.host;
    const pubOrigin = `https://${pubHost}`;
    const upstreamUrl = new URL(incoming.pathname + incoming.search, ORIGIN);
    const isBinary = BINARY_EXT.test(upstreamUrl.pathname);

    const headers = new Headers();
    req.headers.forEach((v, k) => {
      const lower = k.toLowerCase();
      if (lower === "host" || lower === "connection" || lower === "content-length") return;
      if (!isBinary && lower === "accept-encoding") return;
      headers.set(k, v);
    });
    headers.set("host", HOST);
    headers.set("origin", ORIGIN);
    headers.set("referer", `${ORIGIN}/`);

    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      redirect: "follow",
    });

    const outHeaders = new Headers();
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
        outHeaders.set(k, rewriteUrls(v, pubOrigin, pubHost));
        return;
      }
      if (lower === "set-cookie") {
        outHeaders.append(k, v.replace(/;\s*domain=[^;]+/gi, ""));
        return;
      }
      outHeaders.set(k, v);
    });

    if (isBinary && upstream.status === 200) {
      outHeaders.set("cache-control", "public, max-age=604800, immutable");
    }

    const ct = upstream.headers.get("content-type") || "";
    if (!isBinary && ct.includes("text/html")) {
      const html = await upstream.text();
      return new Response(rewriteUrls(html, pubOrigin, pubHost), {
        status: upstream.status,
        headers: outHeaders,
      });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  } catch (err) {
    return new Response(`Proxy error: ${err.message}`, { status: 502 });
  }
};
