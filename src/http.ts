// The Http used by connections: Node on desktop (streams, no CORS),
// Obsidian's requestUrl on mobile (no streaming).
import { Platform, requestUrl } from "obsidian";
import { AbortedError, type Http, type HttpResponse, NetworkError } from "./core/connection";
import { nodeHttp } from "./core/nodeHttp";

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new NetworkError(`no answer for ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    signal?.addEventListener("abort", () => reject(new AbortedError()));
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function obsidianRequest(method: string, url: string, headers: Record<string, string>, body?: string): Promise<HttpResponse> {
  try {
    const response = await requestUrl({ url, method, headers, body, throw: false });
    return { status: response.status, text: response.text };
  } catch (error) {
    throw new NetworkError(error instanceof Error ? error.message : String(error));
  }
}

const obsidianHttp: Http = {
  streams: false,
  get: (url, headers, timeoutMs) => withTimeout(obsidianRequest("GET", url, headers), timeoutMs),
  post: (url, headers, body, options) => withTimeout(obsidianRequest("POST", url, headers, body), options.timeoutMs, options.signal),
};

export function platformHttp(): Http {
  return Platform.isDesktopApp ? nodeHttp : obsidianHttp;
}
