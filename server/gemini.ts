// Google Gemini, for testing on its free tier. The same prompt, format and checks as Claude; see ai.ts.
// On the free tier Google may use what is sent to improve its products and people may read it, so use it with the practice forms only.

export class GeminiError extends Error {
  constructor(public status: number) {
    super(`Gemini answered ${status}`);
    this.name = 'GeminiError';
  }
}

export interface GeminiReply {
  /** The reply as parsed JSON, not checked yet. Null when it was cut off, declined or not JSON. */
  data: unknown;
  usage: { input_tokens: number; output_tokens: number };
}

/** One question, one JSON answer. The model is given no tools, no search and no earlier conversation. */
export async function askGemini(model: string, system: string, text: string, schema: object): Promise<GeminiReply> {
  const base = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com';
  const res = await fetch(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    // The key goes in a header, never in the address, so it cannot end up in a log.
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 16000 },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new GeminiError(res.status);
  const body = (await res.json()) as {
    candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
  const u = body.usageMetadata ?? {};
  const usage = { input_tokens: u.promptTokenCount ?? 0, output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
  const best = body.candidates?.[0];
  if (best?.finishReason !== 'STOP') return { data: null, usage };
  try {
    return { data: JSON.parse((best.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('')), usage };
  } catch {
    return { data: null, usage };
  }
}
