import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apiBase, chat, checkConnection, checkEfforts, ConnectionError, type Connection, listModelInfo, SseParser } from "../src/core/connection";
import { nodeHttp } from "../src/core/nodeHttp";

let server: Server;
let base = "";
let lastBody: any = null;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.headers.authorization === "Bearer bad") {
        res.writeHead(401).end('{"error":{"message":"bad key"}}');
        return;
      }
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "m1", object: "model", max_model_len: 4096 }, { id: "m0" }] }));
        return;
      }
      if (req.url === "/v1/chat/completions") {
        lastBody = JSON.parse(body);
        if (lastBody.model === "slow") return; // never answers
        if (lastBody.stream === false && (lastBody.model === "picky" || lastBody.model === "broken")) {
          const effort = lastBody.reasoning_effort;
          if (lastBody.model === "picky" && (effort === "xhigh" || effort === "max")) {
            res.writeHead(400).end(JSON.stringify({ error: { message: `Unsupported value: ${effort}` } }));
          } else if (lastBody.model === "broken" && effort === "low") {
            res.writeHead(500).end("boom");
          } else {
            res.writeHead(200, { "Content-Type": "application/json" }).end('{"choices":[{"message":{"content":"H"},"finish_reason":"length"}]}');
          }
          return;
        }
        if (lastBody.model === "empty") {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.end('data: {"choices":[{"delta":{"reasoning_content":"hmm"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n');
          return;
        }
        if (lastBody.model === "usage") {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.end(
            'data: {"choices":[{"delta":{"reasoning_content":"think"}}]}\n\n'
            + 'data: {"choices":[{"delta":{"content":"Hi"}}],"finish_reason":"stop"}\n\n'
            + 'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"completion_tokens_details":{"reasoning_tokens":3}}}\n\n'
            + "data: [DONE]\n\n",
          );
          return;
        }
        if (lastBody.model === "usagejson") {
          res.writeHead(200, { "Content-Type": "application/json" }).end(
            '{"choices":[{"message":{"content":"H"},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":2}}',
          );
          return;
        }
        if (lastBody.model === "reset" || lastBody.model === "short") {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.write('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n');
          if (lastBody.model === "short") res.end();
          else setTimeout(() => req.socket.destroy(), 20);
          return;
        }
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const pieces = ['data: {"choices":[{"delta":{"reasoning":"think"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n', '\ndata: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n', "data: [DONE]\n\n"];
        let i = 0;
        const tick = () => {
          if (i < pieces.length) {
            res.write(pieces[i++]);
            setTimeout(tick, 5);
          } else res.end();
        };
        tick();
        return;
      }
      res.writeHead(404).end("not found");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

function conn(extra: Partial<Connection> = {}): Connection {
  return { id: "c", name: "Test", baseUrl: base, model: "m1", perModel: { m1: { effort: "high" } }, maxTokens: 100, timeoutSeconds: 5, apiKeySecret: "", ...extra };
}

describe("apiBase", () => {
  it("accepts a full chat URL", () => {
    expect(apiBase("http://x:8000/v1/chat/completions/")).toBe("http://x:8000/v1");
  });
});

describe("listModelInfo", () => {
  it("keeps what the endpoint reports", async () => {
    expect(await listModelInfo(conn(), "", nodeHttp)).toEqual([
      { id: "m0", fields: {} },
      { id: "m1", fields: { max_model_len: 4096 } },
    ]);
  });
});

describe("checkConnection", () => {
  it("passes and lists models sorted", async () => {
    expect(await checkConnection(conn(), "", nodeHttp)).toEqual(["m0", "m1"]);
  });

  it("reports a missing model with the ones offered", async () => {
    const error = await checkConnection(conn({ model: "zz" }), "", nodeHttp).catch((e) => e);
    expect(error).toBeInstanceOf(ConnectionError);
    expect(error.kind).toBe("no_model");
    expect(error.models).toEqual(["m0", "m1"]);
  });

  it("reports a refused key", async () => {
    const error = await checkConnection(conn(), "bad", nodeHttp).catch((e) => e);
    expect(error.kind).toBe("needs_key");
  });

  it("reports an endpoint that is down", async () => {
    const error = await checkConnection(conn({ baseUrl: "http://127.0.0.1:1/v1" }), "", nodeHttp).catch((e) => e);
    expect(error.kind).toBe("unreachable");
    expect(error.message).toMatch(/ECONNREFUSED/);
  });
});

