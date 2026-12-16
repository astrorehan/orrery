// The optional LLM: any OpenAI-compatible chat endpoint. The project uses
// Muse Ember 1.1 on Meta's Model API. Without ORRERY_LLM_KEY nothing is ever
// called. Muse Ember is a reasoning model: its thinking counts against
// max_tokens, so callers leave room for it and ask for little of it
// (ORRERY_LLM_EFFORT, default "minimal"; set it to "" for endpoints that
// reject reasoning_effort).

export interface LlmConfig {
  url: string;
  model: string;
  key: string;
  effort?: string;
}

export function llmConfig(): LlmConfig | undefined {
  const key = process.env.ORRERY_LLM_KEY;
  if (!key) return undefined;
  return {
    key,
    url: process.env.ORRERY_LLM_URL ?? "https://api.meta.ai/v1/chat/completions",
    model: process.env.ORRERY_LLM_MODEL ?? "muse-ember-1.1",
    effort: process.env.ORRERY_LLM_EFFORT ?? "minimal",
  };
}

/** One chat completion; returns the first choice's message. */
export async function chat(cfg: LlmConfig, body: Record<string, unknown>, timeoutMs = 30_000): Promise<ChatMessage> {
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({ model: cfg.model, ...(cfg.effort ? { reasoning_effort: cfg.effort } : {}), ...body }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const out = (await res.json()) as { choices?: { message?: ChatMessage }[] };
  const msg = out.choices?.[0]?.message;
  if (!msg) throw new Error("LLM returned no message");
  return msg;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
