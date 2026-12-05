import "server-only";
import { db } from "../db";
import { eligibleProfessionals, getBookingCatalog } from "../booking";
import { findOrCreateClient } from "../clients";
import { addNote } from "../format";
import { notifyAppointment } from "../notify";
import { findConflict, getDayAvailability, lockProfessional } from "../scheduling";
import { addDays, formatDateLong, formatTime, hhmmToMinutes, isDateStr, minutesToHHMM, todayStr, toDateStr, zonedToUtc } from "../time";
import { localPhone } from "./cloud-api";

// Ações de agenda que o agente do WhatsApp pode usar. A agenda é a de um negócio do próprio
// sistema (WHATSAPP_AGENT_SHOP): as demonstrações aparecem no painel e geram aviso no celular.

/** Demonstrações futuras que o mesmo número pode ter ao mesmo tempo. */
const MAX_UPCOMING = 2;

export type Result = Record<string, unknown>;

async function agenda() {
  const slug = process.env.WHATSAPP_AGENT_SHOP;
  if (!slug) return null;
  const catalog = await getBookingCatalog(slug);
  const service = catalog?.services[0];
  if (!catalog || !service) return null;
  const professionals = eligibleProfessionals(catalog.professionals, [service.id]);
  return { shop: catalog.shop, service, professionals };
}

type Agenda = NonNullable<Awaited<ReturnType<typeof agenda>>>;

/** Informações da demonstração para o agente descrever. */
export async function meetingInfo() {
  const a = await agenda();
  if (!a) return null;
  return {
    name: a.service.name,
    durationMin: a.service.durationMin,
    description: a.service.description,
    timezone: a.shop.timezone,
    maxAdvanceDays: a.shop.maxAdvanceDays,
  };
}

const UNAVAILABLE = { erro: "A agenda de demonstrações não está configurada. Diga que o Breno vai responder pessoalmente." };

function dayLabel(dateStr: string) {
  return formatDateLong(dateStr);
}

/** Horários livres de cada profissional que faz a demonstração, juntos numa lista só. */
async function freeSlots(a: Agenda, dateStr: string, excludeAppointmentId?: string) {
  return getDayAvailability({
    shop: a.shop,
    dateStr,
    durationMin: a.service.durationMin,
    professionalIds: a.professionals.map((p) => p.id),
    publicBooking: true,
    excludeAppointmentId,
  });
}

function union(byProfessional: Record<string, number[]>) {
  return [...new Set(Object.values(byProfessional).flat())].sort((x, y) => x - y);
}

export async function listFreeSlots(args: { data?: unknown }): Promise<Result> {
  const a = await agenda();
  if (!a) return UNAVAILABLE;
  const today = todayStr(a.shop.timezone);

  if (args.data !== undefined && args.data !== "") {
    if (!isDateStr(args.data)) return { erro: "Data inválida. Use o formato AAAA-MM-DD." };
    if (args.data < today) return { erro: "Essa data já passou." };
    const slots = union(await freeSlots(a, args.data));
    return {
      data: args.data,
      dia: dayLabel(args.data),
      horarios_livres: slots.map(minutesToHHMM),
      ...(slots.length ? {} : { aviso: "Sem horários livres nesse dia. Ofereça outro dia (chame horarios_livres sem data)." }),
    };
  }

  // Sem data: os próximos dias com horário livre.
  const days: Result[] = [];
  for (let i = 0; i <= a.shop.maxAdvanceDays && days.length < 4; i++) {
    const dateStr = addDays(today, i);
    const slots = union(await freeSlots(a, dateStr));
    if (slots.length) days.push({ data: dateStr, dia: dayLabel(dateStr), horarios_livres: slots.map(minutesToHHMM) });
  }
  return days.length ? { proximos_dias: days } : { aviso: "Nenhum horário livre nos próximos dias. Diga que o Breno vai combinar pessoalmente." };
}

async function upcomingFor(a: Agenda, waId: string) {
  const client = await db.client.findUnique({ where: { shopId_phone: { shopId: a.shop.id, phone: localPhone(waId) } } });
  if (!client) return [];
  return db.appointment.findMany({
    where: { shopId: a.shop.id, clientId: client.id, status: "CONFIRMED", startAt: { gt: new Date() } },
    orderBy: { startAt: "asc" },
  });
}

function describe(a: Agenda, appointment: { startAt: Date }) {
  const dateStr = toDateStr(appointment.startAt, a.shop.timezone);
  return { data: dateStr, dia: dayLabel(dateStr), horario: formatTime(appointment.startAt, a.shop.timezone) };
}

export async function listMeetings(waId: string): Promise<Result> {
  const a = await agenda();
  if (!a) return UNAVAILABLE;
  const upcoming = await upcomingFor(a, waId);
  return { demonstracoes_marcadas: upcoming.map((item) => describe(a, item)) };
}

/** Lê "AAAA-MM-DD" + "HH:MM" e confere se é um horário livre. Devolve qual profissional atende. */
async function pickSlot(a: Agenda, date: unknown, time: unknown, opts: { excludeAppointmentId?: string; prefer?: string } = {}) {
  if (!isDateStr(date)) return { erro: "Data inválida. Use o formato AAAA-MM-DD." } as const;
  const minutes = typeof time === "string" ? hhmmToMinutes(time) : null;
  if (minutes === null) return { erro: "Horário inválido. Use o formato HH:MM." } as const;
  const byProfessional = await freeSlots(a, date, opts.excludeAppointmentId);
  const free = a.professionals.filter((p) => byProfessional[p.id]?.includes(minutes));
  const professional = free.find((p) => p.id === opts.prefer) ?? free[0];
  if (!professional) {
    const options = union(byProfessional).map(minutesToHHMM);
    if (!options.length) return { erro: "Não há horários livres nesse dia. Ofereça outro dia (chame horarios_livres sem data)." } as const;
    return { erro: "Esse horário não está livre.", horarios_livres_nesse_dia: options } as const;
  }
  const startAt = zonedToUtc(date, minutes, a.shop.timezone);
  return { professionalId: professional.id, startAt, endAt: new Date(startAt.getTime() + a.service.durationMin * 60_000) } as const;
}

