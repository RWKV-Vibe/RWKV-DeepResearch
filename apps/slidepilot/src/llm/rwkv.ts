/**
 * RWKV Concurrent Worker Client.
 *
 * RWKV is the parallel worker of SlidePilot: every per-page task (page
 * planning, page HTML generation, QA repair) is turned into a list of prompts
 * and sent through POST /v1/completions with a `prompt` array. The gateway
 * evaluates the whole array in one batch and returns one choice per prompt,
 * matched back by choices[].index. Multiple batches run in parallel, so an
 * 8-page deck is produced with far fewer round trips than serial calls.
 *
 * Config (environment variables, shared with the rest of the repository):
 *   RWKV_BASE_URL          — default https://i.rwkvos.com/v1 (LAN: http://host:8104)
 *   RWKV_API_KEY           — API key, optional for LAN inference servers
 *   RWKV_MODEL             — default rwkv7-g1n-13.3b
 *   RWKV_BATCH_SIZE        — prompts per request (default 512)
 *   RWKV_BATCH_CONCURRENCY — parallel batch requests (default 2)
 *   RWKV_MAX_TOKENS        — default max output tokens (default 4096)
 *   RWKV_TIMEOUT_MS        — per-batch timeout (default 240000)
 */

export interface RwkvConfig {
  baseURL: string;
  apiKey: string;
  model: string;
  batchSize: number;
  batchConcurrency: number;
  maxTokens: number;
  timeoutMs: number;
  presencePenalty: number;
  frequencyPenalty: number;
}

export interface RwkvReply {
  text: string;
  finishReason: string | null;
  ok: boolean;
  error?: string;
}

export interface RwkvCallOptions {
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onDelta?: (index:number, text:string)=>void;
  onActivity?: (info: { batchIndex: number; start: number; size: number; elapsedMs?: number; ok?: boolean }) => void;
  onBatch?: (info: { batchIndex: number; size: number; elapsedMs: number; ok: boolean }) => void;
}

const DEFAULT_BASE_URL = "https://i.rwkvos.com/v1";
const DEFAULT_MODEL = "rwkv7-g1n-13.3b";

export function loadRwkvConfig(): RwkvConfig {
  const baseURL = normalizeRwkvBaseURL(process.env.RWKV_BASE_URL || DEFAULT_BASE_URL);
  const apiKey = (process.env.RWKV_API_KEY || "").trim();
  const model = (process.env.RWKV_MODEL || DEFAULT_MODEL).trim();
  const batchSize = clampInt(Number(process.env.RWKV_BATCH_SIZE) || 512, 1, 2048);
  const batchConcurrency = clampInt(Number(process.env.RWKV_BATCH_CONCURRENCY) || 2, 1, 8);
  const maxTokens = clampInt(Number(process.env.RWKV_MAX_TOKENS) || 3200, 128, 16384);
  const timeoutMs = clampInt(Number(process.env.RWKV_TIMEOUT_MS) || 240000, 5000, 1800000);
  const presencePenalty = clampNumber(Number(process.env.RWKV_PRESENCE_PENALTY ?? 0.4), 0, 2);
  const frequencyPenalty = clampNumber(Number(process.env.RWKV_FREQUENCY_PENALTY ?? 0.5), 0, 2);
  return { baseURL, apiKey, model, batchSize, batchConcurrency, maxTokens, timeoutMs, presencePenalty, frequencyPenalty };
}

export function normalizeRwkvBaseURL(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/\/v1\/completions$/.test(trimmed)) return trimmed.replace(/\/completions$/, "");
  if (/\/v1$/.test(trimmed)) return trimmed;
  return `${trimmed}/v1`;
}

export function rwkvCompletionsUrl(baseURL: string): string {
  return `${baseURL.replace(/\/+$/, "")}/completions`;
}

export function isRwkvConfigured(): boolean {
  const cfg = loadRwkvConfig();
  return Boolean(cfg.baseURL && cfg.model);
}

export function rwkvEngineLabel(): string {
  const cfg = loadRwkvConfig();
  return `RWKV(${cfg.model} · 单请求多页并行)`;
}

/** Wrap an instruction in the RWKV instruct chat template used by rwkvos gateways. */
export function formatRwkvPrompt(instruction: string): string {
  return `User: ${instruction.trim()}\n\nAssistant: <think></think>`;
}

/**
 * Run prompts concurrently through RWKV batch completions.
 * Replies are always aligned with the input prompts; failed prompts come back
 * with ok=false so callers can fall back per page instead of losing the deck.
 */
export async function rwkvComplete(
  instructions: string[],
  options: RwkvCallOptions = {},
): Promise<RwkvReply[]> {
  const cfg = loadRwkvConfig();
  const replies: RwkvReply[] = instructions.map(() => ({ text: "", finishReason: null, ok: false }));

  if (instructions.length === 0) return replies;
  if (!cfg.baseURL) {
    for (const reply of replies) reply.error = "RWKV_BASE_URL is empty";
    return replies;
  }

  const groups: Array<{ batchIndex: number; start: number; prompts: string[] }> = [];
  const size = cfg.batchSize;
  for (let start = 0, batchIndex = 0; start < instructions.length; start += size, batchIndex++) {
    groups.push({
      batchIndex,
      start,
      prompts: instructions.slice(start, start + size).map(formatRwkvPrompt),
    });
  }

  let nextGroup = 0;
  const workers = Array.from({ length: Math.min(cfg.batchConcurrency, groups.length) }, async () => {
    while (nextGroup < groups.length) {
      const group = groups[nextGroup++];
      const startedAt = Date.now();
      const activity = { batchIndex: group.batchIndex, start: group.start, size: group.prompts.length };
      options.onActivity?.(activity);
      const result = await requestBatch(cfg, group.prompts, {
        maxTokens: options.maxTokens ?? cfg.maxTokens,
        timeoutMs: options.timeoutMs ?? cfg.timeoutMs,
        signal: options.signal,
        onDelta: options.onDelta ? (i,t)=>options.onDelta!(group.start+i,t) : undefined,
      });
      result.forEach((reply, offset) => {
        replies[group.start + offset] = reply;
      });
      options.onActivity?.({ ...activity, elapsedMs: Date.now() - startedAt, ok: result.every(r => r.ok) });
      options.onBatch?.({
        batchIndex: group.batchIndex,
        size: group.prompts.length,
        elapsedMs: Date.now() - startedAt,
        ok: result.every((reply) => reply.ok),
      });
    }
  });

  await Promise.all(workers);
  return replies;
}

