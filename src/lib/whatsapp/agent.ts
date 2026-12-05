import "server-only";
import { Prisma } from "@prisma/client";
import { AGENT_KNOWLEDGE, AGENT_PERSONA } from "@/config/whatsapp-agent";
import { db } from "../db";
import { withinLimit } from "../rate-limit";
import { formatDateLong, formatTime, todayStr } from "../time";
import { cloudConfig, downloadMedia, markReadAndTyping, sendText, toWhatsappText, type EchoMessage, type IncomingMessage } from "./cloud-api";
import { buildHistory, generate, geminiConfigured, textOf, type Content, type FunctionDeclaration, type Part } from "./gemini";
import { bookMeeting, cancelMeeting, listFreeSlots, listMeetings, meetingInfo, rescheduleMeeting, type Result } from "./meetings";

/** Quando o Breno responde pelo app, o agente fica quieto nessa conversa por este tempo. */
const HUMAN_PAUSE_HOURS = 12;
/** Espera um pouco antes de responder: quem manda várias mensagens seguidas recebe uma resposta só. */
const DEBOUNCE_MS = 2500;
/** Quantas mensagens anteriores o agente lê para entender a conversa. */
const HISTORY = 30;
const MAX_TOOL_ROUNDS = 6;

const FALLBACK = "Recebi sua mensagem! Tive um probleminha para responder agora, mas o Breno vai te responder por aqui. 🙏";
const NOT_TEXT = "Por aqui eu consigo entender mensagens de texto e áudio. Pode me escrever, por favor?";

const TOOLS: FunctionDeclaration[] = [
  {
    name: "horarios_livres",
    description: "Horários livres para a demonstração. Sem data, mostra os próximos dias com horário livre.",
    parameters: { type: "OBJECT", properties: { data: { type: "STRING", description: "Dia no formato AAAA-MM-DD (opcional)" } } },
  },
  {
    name: "marcar_demonstracao",
    description: "Marca a demonstração. Use só depois que a pessoa confirmar o dia e o horário e disser o nome.",
    parameters: {
      type: "OBJECT",
      properties: {
        data: { type: "STRING", description: "AAAA-MM-DD" },
        horario: { type: "STRING", description: "HH:MM" },
        nome: { type: "STRING", description: "Nome da pessoa" },
        negocio: { type: "STRING", description: "Nome ou tipo do negócio da pessoa, se ela disse" },
      },
      required: ["data", "horario", "nome"],
    },
  },
  {
    name: "minhas_demonstracoes",
    description: "Lista as demonstrações já marcadas por esta pessoa (este número de WhatsApp).",
  },
  {
    name: "remarcar_demonstracao",
    description: "Muda o dia ou o horário de uma demonstração desta pessoa. Confirme o novo horário com ela antes.",
    parameters: {
      type: "OBJECT",
      properties: {
        atual: { type: "STRING", description: "Demonstração a mudar, 'AAAA-MM-DD HH:MM'. Pode ficar vazio se ela tem só uma." },
        nova_data: { type: "STRING", description: "AAAA-MM-DD" },
        novo_horario: { type: "STRING", description: "HH:MM" },
      },
      required: ["nova_data", "novo_horario"],
    },
  },
  {
    name: "cancelar_demonstracao",
    description: "Cancela uma demonstração desta pessoa. Confirme com ela antes de cancelar.",
    parameters: {
      type: "OBJECT",
      properties: { atual: { type: "STRING", description: "Demonstração a cancelar, 'AAAA-MM-DD HH:MM'. Pode ficar vazio se ela tem só uma." } },
    },
  },
];

async function runTool(waId: string, name: string, args: Record<string, unknown>): Promise<Result> {
  try {
    switch (name) {
      case "horarios_livres":
        return await listFreeSlots(args);
      case "marcar_demonstracao":
        return await bookMeeting(waId, args);
      case "minhas_demonstracoes":
        return await listMeetings(waId);
      case "remarcar_demonstracao":
        return await rescheduleMeeting(waId, args);
      case "cancelar_demonstracao":
        return await cancelMeeting(waId, args);
      default:
        return { erro: "Ferramenta desconhecida." };
    }
  } catch (error) {
    console.error(`Ferramenta ${name} falhou`, error);
    return { erro: "Falha interna. Peça desculpas e diga que o Breno vai responder." };
  }
}

