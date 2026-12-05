// Chamada ao Gemini (Google) pela API REST, sem biblioteca extra (o pacote do Cloudflare tem limite de tamanho).

export type Part =
  | { text: string; thought?: boolean; thoughtSignature?: string }
  | { inlineData: { mimeType: string; data: string } }
  | { functionCall: { name: string; args?: Record<string, unknown>; id?: string }; thoughtSignature?: string }
  | { functionResponse: { name: string; response: Record<string, unknown>; id?: string } };

export type Content = { role: "user" | "model"; parts: Part[] };

export type FunctionDeclaration = {
  name: string;
  description: string;
  parameters?: { type: "OBJECT"; properties: Record<string, { type: string; description: string }>; required?: string[] };
};

type Request = {
  system: string;
  contents: Content[];
  tools?: FunctionDeclaration[];
  maxOutputTokens?: number;
};

export function geminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

export async function generate({ system, contents, tools, maxOutputTokens = 1024 }: Request): Promise<Content | null> {
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const base = process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com";
  const response = await fetch(`${base}/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      ...(tools?.length ? { tools: [{ functionDeclarations: tools }] } : {}),
      generationConfig: { temperature: 0.4, maxOutputTokens },
    }),
  });
  if (!response.ok) throw new Error(`Gemini respondeu ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const data = (await response.json()) as { candidates?: { content?: Content }[] };
  const content = data.candidates?.[0]?.content;
  return content?.parts?.length ? { role: "model", parts: content.parts } : null;
}

/** Texto final da resposta, sem os "pensamentos" do modelo. */
export function textOf(content: Content | null): string {
  if (!content) return "";
  return content.parts
    .map((p) => ("text" in p && !p.thought ? p.text : ""))
    .join("")
    .trim();
}

/**
 * Histórico no formato do Gemini: começa sempre pela pessoa e junta mensagens seguidas do mesmo lado.
 */
export function buildHistory(messages: { author: "CONTACT" | "AGENT" | "HUMAN"; text: string }[]): Content[] {
  const contents: Content[] = [];
  for (const message of messages) {
    const role = message.author === "CONTACT" ? "user" : "model";
    const text = message.author === "HUMAN" ? `[Resposta escrita pelo próprio Breno] ${message.text}` : message.text;
    const last = contents.at(-1);
    if (last?.role === role) last.parts.push({ text });
    else contents.push({ role, parts: [{ text }] });
  }
  while (contents[0]?.role === "model") contents.shift();
  return contents;
}
