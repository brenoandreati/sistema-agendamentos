import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { localPhone, parseWebhook, splitMessage, toWhatsappText, verifySignature } from "./cloud-api";
import { buildHistory } from "./gemini";

const webhook = (value: unknown) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value }] }] });

test("assinatura da Meta: aceita a certa e recusa a errada", async () => {
  const body = JSON.stringify(webhook({ messages: [] }));
  const good = "sha256=" + createHmac("sha256", "segredo").update(body).digest("hex");
  assert.equal(await verifySignature(body, good, "segredo"), true);
  assert.equal(await verifySignature(body, good, "outro"), false);
  assert.equal(await verifySignature(body + " ", good, "segredo"), false);
  assert.equal(await verifySignature(body, null, "segredo"), false);
  assert.equal(await verifySignature(body, good, ""), false);
});

test("lê texto, botão, áudio e outros tipos, com o nome do perfil", () => {
  const { messages, echoes } = parseWebhook(
    webhook({
      contacts: [{ wa_id: "5511987654321", profile: { name: "Ana" } }],
      messages: [
        { id: "m1", from: "5511987654321", timestamp: "100", type: "text", text: { body: " Oi! " } },
        { id: "m2", from: "5511987654321", type: "button", button: { text: "Quero" } },
        { id: "m3", from: "5511987654321", type: "audio", audio: { id: "a1", mime_type: "audio/ogg; codecs=opus" } },
        { id: "m4", from: "5511987654321", type: "image" },
        { from: "5511987654321", type: "text", text: { body: "sem id" } },
      ],
    }),
  );
  assert.deepEqual(messages[0], { kind: "text", id: "m1", from: "5511987654321", name: "Ana", text: "Oi!", timestamp: 100 });
  assert.equal(messages[1].kind === "text" && messages[1].text, "Quero");
  assert.equal(messages[2].kind === "audio" && messages[2].mediaId, "a1");
  assert.equal(messages[3].kind === "other" && messages[3].type, "image");
  assert.equal(messages.length, 4);
  assert.equal(echoes.length, 0);
});

test("ignora confirmações de leitura e avisos de outros produtos", () => {
  assert.deepEqual(parseWebhook(webhook({ statuses: [{ id: "x", status: "read" }] })), { messages: [], echoes: [] });
  assert.deepEqual(parseWebhook({ object: "page", entry: [] }), { messages: [], echoes: [] });
  assert.deepEqual(parseWebhook(null), { messages: [], echoes: [] });
});

test("lê as respostas que o dono manda pelo app (coexistência)", () => {
  const { echoes } = parseWebhook(
    webhook({ message_echoes: [{ id: "e1", from: "5511900000000", to: "5511987654321", type: "text", text: { body: "Oi, aqui é o Breno" } }] }),
  );
  assert.deepEqual(echoes, [{ id: "e1", to: "5511987654321", text: "Oi, aqui é o Breno" }]);
});

test("telefone local a partir do número do WhatsApp", () => {
  assert.equal(localPhone("5511987654321"), "11987654321");
  assert.equal(localPhone("551187654321"), "1187654321");
  assert.equal(localPhone("14155550123"), "14155550123");
});

test("formatação para o WhatsApp e mensagens longas", () => {
  assert.equal(toWhatsappText("## Título\n**forte** e [site](https://a.com)"), "Título\n*forte* e site: https://a.com");
  const parts = splitMessage("palavra ".repeat(1500), 4000);
  assert.ok(parts.length === 3 && parts.every((p) => p.length <= 4000));
  assert.deepEqual(splitMessage("curta"), ["curta"]);
});

test("histórico começa pela pessoa e junta mensagens seguidas", () => {
  const history = buildHistory([
    { author: "AGENT", text: "olá" },
    { author: "CONTACT", text: "oi" },
    { author: "CONTACT", text: "tudo bem?" },
    { author: "HUMAN", text: "tudo" },
    { author: "AGENT", text: "posso ajudar?" },
  ]);
  assert.equal(history.length, 2);
  assert.deepEqual(history[0], { role: "user", parts: [{ text: "oi" }, { text: "tudo bem?" }] });
  assert.equal(history[1].role, "model");
  assert.match(JSON.stringify(history[1].parts[0]), /próprio Breno/);
});
