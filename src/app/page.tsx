import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { NicheChoice } from "@/components/niche-choice";
import { AppMark } from "@/components/shop-mark";
import { BRAND } from "@/config/brand";
import { supportWhatsapp } from "@/lib/admin";
import { whatsappLink } from "@/lib/format";
import { appBaseUrl } from "@/lib/payments";
import "./inicio.css";

export const viewport: Viewport = { themeColor: "#02081a" };
// O endereço do site e o WhatsApp do suporte vêm das variáveis do servidor, lidas a cada acesso.
export const dynamic = "force-dynamic";

const DESCRIPTION = `${BRAND.tagline}. Agenda online, pagamento na hora de agendar e financeiro para barbearias, salões, nail designers e estética.`;

/** Prévia do link no WhatsApp: a imagem precisa de endereço completo. */
export async function generateMetadata(): Promise<Metadata> {
  const base = await appBaseUrl();
  return {
    description: DESCRIPTION,
    openGraph: { title: BRAND.name, description: DESCRIPTION, type: "website", images: [{ url: `${base}/og.png`, width: 1200, height: 630 }] },
  };
}

const FREE = "Grátis durante a fase de testes. Sem cartão.";

// Prints da demonstração (dados fictícios), tirados do próprio sistema. No celular entra um print feito no celular.
const SHOTS = {
  agenda: {
    desktop: { src: "/inicio/agenda.webp", width: 2080, height: 1440 },
    phone: { src: "/inicio/agenda-celular.webp", width: 780, height: 1206 },
    alt: "Agenda do dia com o calendário do mês e uma coluna para cada profissional",
  },
  financeiro: {
    desktop: { src: "/inicio/financeiro.webp", width: 2080, height: 1220 },
    phone: { src: "/inicio/financeiro-celular.webp", width: 780, height: 1206 },
    alt: "Financeiro da semana com o total recebido, o que falta receber e o gráfico por dia",
  },
};

function Shot({ shot, slot, first = false }: { shot: (typeof SHOTS)["agenda"]; slot: string; first?: boolean }) {
  return (
    <div className="inicio-shot" data-slot={slot} data-kind="product">
      <picture>
        <source media="(max-width: 40rem)" srcSet={shot.phone.src} width={shot.phone.width} height={shot.phone.height} />
        <img
          src={shot.desktop.src}
          width={shot.desktop.width}
          height={shot.desktop.height}
          alt={shot.alt}
          loading={first ? "eager" : "lazy"}
          fetchPriority={first ? "high" : undefined}
        />
      </picture>
    </div>
  );
}

export default function HomePage() {
  const support = supportWhatsapp();
  const supportHref = support ? whatsappLink(support, "Olá! Quero saber mais sobre o Arvan Agendamentos.") : null;

  return (
    <main data-theme="inicio" className="theme-arvan inicio flex flex-1 flex-col">
      <header className="inicio-nav">
        <div className="inicio-container inicio-nav-inner">
          <Link href="/" className="inicio-wordmark" aria-label={BRAND.name}>
            <AppMark className="h-8" /> <span className="inicio-wordmark-name">{BRAND.name}</span>
          </Link>
          <div className="inicio-nav-actions">
            <Link href="/entrar" className="inicio-link-button">
              Entrar
            </Link>
            <Link href="#comecar" className="inicio-button">
              Começar grátis
            </Link>
          </div>
        </div>
      </header>

      <div className="inicio-container">
        <section className="inicio-hero">
          <div>
            <h1>Agenda e caixa no mesmo lugar</h1>
            <p className="inicio-lead">Seu cliente agenda pelo link e você vê quanto entrou.</p>
            <div className="inicio-actions">
              <Link href="/demonstracao" className="inicio-link-button">
                Ver demonstração
              </Link>
            </div>
            <p className="inicio-note">{FREE}</p>
          </div>
          <div id="comecar" className="inicio-choice">
            <h2>O que você faz?</h2>
            <p>Escolha a sua área para começar o cadastro grátis.</p>
            <NicheChoice singleColumn />
            <p className="inicio-note">Cada área ganha cores, letras e serviços próprios no painel e na página de agendamento.</p>
          </div>
        </section>

        <section className="inicio-row inicio-row--wide">
          <div className="inicio-row-text">
            <h2>Agenda online 24h</h2>
            <p>Seu cliente escolhe o profissional, o serviço e o horário pelo link, sem precisar te chamar no WhatsApp.</p>
          </div>
          <Shot shot={SHOTS.agenda} slot="produto-1" first />
        </section>

        <section className="inicio-row inicio-row--phone">
          <div className="inicio-row-text">
            <h2>Pagamento na hora de agendar</h2>
            <p>
              Se quiser, cobre por Pix ou cartão pelo Mercado Pago na hora de agendar, e o horário só é confirmado depois do
              pagamento. O dinheiro cai direto na sua conta.
            </p>
          </div>
          <div className="inicio-shot inicio-shot--phone" data-slot="produto-2" data-kind="product">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/inicio/agendar-celular.webp"
              width={780}
              height={1100}
              alt="Página de agendamento no celular, com a escolha do profissional"
              loading="lazy"
            />
          </div>
        </section>

        <section className="inicio-row inicio-row--mirror">
          <Shot shot={SHOTS.financeiro} slot="produto-3" />
          <div className="inicio-row-text">
            <h2>Financeiro sem planilha</h2>
            <p>Veja quanto entrou por dia, semana e mês, quem já pagou e quem ainda falta pagar.</p>
          </div>
        </section>

        <section className="inicio-close">
          <div className="inicio-close-head">
            <h2>Escolha a sua área e comece grátis</h2>
            <ul className="inicio-facts">
              <li>{FREE}</li>
              <li>Pagamentos pelo Mercado Pago, direto na conta do seu negócio.</li>
              <li>Banco de dados em São Paulo.</li>
            </ul>
            <p className="inicio-close-links">
              <Link href="/entrar">Já tenho conta</Link>
              {supportHref && (
                <a href={supportHref} target="_blank" rel="noreferrer">
                  Dúvidas? Fale no WhatsApp
                </a>
              )}
            </p>
          </div>
          <NicheChoice />
        </section>

        <footer className="inicio-footer">
          <span className="inicio-wordmark">
            <AppMark className="h-6" /> {BRAND.name}
          </span>
          <nav aria-label="Rodapé">
            {supportHref && (
              <a href={supportHref} target="_blank" rel="noreferrer">
                WhatsApp
              </a>
            )}
            <Link href="/termos">Termos de uso</Link>
            <Link href="/privacidade">Privacidade</Link>
          </nav>
        </footer>
      </div>
    </main>
  );
}
