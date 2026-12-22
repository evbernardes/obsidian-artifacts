// OpenAI-compatible connections: checking them, listing models, chatting.
// The transport is passed in, so this file runs in tests without Obsidian.

export interface ModelSettings {
  /** Sent as reasoning_effort when not empty. */
  effort: string;
  /** From the last Check: the efforts the endpoint refused, with its message. Absent until checked. */
  refused?: Record<string, string>;
  /** ISO date of the last Check. */
  checked?: string;
}

export interface Connection {
  id: string;
  name: string;
  /** Endpoint base, such as http://localhost:8000/v1 */
  baseUrl: string;
  model: string;
  /** Per model id: what is sent with it and what the endpoint accepts. */
  perModel: Record<string, ModelSettings>;
  /** Sent as max_tokens when above 0. */
  maxTokens: number;
  /** How long to wait for the first byte, and between two bytes of a reply. */
  timeoutSeconds: number;
  /** Name of the API key in Obsidian's secret storage, empty for none. */
  apiKeySecret: string;
}

export const REASONING_EFFORTS = ["", "none", "minimal", "low", "medium", "high", "xhigh", "max"];

/** The effort set for the connection's current model, "" for none. */
export function effortOf(conn: Connection): string {
  return conn.perModel[conn.model]?.effort ?? "";
}

export function setEffort(conn: Connection, effort: string): void {
  (conn.perModel[conn.model] ??= { effort: "" }).effort = effort;
}

export interface HttpResponse {
  status: number;
  text: string;
}

export interface PostOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  /** Receives the body piece by piece while the status is 2xx. */
  onChunk?: (text: string) => void;
}

export interface Http {
  /** Whether post can hand over the body while it arrives. */
  streams: boolean;
  get(url: string, headers: Record<string, string>, timeoutMs: number): Promise<HttpResponse>;
  post(url: string, headers: Record<string, string>, body: string, options: PostOptions): Promise<HttpResponse>;
}

/** Thrown by an Http when the request could not be made or got no answer in time. */
export class NetworkError extends Error {
  name = "NetworkError";
}

export class AbortedError extends Error {
  name = "AbortedError";
  constructor() {
    super("Stopped");
  }
}

export type ProblemKind = "unreachable" | "needs_key" | "no_model" | "http" | "bad_reply" | "cut_off";

export class ConnectionError extends Error {
  name = "ConnectionError";
  constructor(public kind: ProblemKind, message: string, public models: string[] = []) {
    super(message);
  }
}

export function apiBase(url: string): string {
  return url.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "").replace(/\/models$/, "");
}

function headers(apiKey: string): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (apiKey) h.Authorization = `Bearer ${apiKey}`;
  return h;
}

function errorText(conn: Connection, response: HttpResponse): string {
  let detail = response.text.trim();
  try {
    const parsed = JSON.parse(detail);
    detail = parsed?.error?.message ?? parsed?.message ?? parsed?.detail ?? detail;
    if (typeof detail !== "string") detail = JSON.stringify(detail);
  } catch {
    // not JSON: keep the text
  }
  return `${conn.name}: HTTP ${response.status}${detail ? `: ${detail.slice(0, 500)}` : ""}`;
}

function problemFor(conn: Connection, response: HttpResponse): ConnectionError {
  if (response.status === 401 || response.status === 403) {
    return new ConnectionError("needs_key", `${conn.name} refused the API key (HTTP ${response.status})`);
  }
  return new ConnectionError("http", errorText(conn, response));
}

async function send<T>(conn: Connection, request: () => Promise<T>, started: () => boolean = () => false): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof NetworkError) {
      if (started()) throw new ConnectionError("cut_off", `${conn.name} (${apiBase(conn.baseUrl)}) stopped mid-reply: ${error.message}`);
      throw new ConnectionError("unreachable", `${conn.name} (${apiBase(conn.baseUrl)}) did not answer: ${error.message}`);
    }
    throw error;
  }
}

export interface ModelInfo {
  id: string;
  /** Everything else the endpoint's /models entry carries. */
  fields: Record<string, unknown>;
}