const TAKEN = { erro: "Esse horário acabou de ser ocupado. Ofereça outro." };

export async function bookMeeting(waId: string, args: { data?: unknown; horario?: unknown; nome?: unknown; negocio?: unknown }): Promise<Result> {
  const a = await agenda();
  if (!a) return UNAVAILABLE;
  const name = String(args.nome ?? "").trim().slice(0, 80);
  if (name.length < 2) return { erro: "Falta o nome da pessoa. Pergunte antes de marcar." };
  const business = String(args.negocio ?? "").trim().slice(0, 120);

  const upcoming = await upcomingFor(a, waId);
  if (upcoming.length >= MAX_UPCOMING) {
    return { erro: "Esta pessoa já tem demonstrações marcadas. Ofereça remarcar uma delas.", demonstracoes_marcadas: upcoming.map((u) => describe(a, u)) };
  }

  const slot = await pickSlot(a, args.data, args.horario);
  if ("erro" in slot) return slot;

  const client = await findOrCreateClient(a.shop.id, name, localPhone(waId));
  const notes = ["Marcado pelo agente do WhatsApp.", business && `Negócio: ${business}`, client.name !== name && `Nome informado: ${name}`]
    .filter(Boolean)
    .join("\n");

  const appointment = await db.$transaction(async (tx) => {
    await lockProfessional(tx, slot.professionalId);
    if (await findConflict(tx, { professionalId: slot.professionalId, startAt: slot.startAt, endAt: slot.endAt })) return null;
    return tx.appointment.create({
      data: {
        shopId: a.shop.id,
        professionalId: slot.professionalId,
        clientId: client.id,
        startAt: slot.startAt,
        endAt: slot.endAt,
        totalCents: a.service.priceCents,
        source: "ONLINE",
        status: "CONFIRMED",
        notes,
        services: {
          create: [{ serviceId: a.service.id, name: a.service.name, durationMin: a.service.durationMin, priceCents: a.service.priceCents }],
        },
      },
    });
  });
  if (!appointment) return TAKEN;
  await notifyAppointment(appointment.id, "new");
  return { marcado: true, ...describe(a, appointment) };
}

/** Acha a demonstração da pessoa: a informada em `atual` ("AAAA-MM-DD HH:MM") ou a única marcada. */
async function findOwn(a: Agenda, waId: string, current: unknown) {
  const upcoming = await upcomingFor(a, waId);
  if (!upcoming.length) return { erro: "Esta pessoa não tem nenhuma demonstração marcada." } as const;
  const wanted = String(current ?? "").trim();
  if (wanted) {
    const match = upcoming.find((u) => {
      const d = describe(a, u);
      return `${d.data} ${d.horario}` === wanted;
    });
    if (match) return { appointment: match } as const;
  }
  if (upcoming.length === 1) return { appointment: upcoming[0] } as const;
  return { erro: "Há mais de uma demonstração marcada. Pergunte qual delas.", demonstracoes_marcadas: upcoming.map((u) => describe(a, u)) } as const;
}

function stamp(a: Agenda) {
  const now = new Date();
  return `${toDateStr(now, a.shop.timezone).split("-").reverse().join("/")} às ${formatTime(now, a.shop.timezone)}`;
}

export async function rescheduleMeeting(waId: string, args: { atual?: unknown; nova_data?: unknown; novo_horario?: unknown }): Promise<Result> {
  const a = await agenda();
  if (!a) return UNAVAILABLE;
  const found = await findOwn(a, waId, args.atual);
  if ("erro" in found) return found;
  const { appointment } = found;
  const before = describe(a, appointment);

  const slot = await pickSlot(a, args.nova_data, args.novo_horario, { excludeAppointmentId: appointment.id, prefer: appointment.professionalId });
  if ("erro" in slot) return slot;

  const updated = await db.$transaction(async (tx) => {
    await lockProfessional(tx, slot.professionalId);
    const conflict = await findConflict(tx, { ...slot, excludeAppointmentId: appointment.id });
    if (conflict) return null;
    return tx.appointment.update({
      where: { id: appointment.id },
      data: {
        professionalId: slot.professionalId,
        startAt: slot.startAt,
        endAt: slot.endAt,
        notes: addNote(appointment.notes, `Remarcado pelo WhatsApp em ${stamp(a)} (era ${before.data.split("-").reverse().join("/")} às ${before.horario}).`),
      },
    });
  });
  if (!updated) return TAKEN;
  await notifyAppointment(updated.id, "rescheduled");
  return { remarcado: true, antes: before, agora: describe(a, updated) };
}

export async function cancelMeeting(waId: string, args: { atual?: unknown }): Promise<Result> {
  const a = await agenda();
  if (!a) return UNAVAILABLE;
  const found = await findOwn(a, waId, args.atual);
  if ("erro" in found) return found;
  const { appointment } = found;
  await db.appointment.update({
    where: { id: appointment.id },
    data: { status: "CANCELED", notes: addNote(appointment.notes, `Cancelado pelo WhatsApp em ${stamp(a)}.`) },
  });
  await notifyAppointment(appointment.id, "canceled");
  return { cancelado: true, ...describe(a, appointment) };
}
