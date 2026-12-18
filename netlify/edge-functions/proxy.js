const TARGET_HOST = "www" + ".youtube.com";
const TARGET_ORIGIN = "https://" + TARGET_HOST;

const STRIP_HEADERS = [
  "content-security-policy",
  "content-security-policy-report-only",
  "x-frame-options",
  "content-encoding",
  "content-length",
  "transfer-encoding",
];

const STATIC_EXT_RE = /\.(css|js|mjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wav)$/i;

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const HOST_RE = new RegExp("(https?:)?//" + escapeRegex(TARGET_HOST), "gi");

function rewriteText(text, proxyOrigin) {
  return text.replace(HOST_RE, proxyOrigin);
}

export default async function handler(request) {
  const url = new URL(request.url);
  const proxyOrigin = url.origin;
  const targetUrl = new URL(url.pathname + url.search, TARGET_ORIGIN);

  const reqHeaders = new Headers(request.headers);
  reqHeaders.set("host", TARGET_HOST);
  reqHeaders.delete("accept-encoding");

  const init = {
    method: request.method,
    headers: reqHeaders,
    redirect: "manual",
  };

  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
  }

  const upstreamRes = await fetch(targetUrl.toString(), init);
  const resHeaders = new Headers(upstreamRes.headers);

  for (const h of STRIP_HEADERS) {
    resHeaders.delete(h);
  }

  const location = resHeaders.get("location");
  if (location) {
    resHeaders.set("location", rewriteText(location, proxyOrigin));
  }

  const refresh = resHeaders.get("refresh");
  if (refresh) {
    resHeaders.set("refresh", rewriteText(refresh, proxyOrigin));
  }

  const setCookies = upstreamRes.headers.getSetCookie
    ? upstreamRes.headers.getSetCookie()
    : [];
  if (setCookies.length > 0) {
    resHeaders.delete("set-cookie");
    for (const cookie of setCookies) {
      resHeaders.append(
        "set-cookie",
        cookie.replace(/;\s*domain=[^;]*/gi, "")
      );
    }
  }

  const contentType = resHeaders.get("content-type") || "";
  const isHtml = contentType.toLowerCase().includes("text/html");

  if (upstreamRes.status === 200 && STATIC_EXT_RE.test(url.pathname)) {
    resHeaders.set("cache-control", "public, max-age=604800, immutable");
  }

  if (isHtml) {
    const body = await upstreamRes.text();
    const rewritten = rewriteText(body, proxyOrigin);
    return new Response(rewritten, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: resHeaders,
    });
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: resHeaders,
  });
}