/** The models the endpoint offers, with what it reports about each. */
export async function listModelInfo(conn: Connection, apiKey: string, http: Http): Promise<ModelInfo[]> {
  if (!apiBase(conn.baseUrl)) throw new ConnectionError("unreachable", `${conn.name} has no URL`);
  const timeoutMs = Math.min(conn.timeoutSeconds || 10, 10) * 1000;
  const response = await send(conn, () => http.get(`${apiBase(conn.baseUrl)}/models`, headers(apiKey), timeoutMs));
  if (response.status < 200 || response.status >= 300) throw problemFor(conn, response);
  try {
    const data = JSON.parse(response.text)?.data;
    return (Array.isArray(data) ? data : [])
      .map((m: Record<string, unknown> | null) => {
        const { id, object, ...fields } = m ?? {};
        return { id: String(id ?? ""), fields };
      })
      .filter((m) => m.id)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  } catch {
    throw new ConnectionError("bad_reply", `${conn.name}: /models did not return JSON`);
  }
}

/** The model ids the endpoint offers. */
export async function listModels(conn: Connection, apiKey: string, http: Http): Promise<string[]> {
  return (await listModelInfo(conn, apiKey, http)).map((m) => m.id);
}

/** Throws a ConnectionError when the endpoint can't be reached or doesn't offer the model. */
export async function checkConnection(conn: Connection, apiKey: string, http: Http): Promise<string[]> {
  const models = await listModels(conn, apiKey, http);
  if (!conn.model.trim()) throw new ConnectionError("no_model", `${conn.name} has no model set`, models);
  if (models.length && !models.includes(conn.model)) {
    throw new ConnectionError("no_model", `${conn.name} does not offer ${conn.model}`, models);
  }
  return models;
}

/** Sends a one-token request without reasoning_effort, then one per effort.
 * Returns the efforts refused (HTTP 400 or 422) with the endpoint's message;
 * throws a ConnectionError when the plain request fails or another status comes back. */
export async function checkEfforts(conn: Connection, apiKey: string, http: Http): Promise<Record<string, string>> {
  if (!conn.model.trim()) throw new ConnectionError("no_model", `${conn.name} has no model set`);
  const url = `${apiBase(conn.baseUrl)}/chat/completions`;
  const timeoutMs = Math.min(conn.timeoutSeconds || 60, 60) * 1000;
  const body = { model: conn.model, messages: [{ role: "user", content: "Hi" }], max_tokens: 1, stream: false };
  const post = (extra: Record<string, unknown>) =>
    send(conn, () => http.post(url, headers(apiKey), JSON.stringify({ ...body, ...extra }), { timeoutMs }));
  const plain = await post({});
  if (plain.status < 200 || plain.status >= 300) throw problemFor(conn, plain);
  const refused: Record<string, string> = {};
  for (const effort of REASONING_EFFORTS.filter(Boolean)) {
    const response = await post({ reasoning_effort: effort });
    if (response.status >= 200 && response.status < 300) continue;
    if (response.status === 400 || response.status === 422) refused[effort] = errorText(conn, response);
    else throw problemFor(conn, response);
  }
  return refused;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Token counts from the API's usage field, when it sends one. */
export interface TokenUsage {
  prompt: number;
  completion: number;
  /** The part of completion spent reasoning, when the API reports it. */
  reasoning: number;
}

export interface ChatResult {
  content: string;
  reasoning: string;
  finishReason: string | null;
  seconds: number;
  usage?: TokenUsage;
  /** Wall-clock seconds from the first reasoning chunk to the first content chunk, when streaming. */
  thinkSeconds?: number;
  /** Wall-clock seconds from the first content chunk to the end, when streaming. */
  genSeconds?: number;
}

export interface ChatOptions {
  signal?: AbortSignal;
  onProgress?: (content: string, reasoning: string) => void;
  /** Overrides the connection's max_tokens. */
  maxTokens?: number;
}

/** Splits a server-sent-events stream into the JSON of its data lines. */
export class SseParser {
  private buffer = "";
  done = false;

  push(text: string): unknown[] {
    this.buffer += text;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    const events: unknown[] = [];
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") {
        this.done = true;
        continue;
      }
      if (!data) continue;
      try {
        events.push(JSON.parse(data));
      } catch {
        // a partial or foreign line: skip it
      }
    }
    return events;
  }
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((item) => (item && typeof item === "object" && "text" in item ? String(item.text) : "")).join("");
  }
  return "";
}

