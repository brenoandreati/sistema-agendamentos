import { after, NextResponse, type NextRequest } from "next/server";
import { parseWebhook, verifySignature } from "@/lib/whatsapp/cloud-api";
import { handleEcho, handleIncoming } from "@/lib/whatsapp/agent";

/**
 * Endereço que a Meta chama para confirmar o webhook do WhatsApp (uma vez, ao configurar).
 * Responde o "challenge" só se o token conferir com WHATSAPP_VERIFY_TOKEN.
 */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (expected && query.get("hub.mode") === "subscribe" && query.get("hub.verify_token") === expected) {
    return new NextResponse(query.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

/** Mensagens novas. Responde logo para a Meta e processa depois, para ela não reenviar. */
export async function POST(request: NextRequest) {
  const raw = await request.text();
  const valid = await verifySignature(raw, request.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET ?? "");
  if (!valid) return new NextResponse("Forbidden", { status: 403 });

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const { messages, echoes } = parseWebhook(body);
  if (messages.length || echoes.length) {
    after(async () => {
      for (const echo of echoes) await handleEcho(echo).catch((error) => console.error("WhatsApp: falha ao guardar resposta do dono", error));
      await Promise.all(messages.map((message) => handleIncoming(message).catch((error) => console.error("WhatsApp: falha ao responder", error))));
    });
  }
  return NextResponse.json({ ok: true });
}
