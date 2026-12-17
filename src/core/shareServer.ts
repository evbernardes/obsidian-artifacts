// The web server for shared artifacts: a list, a viewer and downloads, all
// under a secret token. Node only, loaded lazily so mobile never requires it.
import type { IncomingMessage, Server, ServerResponse } from "http";

export interface SharedItem {
  id: string;
  name: string;
  version: number;
  updated: string;
}

export interface ShareSource {
  list(): SharedItem[];
  read(id: string): Promise<string | null>;
}

export type Route = { kind: "index" } | { kind: "view" | "page" | "download"; id: string } | null;

type NodeModules = { http: typeof import("http"); crypto: typeof import("crypto"); os: typeof import("os") };

function modules(): NodeModules {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return { http: require("http"), crypto: require("crypto"), os: require("os") };
}

export function newToken(): string {
  return modules().crypto.randomBytes(24).toString("base64url");
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return b.length > 0 && a.length === b.length && modules().crypto.timingSafeEqual(a, b);
}

/** "/<token>/" index; "/<token>/a/<id>" viewer; ".../page" raw page; ".../download" attachment. */
export function route(pathname: string, token: string): Route {
  const [root, given, ...rest] = pathname.split("/");
  if (root !== "" || given === undefined || !sameToken(given, token)) return null;
  if (rest.length === 1 && rest[0] === "") return { kind: "index" };
  const [a, segment, action, ...extra] = rest;
  if (a !== "a" || !segment || extra.length) return null;
  if (action !== undefined && action !== "page" && action !== "download") return null;
  try {
    return { kind: action ?? "view", id: decodeURIComponent(segment) };
  } catch {
    return null;
  }
}

/** The non-internal IPv4 addresses of this computer. */
export function lanAddresses(): string[] {
  return Object.values(modules().os.networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal)
    .map((a) => a.address);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function document(title: string, style: string, body: string): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; font-family: system-ui, sans-serif; }
${style}
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

function indexPage(items: SharedItem[]): string {
  const rows = items.map(
    (i) =>
      `<li><a href="a/${encodeURIComponent(i.id)}">${escapeHtml(i.name)}</a> <span>· v${i.version} · ${escapeHtml(i.updated.slice(0, 10))}</span></li>`,
  );
  return document(
    "Shared artifacts",
    "body { max-width: 40rem; margin: 0 auto; padding: 16px; } ul { list-style: none; padding: 0; } li { padding: 10px 0; border-bottom: 1px solid #8884; } span { opacity: 0.6; }",
    `<h1>Shared artifacts</h1>\n${rows.length ? `<ul>\n${rows.join("\n")}\n</ul>` : "<p>Nothing shared</p>"}`,
  );
}

function viewerPage(item: SharedItem): string {
  const id = encodeURIComponent(item.id);
  return document(
    item.name,
    "header { display: flex; gap: 16px; align-items: center; height: 44px; box-sizing: border-box; padding: 0 12px; } b { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; } iframe { display: block; }",
    `<header><b>${escapeHtml(item.name)} · v${item.version}</b><a href="${id}/download">Download</a><a href="../">All</a></header>
<iframe src="${id}/page" style="border:0;width:100%;height:calc(100vh - 44px)"></iframe>`,
  );
}

/** A file name for Content-Disposition, RFC 5987 encoded. */
function encodedName(name: string): string {
  return encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export class ShareServer {
  private server: Server | null = null;

  constructor(private source: ShareSource) {}

  get running(): boolean {
    return !!this.server?.listening;
  }

  /** The port listened on, 0 when stopped. */
  get port(): number {
    const address = this.server?.address();
    return address && typeof address === "object" ? address.port : 0;
  }

  async start(port: number, token: string): Promise<void> {
    await this.stop();
    const server = modules().http.createServer((request, response) => {
      this.handle(request, response, token).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "0.0.0.0", () => {
        server.off("error", reject);
        resolve();
      });
    });
    this.server = server;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  private async handle(request: IncomingMessage, response: ServerResponse, token: string): Promise<void> {
    const send = (status: number, body = "", headers: Record<string, string> = {}) => {
      response.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...headers });
      response.end(body);
    };
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, "", { Allow: "GET, HEAD" });
    const to = route((request.url ?? "").split("?")[0], token);
    if (!to) return send(404);
    const items = this.source.list();
    if (to.kind === "index") return send(200, indexPage(items));
    // looked up among the shared ones only, never used as a path
    const item = items.find((i) => i.id === to.id);
    if (!item) return send(404);
    if (to.kind === "view") return send(200, viewerPage(item));
    const html = await this.source.read(item.id);
    if (html === null) return send(404);
    send(200, html, to.kind === "download" ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodedName(item.name)}.html` } : {});
  }
}