export async function chat(conn: Connection, apiKey: string, messages: ChatMessage[], http: Http, options: ChatOptions = {}): Promise<ChatResult> {
  const started = Date.now();
  const body: Record<string, unknown> = { model: conn.model, messages, stream: http.streams };
  const effort = effortOf(conn);
  if (effort) body.reasoning_effort = effort;
  const maxTokens = options.maxTokens ?? conn.maxTokens;
  if (maxTokens > 0) body.max_tokens = maxTokens;
  // ask the stream to end with a usage chunk
  if (http.streams) body.stream_options = { include_usage: true };

  let content = "";
  let reasoning = "";
  let finishReason: string | null = null;
  let streamError = "";
  let usage: TokenUsage | undefined;
  let firstReasoningAt = 0;
  let firstContentAt = 0;
  const parser = new SseParser();
  let received = false;

  const onChunk = http.streams
    ? (text: string) => {
        received = true;
        for (const event of parser.push(text) as Array<Record<string, any>>) {
          if (event.error) streamError = event.error.message ?? JSON.stringify(event.error);
          if (event.usage) usage = usageOf(event.usage);
          const choice = event.choices?.[0];
          if (!choice) continue;
          content += textOf(choice.delta?.content);
          reasoning += textOf(choice.delta?.reasoning_content ?? choice.delta?.reasoning);
          const now = Date.now();
          if (reasoning && !firstReasoningAt) firstReasoningAt = now;
          if (content && !firstContentAt) firstContentAt = now;
          if (choice.finish_reason) finishReason = choice.finish_reason;
        }
        options.onProgress?.(content, reasoning);
      }
    : undefined;

  const response = await send(conn, () =>
    http.post(`${apiBase(conn.baseUrl)}/chat/completions`, headers(apiKey), JSON.stringify(body), {
      timeoutMs: (conn.timeoutSeconds || 120) * 1000,
      signal: options.signal,
      onChunk,
    }),
    () => received,
  );
  if (response.status < 200 || response.status >= 300) throw problemFor(conn, response);

  if (!http.streams) {
    try {
      const parsed = JSON.parse(response.text);
      const choice = parsed?.choices?.[0];
      content = textOf(choice?.message?.content);
      reasoning = textOf(choice?.message?.reasoning_content ?? choice?.message?.reasoning);
      finishReason = choice?.finish_reason ?? null;
      if (parsed?.usage) usage = usageOf(parsed.usage);
    } catch {
      throw new ConnectionError("bad_reply", `${conn.name}: the reply is not JSON: ${response.text.slice(0, 300)}`);
    }
    options.onProgress?.(content, reasoning);
  }

  if (http.streams && !parser.done && finishReason === null && !streamError) {
    throw new ConnectionError("cut_off", `${conn.name} stopped mid-reply: the stream ended early`);
  }
  if (streamError) throw new ConnectionError("http", `${conn.name}: ${streamError}`);
  if (!content.trim()) {
    const why = finishReason === "length" ? " (it ran out of tokens while reasoning)" : "";
    throw new ConnectionError("bad_reply", `${conn.name} returned an empty answer${why}`);
  }
  const end = Date.now();
  const result: ChatResult = { content, reasoning, finishReason, seconds: (end - started) / 1000 };
  if (usage) result.usage = usage;
  if (http.streams) {
    if (firstReasoningAt) result.thinkSeconds = ((firstContentAt || end) - firstReasoningAt) / 1000;
    if (firstContentAt) result.genSeconds = (end - firstContentAt) / 1000;
  }
  return result;
}

/** The API's usage field, normalised; reasoning tokens default to 0 when not reported. */
function usageOf(raw: Record<string, any>): TokenUsage {
  return {
    prompt: Number(raw?.prompt_tokens ?? 0),
    completion: Number(raw?.completion_tokens ?? 0),
    reasoning: Number(raw?.completion_tokens_details?.reasoning_tokens ?? 0),
  };
}