async function requestBatch(
  cfg: RwkvConfig,
  prompts: string[],
  options: { maxTokens: number; timeoutMs: number; signal?: AbortSignal; onDelta?: RwkvCallOptions["onDelta"] },
): Promise<RwkvReply[]> {
  const failures: RwkvReply[] = prompts.map(() => ({ text: "", finishReason: null, ok: false }));
  let lastError = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const deadline = AbortSignal.timeout(options.timeoutMs);
      const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

      const response = await fetch(rwkvCompletionsUrl(cfg.baseURL), {
        method: "POST",
        redirect: "error",
        signal,
        headers,
        body: JSON.stringify({
          model: cfg.model,
          prompt: prompts,
          temperature: 0,
          max_tokens: options.maxTokens,
          // Additive penalties keep the 13B worker from falling into repetitive
          // HTML loops during greedy decoding (multiplicative repetition_penalty is rejected).
          presence_penalty: cfg.presencePenalty,
          frequency_penalty: cfg.frequencyPenalty,
          stream: Boolean(options.onDelta),
        }),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        lastError = `RWKV HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ""}`;
        if (response.status === 429 || response.status >= 500) {
          await delay(600 * (attempt + 1));
          continue;
        }
        break;
      }

      const data = (response.headers.get("content-type")?.includes("event-stream")
        ? await readChoices(response, prompts.length, options.onDelta)
        : await response.json()) as {
        choices?: Array<{ index?: number; text?: string; finish_reason?: string | null }>;
        error?: { message?: string };
      };
      if (!Array.isArray(data.choices) || data.choices.length === 0) {
        lastError = `RWKV returned no choices${data.error?.message ? `: ${data.error.message}` : ""}`;
        break;
      }

      const batch: RwkvReply[] = prompts.map((_, index) => ({
        text: "",
        finishReason: null,
        ok: false,
        error: "missing choice for prompt index",
      }));
      for (const choice of data.choices) {
        const index = choice.index;
        if (typeof index !== "number" || index < 0 || index >= prompts.length) continue;
        const text = typeof choice.text === "string" ? choice.text.trim() : "";
        if (!text) {
          batch[index] = { text: "", finishReason: choice.finish_reason ?? null, ok: false, error: "empty completion" };
          continue;
        }
        batch[index] = { text, finishReason: choice.finish_reason ?? null, ok: true };
      }
      return batch;
    } catch (error) {
      if (options.signal?.aborted) {
        lastError = "aborted";
        break;
      }
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt === 0) await delay(600);
    }
  }

  return failures.map((reply) => ({ ...reply, error: lastError || "RWKV request failed" }));
}

/** Strip markdown fences and surrounding prose from an HTML fragment. */
export function cleanHtmlFragment(raw: string): string {
  let text = raw.trim();
  const fenced = text.match(/```(?:html)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) text = fenced[1].trim();

  const bodyMatch = text.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch?.[1]) return bodyMatch[1].trim();

  text = text
    .replace(/<!doctype[^>]*>/i, "")
    .replace(/<\/?html[^>]*>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/i, "")
    .trim();

  // Drop leading/trailing prose lines that are not HTML (e.g. "以下是HTML：").
  const firstTag = text.search(/<[a-z][\s\S]*>/i);
  const lastTag = text.lastIndexOf(">");
  if (firstTag > 0 && lastTag > firstTag) text = text.slice(firstTag, lastTag + 1);
  return text.trim();
}

/** Parse a JSON object out of an RWKV completion; returns null when invalid. */
export function parseRwkvJson<T = unknown>(raw: string): T | null {
  let text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) text = fenced[1].trim();

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  if (!text.startsWith("{") && !text.startsWith("[")) return null;

  try {
    return JSON.parse(text) as T;
  } catch {
    // Common small-model JSON slip: trailing commas before } or ].
    try {
      return JSON.parse(text.replace(/,\s*([}\]])/g, "$1")) as T;
    } catch {
      return null;
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

async function readChoices(response: Response, count: number, emit?: RwkvCallOptions["onDelta"]) {
  const choices = Array.from({length:count}, (_,index)=>({index,text:"",finish_reason:null as string|null}));
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const {done,value} = await reader.read();
    buffer += decoder.decode(value,{stream:!done});
    const lines = buffer.split("\n");
    buffer = done ? "" : lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (raw === "[DONE]") return {choices};
      if (!raw) continue;
      for (const c of JSON.parse(raw).choices ?? []) {
        const row = choices[c.index];
        if (!row) continue;
        if (c.text) {
          row.text += c.text;
          emit?.(row.index,c.text);
        }
        if (c.finish_reason) row.finish_reason = c.finish_reason;
      }
    }
    if (done) return {choices};
  }
}