async function systemPrompt(contactName: string | null) {
  const info = await meetingInfo();
  const tz = info?.timezone ?? "America/Sao_Paulo";
  const now = new Date();
  const today = todayStr(tz, now);
  const appUrl = (process.env.APP_URL || "").replace(/\/$/, "");
  const meeting = info
    ? [
        `A demonstração: "${info.name}", ${info.durationMin} minutos, marcada com até ${info.maxAdvanceDays} dias de antecedência.`,
        info.description ? `Como funciona: ${info.description}` : "Se perguntarem como será a conversa, diga que o Breno combina os detalhes por aqui.",
      ].join("\n")
    : "A agenda de demonstrações ainda não está disponível: diga que o Breno vai combinar o horário pessoalmente.";

  return [
    AGENT_PERSONA,
    AGENT_KNOWLEDGE.replaceAll("{APP_URL}", appUrl),
    meeting,
    `Agora: ${formatDateLong(today)} de ${today.slice(0, 4)} (${today}), ${formatTime(now, tz)} no horário de Brasília.`,
    contactName ? `Nome no perfil do WhatsApp da pessoa: ${contactName} (confirme o nome antes de marcar).` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Gera a resposta, usando as ferramentas de agenda quando o modelo pedir. */
async function reply(waId: string, contactName: string | null, history: Content[]): Promise<string> {
  const system = await systemPrompt(contactName);
  const contents = [...history];
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const answer = await generate({ system, contents, tools: TOOLS });
    if (!answer) return "";
    const calls = answer.parts.filter((p): p is Extract<Part, { functionCall: unknown }> => "functionCall" in p);
    if (!calls.length) return textOf(answer);
    // Devolve a resposta do modelo como veio (inclui as assinaturas que o Gemini exige) e o resultado de cada ferramenta.
    contents.push(answer);
    const results: Part[] = [];
    for (const { functionCall } of calls) {
      const result = await runTool(waId, functionCall.name, functionCall.args ?? {});
      results.push({ functionResponse: { name: functionCall.name, response: { result }, ...(functionCall.id ? { id: functionCall.id } : {}) } });
    }
    contents.push({ role: "user", parts: results });
  }
  return "";
}

async function transcribe(mediaId: string): Promise<string | null> {
  const config = cloudConfig();
  if (!config) return null;
  const media = await downloadMedia(config, mediaId);
  if (!media) return null;
  const answer = await generate({
    system: "Transcreva o áudio em português do Brasil, palavra por palavra. Responda só com a transcrição.",
    contents: [{ role: "user", parts: [{ inlineData: media }, { text: "Transcreva este áudio." }] }],
    maxOutputTokens: 1500,
  });
  return textOf(answer) || null;
}

async function conversationFor(waId: string, name: string | null) {
  return db.whatsappConversation.upsert({
    where: { waId },
    update: name ? { name } : {},
    create: { waId, name },
  });
}

/** Grava a mensagem. Devolve null se ela já foi recebida antes (a Meta às vezes reenvia). */
async function store(conversationId: string, author: "CONTACT" | "AGENT" | "HUMAN", text: string, waMessageId?: string) {
  try {
    return await db.whatsappMessage.create({ data: { conversationId, author, text, waMessageId } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}

/** Mensagem recebida de alguém. */
export async function handleIncoming(message: IncomingMessage) {
  const config = cloudConfig();
  if (!config) return console.error("WhatsApp: faltam WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID.");

  // Mensagens muito antigas (ex.: reenviadas depois de horas fora do ar) não recebem resposta automática.
  const stale = message.timestamp && Date.now() / 1000 - message.timestamp > 6 * 3600;
  const conversation = await conversationFor(message.from, message.name);

  let text: string | null = message.kind === "text" ? message.text : null;
  if (message.kind === "audio" && geminiConfigured()) {
    await markReadAndTyping(config, message.id);
    text = await transcribe(message.mediaId).catch((error) => {
      console.error("Falha ao transcrever áudio", error);
      return null;
    });
    if (text) text = `[áudio] ${text}`;
  }
  const saved = await store(conversation.id, "CONTACT", text ?? `[${message.kind === "other" ? message.type : "áudio"} sem texto]`, message.id);
  if (!saved || stale) return;
  if (conversation.pausedUntil && conversation.pausedUntil > new Date()) return;

  const allowed =
    (await withinLimit(`wa:contact:${message.from}`, 30, 3600)) && (await withinLimit("wa:global", 1000, 86_400));
  if (!allowed) return console.warn("WhatsApp: limite de mensagens atingido", message.from);

  if (!text) {
    await sendText(config, message.from, NOT_TEXT);
    await store(conversation.id, "AGENT", NOT_TEXT);
    return;
  }

  await markReadAndTyping(config, message.id);
  await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS));
  // Se chegou outra mensagem da pessoa nesse meio tempo, a resposta sai junto com a dela.
  const latest = await db.whatsappMessage.findFirst({
    where: { conversationId: conversation.id, author: "CONTACT" },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (latest?.id !== saved.id) return;

  const recent = await db.whatsappMessage.findMany({
    where: { conversationId: conversation.id, createdAt: { gt: new Date(Date.now() - 14 * 86_400_000) } },
    orderBy: { createdAt: "desc" },
    take: HISTORY,
  });
  const history = buildHistory(recent.reverse());

  let answer = "";
  if (geminiConfigured()) {
    answer = await reply(message.from, conversation.name, history).catch((error) => {
      console.error("Falha ao gerar resposta", error);
      return "";
    });
  } else console.error("WhatsApp: falta GEMINI_API_KEY.");
  answer = toWhatsappText(answer) || FALLBACK;

  // O Breno pode ter assumido a conversa enquanto a IA pensava.
  const fresh = await db.whatsappConversation.findUnique({ where: { id: conversation.id }, select: { pausedUntil: true } });
  if (fresh?.pausedUntil && fresh.pausedUntil > new Date()) return;

  await sendText(config, message.from, answer);
  await store(conversation.id, "AGENT", answer);
}

/** O Breno respondeu pelo próprio app: guarda no histórico e pausa o agente nessa conversa. */
export async function handleEcho(echo: EchoMessage) {
  const conversation = await conversationFor(echo.to, null);
  const saved = await store(conversation.id, "HUMAN", echo.text, echo.id);
  if (!saved) return;
  await db.whatsappConversation.update({
    where: { id: conversation.id },
    data: { pausedUntil: new Date(Date.now() + HUMAN_PAUSE_HOURS * 3600_000) },
  });
}
