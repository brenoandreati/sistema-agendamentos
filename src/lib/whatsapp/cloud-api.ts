// API oficial do WhatsApp (Cloud API da Meta): conferir os avisos recebidos, ler e enviar mensagens.
// Sem "server-only" para as partes puras poderem ser testadas.

export type IncomingMessage =
  | { kind: "text"; id: string; from: string; name: string | null; text: string; timestamp: number }
  | { kind: "audio"; id: string; from: string; name: string | null; mediaId: string; mimeType: string; timestamp: number }
  | { kind: "other"; id: string; from: string; name: string | null; type: string; timestamp: number };

/** Mensagem que o dono mandou pelo app WhatsApp Business no mesmo número (coexistência). */
export type EchoMessage = { id: string; to: string; text: string };

type WebhookBody = {
  object?: string;
  entry?: {
    changes?: {
      field?: string;
      value?: {
        contacts?: { wa_id?: string; profile?: { name?: string } }[];
        messages?: RawMessage[];
        message_echoes?: (RawMessage & { to?: string })[];
      };
    }[];
  }[];
};

type RawMessage = {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  audio?: { id?: string; mime_type?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
};

/** Lê o aviso da Meta e devolve só o que interessa. Ignora confirmações de entrega e leitura. */
export function parseWebhook(body: unknown): { messages: IncomingMessage[]; echoes: EchoMessage[] } {
  const messages: IncomingMessage[] = [];
  const echoes: EchoMessage[] = [];
  const data = body as WebhookBody;
  if (data?.object !== "whatsapp_business_account") return { messages, echoes };

  for (const entry of data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const names = new Map((value.contacts ?? []).map((c) => [c.wa_id ?? "", c.profile?.name?.trim() || null]));

      for (const raw of value.messages ?? []) {
        if (!raw.id || !raw.from) continue;
        const base = { id: raw.id, from: onlyDigits(raw.from), name: names.get(raw.from) ?? null, timestamp: Number(raw.timestamp) || 0 };
        const text =
          raw.type === "text"
            ? raw.text?.body
            : raw.type === "button"
              ? raw.button?.text
              : raw.type === "interactive"
                ? (raw.interactive?.button_reply?.title ?? raw.interactive?.list_reply?.title)
                : undefined;
        if (text?.trim()) messages.push({ ...base, kind: "text", text: text.trim() });
        else if (raw.type === "audio" && raw.audio?.id) {
          messages.push({ ...base, kind: "audio", mediaId: raw.audio.id, mimeType: raw.audio.mime_type ?? "audio/ogg" });
        } else messages.push({ ...base, kind: "other", type: raw.type ?? "desconhecido" });
      }

      for (const raw of value.message_echoes ?? []) {
        const text = raw.text?.body?.trim();
        if (raw.id && raw.to && text) echoes.push({ id: raw.id, to: onlyDigits(raw.to), text });
      }
    }
  }
  return { messages, echoes };
}

function onlyDigits(value: string) {
  return value.replace(/\D/g, "");
}

/** Telefone como o sistema guarda (DDD + número), a partir do número do WhatsApp (55 + DDD + número). */
export function localPhone(waId: string): string {
  const digits = onlyDigits(waId);
  return /^55\d{10,11}$/.test(digits) ? digits.slice(2) : digits;
}

function hex(buffer: ArrayBuffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Confere se o aviso veio mesmo da Meta: o cabeçalho X-Hub-Signature-256 é
 * "sha256=" + HMAC-SHA256 do corpo, com a chave secreta do app.
 */
export async function verifySignature(rawBody: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const received = header.slice(7).toLowerCase();
  if (received.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  return diff === 0;
}

/** O WhatsApp usa *negrito* e _itálico_; tira a marcação de Markdown que a IA às vezes usa. */
export function toWhatsappText(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1: $2")
    .trim();
}

/** Divide textos longos (o WhatsApp aceita até 4096 caracteres por mensagem). */
export function splitMessage(text: string, max = 4000): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf(" ", max);
    if (cut < max / 2) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

type CloudConfig = { token: string; phoneNumberId: string; apiBase: string };

export function cloudConfig(): CloudConfig | null {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) return null;
  const version = process.env.WHATSAPP_API_VERSION || "v23.0";
  const base = process.env.WHATSAPP_API_BASE || "https://graph.facebook.com";
  return { token, phoneNumberId, apiBase: `${base}/${version}` };
}

async function graph(config: CloudConfig, path: string, body: unknown) {
  const response = await fetch(`${config.apiBase}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`WhatsApp respondeu ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response.json();
}

export async function sendText(config: CloudConfig, to: string, text: string) {
  for (const part of splitMessage(text)) {
    await graph(config, `${config.phoneNumberId}/messages`, {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { body: part, preview_url: true },
    });
  }
}

/** Marca como lida e mostra "digitando..." enquanto o agente pensa. */
export async function markReadAndTyping(config: CloudConfig, messageId: string) {
  await graph(config, `${config.phoneNumberId}/messages`, {
    messaging_product: "whatsapp",
    status: "read",
    message_id: messageId,
    typing_indicator: { type: "text" },
  }).catch((error) => console.error("Falha ao marcar como lida", error));
}

/** Baixa um áudio recebido. Devolve null se for grande demais (mais de ~5 MB). */
export async function downloadMedia(config: CloudConfig, mediaId: string): Promise<{ data: string; mimeType: string } | null> {
  const auth = { Authorization: `Bearer ${config.token}` };
  const info = await fetch(`${config.apiBase}/${mediaId}`, { headers: auth });
  if (!info.ok) throw new Error(`WhatsApp não achou o arquivo (${info.status})`);
  const { url, mime_type, file_size } = (await info.json()) as { url: string; mime_type: string; file_size?: number };
  if (file_size && file_size > 5_000_000) return null;
  const file = await fetch(url, { headers: auth });
  if (!file.ok) throw new Error(`Falha ao baixar o arquivo (${file.status})`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 5_000_000) return null;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { data: btoa(binary), mimeType: mime_type.split(";")[0] };
}
