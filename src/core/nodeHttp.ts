// Http through Node's http/https, used on desktop: it streams and is not
// bound by the browser's CORS rules. Loaded lazily so mobile never requires it.
import type { Http, HttpResponse, PostOptions } from "./connection";
import { AbortedError, NetworkError } from "./connection";

type NodeModules = { http: typeof import("http"); https: typeof import("https") };

function modules(): NodeModules {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return { http: require("http"), https: require("https") };
}

function request(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: string | null,
  options: PostOptions,
): Promise<HttpResponse> {
  const { http, https } = modules();
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      reject(new NetworkError(`invalid URL ${url}`));
      return;
    }
    if (options.signal?.aborted) {
      reject(new AbortedError());
      return;
    }
    const lib = parsed.protocol === "https:" ? https : http;
    const sendHeaders = { ...headers };
    if (body !== null) sendHeaders["Content-Length"] = String(Buffer.byteLength(body));

    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      fn();
    };

    const req = lib.request(parsed, { method, headers: sendHeaders }, (res) => {
      const status = res.statusCode ?? 0;
      const ok = status >= 200 && status < 300;
      res.setEncoding("utf8");
      let text = "";
      res.on("data", (chunk: string) => {
        armTimer();
        text += chunk;
        if (ok && options.onChunk) options.onChunk(chunk);
      });
      res.on("end", () => finish(() => resolve({ status, text })));
      res.on("error", (error) => finish(() => reject(new NetworkError(error.message))));
    });

    let timer: ReturnType<typeof setTimeout>;
    const armTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        req.destroy();
        finish(() => reject(new NetworkError(`no answer for ${Math.round(options.timeoutMs / 1000)} s`)));
      }, options.timeoutMs);
    };
    const onAbort = () => {
      req.destroy();
      finish(() => reject(new AbortedError()));
    };

    armTimer();
    options.signal?.addEventListener("abort", onAbort);
    req.on("error", (error) => finish(() => reject(new NetworkError(error.message))));
    if (body !== null) req.write(body);
    req.end();
  });
}

export const nodeHttp: Http = {
  streams: true,
  get: (url, headers, timeoutMs) => request("GET", url, headers, null, { timeoutMs }),
  post: (url, headers, body, options) => request("POST", url, headers, body, options),
};