describe("checkEfforts", () => {
  it("lists the efforts the endpoint refused", async () => {
    const refused = await checkEfforts(conn({ model: "picky" }), "", nodeHttp);
    expect(Object.keys(refused)).toEqual(["xhigh", "max"]);
    expect(refused.xhigh).toContain("Unsupported value");
    expect(lastBody).toMatchObject({ max_tokens: 1, stream: false });
  });

  it("fails on another status", async () => {
    const error = await checkEfforts(conn({ model: "broken" }), "", nodeHttp).catch((e) => e);
    expect(error).toBeInstanceOf(ConnectionError);
    expect(error.kind).toBe("http");
  });

  it("stops when the plain request fails", async () => {
    const error = await checkEfforts(conn({ model: "picky" }), "bad", nodeHttp).catch((e) => e);
    expect(error.kind).toBe("needs_key");
  });

  it("needs a model", async () => {
    const error = await checkEfforts(conn({ model: "" }), "", nodeHttp).catch((e) => e);
    expect(error.kind).toBe("no_model");
  });
});

describe("chat", () => {
  it("streams content and reasoning and sends the options", async () => {
    const seen: string[] = [];
    const result = await chat(conn(), "", [{ role: "user", content: "Hi" }], nodeHttp, { onProgress: (c) => seen.push(c) });
    expect(result.content).toBe("Hello");
    expect(result.reasoning).toBe("think");
    expect(result.finishReason).toBe("stop");
    expect(seen.length).toBeGreaterThan(1);
    expect(lastBody).toMatchObject({ model: "m1", stream: true, reasoning_effort: "high", max_tokens: 100 });
  });

  it("sends no reasoning_effort for a model without one", async () => {
    await chat(conn({ model: "m0" }), "", [{ role: "user", content: "Hi" }], nodeHttp);
    expect(lastBody).not.toHaveProperty("reasoning_effort");
  });

  it("asks for usage in the stream and reads it with the think/generate times", async () => {
    const result = await chat(conn({ model: "usage" }), "", [{ role: "user", content: "Hi" }], nodeHttp);
    expect(lastBody.stream_options).toEqual({ include_usage: true });
    expect(result.usage).toEqual({ prompt: 10, completion: 5, reasoning: 3 });
    expect(result.reasoning).toBe("think");
    expect(result.content).toBe("Hi");
    expect(result.thinkSeconds).toBeGreaterThanOrEqual(0);
    expect(result.genSeconds).toBeGreaterThanOrEqual(0);
  });

  it("reads usage from a non-streaming reply, reasoning tokens defaulting to 0", async () => {
    const result = await chat(conn({ model: "usagejson" }), "", [{ role: "user", content: "Hi" }], { ...nodeHttp, streams: false });
    expect(result.usage).toEqual({ prompt: 7, completion: 2, reasoning: 0 });
    expect(result.thinkSeconds).toBeUndefined();
  });

  it("explains an empty answer cut by the token limit", async () => {
    const error = await chat(conn({ model: "empty" }), "", [], nodeHttp).catch((e) => e);
    expect(error.message).toMatch(/ran out of tokens/);
  });

  it("reports a stream reset mid-reply", async () => {
    const error = await chat(conn({ model: "reset", timeoutSeconds: 1 }), "", [], nodeHttp).catch((e) => e);
    expect(error.kind).toBe("cut_off");
    expect(error.message).toMatch(/stopped mid-reply/);
  });

  it("reports a stream that ends early", async () => {
    const error = await chat(conn({ model: "short" }), "", [], nodeHttp).catch((e) => e);
    expect(error.kind).toBe("cut_off");
    expect(error.message).toMatch(/the stream ended early/);
  });

  it("times out and can be stopped", async () => {
    const timeout = await chat(conn({ model: "slow", timeoutSeconds: 0.2 }), "", [], nodeHttp).catch((e) => e);
    expect(timeout.kind).toBe("unreachable");
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    const stopped = await chat(conn({ model: "slow" }), "", [], nodeHttp, { signal: controller.signal }).catch((e) => e);
    expect(stopped.name).toBe("AbortedError");
  });
});

describe("SseParser", () => {
  it("joins lines split across chunks", () => {
    const p = new SseParser();
    expect(p.push('data: {"a"')).toEqual([]);
    expect(p.push(':1}\r\ndata: [DONE]\n')).toEqual([{ a: 1 }]);
    expect(p.done).toBe(true);
  });
});
