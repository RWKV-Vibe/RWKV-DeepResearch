/**
 * DeepSeek Main Agent Client.
 *
 * DeepSeek acts as the main agent / orchestrator brain of SlidePilot:
 * requirement analysis, outline planning, visual style locking, single-page
 * revision, and rescue of pages that RWKV workers failed to produce.
 *
 * Config (environment variables, see repository .env.example):
 *   DEEPSEEK_BASE_URL  — OpenAI-compatible endpoint, default https://api-mi250-3.rwkvos.com/v1
 *   DEEPSEEK_API_KEY   — API key (never hardcoded here)
 *   DEEPSEEK_MODEL     — model name, default deepseek-v41-flash
 *   DEEPSEEK_MAX_TOKENS — max output tokens (default 4096)
 *   DEEPSEEK_TEMPERATURE — sampling temperature (default 0.4)
 *   DEEPSEEK_TIMEOUT_MS — per-request timeout (default 180000)
 */

import OpenAI from "openai";

export interface MainAgentConfig {
  baseURL: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
}

const DEFAULT_BASE_URL = "https://api-mi250-3.rwkvos.com/v1";
const DEFAULT_MODEL = "deepseek-v41-flash";

export function loadConfig(): MainAgentConfig {
  const baseURL = normalizeBaseURL(
    process.env.DEEPSEEK_BASE_URL ||
      process.env.LLM_BASE_URL ||
      DEFAULT_BASE_URL,
  );
  const apiKey = process.env.DEEPSEEK_API_KEY || process.env.LLM_API_KEY || "";
  const model = process.env.DEEPSEEK_MODEL || process.env.LLM_MODEL || DEFAULT_MODEL;
  const maxTokens = Number(process.env.DEEPSEEK_MAX_TOKENS) || 4096;
  const temperature = Number(process.env.DEEPSEEK_TEMPERATURE) || 0.4;
  const timeoutMs = Number(process.env.DEEPSEEK_TIMEOUT_MS) || 180000;

  return { baseURL, apiKey, model, maxTokens, temperature, timeoutMs };
}

function normalizeBaseURL(baseURL: string): string {
  const trimmed = baseURL.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\/[^/]+$/.test(trimmed)) return `${trimmed}/v1`;
  return trimmed;
}

export function isConfigured(): boolean {
  const cfg = loadConfig();
  return Boolean(cfg.baseURL && cfg.apiKey && cfg.model);
}

export function engineLabel(): string {
  const cfg = loadConfig();
  return `DeepSeek(${cfg.model})`;
}

let _client: OpenAI | null = null;
let _clientKey = "";

export function getClient(): OpenAI {
  const cfg = loadConfig();
  if (!cfg.baseURL || !cfg.apiKey) {
    throw new Error(
      "DeepSeek main agent is not configured. Set DEEPSEEK_BASE_URL / DEEPSEEK_API_KEY / DEEPSEEK_MODEL in .env.local.",
    );
  }
  const key = `${cfg.baseURL}|${cfg.apiKey}`;
  if (!_client || _clientKey !== key) {
    _client = new OpenAI({
      baseURL: cfg.baseURL,
      apiKey: cfg.apiKey,
      timeout: cfg.timeoutMs,
      maxRetries: 2,
    });
    _clientKey = key;
  }
  return _client;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export async function chat(
  messages: ChatMessage[],
  options?: { json?: boolean; maxTokens?: number; temperature?: number; onDelta?:(text:string)=>void },
): Promise<string> {
  const cfg = loadConfig();
  const client = getClient();
  const baseRequest = {
    model: cfg.model,
    messages,
    max_tokens: options?.maxTokens ?? cfg.maxTokens,
    temperature: options?.temperature ?? cfg.temperature,
  };

  if (options?.onDelta) {
    // Stream public answer tokens, without a lengthy reasoning preamble.
    const request = { ...baseRequest, stream: true as const, reasoning_effort: "none" as const };
    const stream = await client.chat.completions.create(request).catch(error=>{
      if(error?.status!==400 && error?.status!==422) throw error;
      return client.chat.completions.create({...baseRequest,stream:true});
    });
    let text = "";
    for await (const chunk of stream) {
      const part = chunk.choices[0]?.delta.content;
      if (part) { text += part; options.onDelta(part); }
    }
    if (!text.trim()) throw new Error("DeepSeek returned empty content");
    return text;
  }
  let response;
  try {
    response = await client.chat.completions.create({
      ...baseRequest,
      ...(options?.json ? { response_format: { type: "json_object" as const } } : {}),
    });
  } catch (error) {
    // Some OpenAI-compatible gateways reject response_format; retry as plain chat.
    if (options?.json && isResponseFormatError(error)) {
      response = await client.chat.completions.create(baseRequest);
    } else {
      throw error;
    }
  }

  const content = response.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error(
      "DeepSeek response did not include choices[0].message.content. Check DEEPSEEK_BASE_URL includes the OpenAI-compatible /v1 path.",
    );
  }
  return content;
}

export async function chatJSON<T = unknown>(
  messages: ChatMessage[],
  options?: { maxTokens?: number; temperature?: number; onDelta?:(text:string)=>void },
): Promise<T> {
  const raw = await chat(messages, { json: true, ...options });
  try {
    return JSON.parse(extractJSON(raw)) as T;
  } catch (firstError) {
    // One repair round: ask the main agent to fix its own malformed JSON.
    const repaired = await chat(
      [
        ...messages,
        { role: "assistant", content: raw.slice(0, 6000) },
        {
          role: "user",
          content:
            "上一次输出不是合法 JSON。请只重新输出严格合法的 JSON，不要解释、不要 markdown 代码块，字段与之前要求完全一致。",
        },
      ],
      { json: true, ...options },
    );
    try {
      return JSON.parse(extractJSON(repaired)) as T;
    } catch {
      throw firstError;
    }
  }
}

export function extractJSON(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const text = fenced?.[1]?.trim() || trimmed;

  if (text.startsWith("{") || text.startsWith("[")) return text;

  const firstObject = text.indexOf("{");
  const lastObject = text.lastIndexOf("}");
  if (firstObject >= 0 && lastObject > firstObject) {
    return text.slice(firstObject, lastObject + 1);
  }

  const firstArray = text.indexOf("[");
  const lastArray = text.lastIndexOf("]");
  if (firstArray >= 0 && lastArray > firstArray) {
    return text.slice(firstArray, lastArray + 1);
  }

  throw new Error(`DeepSeek response was not valid JSON: ${trimmed.slice(0, 160)}`);
}

function isResponseFormatError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /response_format|json_object|guided/i.test(message);
}
