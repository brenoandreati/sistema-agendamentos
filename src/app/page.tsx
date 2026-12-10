import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { NicheChoice } from "@/components/niche-choice";
import { AppMark } from "@/components/shop-mark";
import { BRAND } from "@/config/brand";
import "./inicio.css";

export const viewport: Viewport = { themeColor: "#02081a" };

export const metadata: Metadata = {
  openGraph: {
    title: BRAND.name,
    description: `${BRAND.tagline}. Agenda online, pagamento na hora de agendar e financeiro para barbearias, salões, nail designers e estética.`,
    type: "website",
  },
};

// Prints da demonstração (dados fictícios), tirados do próprio sistema.
const ROWS = [
  {
    title: "Agenda online 24h",
    text: "Seu cliente escolhe o profissional, o serviço e o horário pelo link, sem precisar te chamar no WhatsApp.",
    image: { src: "/inicio/agenda.webp", width: 2080, height: 1440, alt: "Agenda do dia com o calendário do mês e uma coluna para cada profissional" },
  },
  {
    title: "Pagamento na hora de agendar",
    text: "Pix ou cartão pelo Mercado Pago. O horário só é confirmado depois do pagamento, e as faltas diminuem.",
    image: { src: "/inicio/agendar-celular.webp", width: 780, height: 1100, alt: "Página de agendamento no celular, com a escolha do profissional" },
    phone: true,
  },
  {
    title: "Financeiro sem planilha",
    text: "Veja quanto entrou por dia, semana e mês, quem já pagou e quem ainda falta pagar.",
    image: { src: "/inicio/financeiro.webp", width: 2080, height: 1220, alt: "Financeiro do mês com o total recebido, o que falta receber e o gráfico por dia" },
  },
];

export default function HomePage() {
  return (
    <main data-theme="inicio" className="theme-arvan inicio flex flex-1 flex-col">
      <div className="inicio-container">
        <header className="inicio-nav">
          <Link href="/" className="inicio-wordmark">
            <AppMark className="h-8" /> {BRAND.name}
          </Link>
          <div className="inicio-nav-actions">
            <Link href="/entrar" className="inicio-link-button">
              Entrar
            </Link>
            <Link href="#comecar" className="inicio-button">
              Começar grátis
            </Link>
          </div>
        </header>

        <section className="inicio-hero">
          <div>
            <h1>Agenda e caixa no mesmo lugar</h1>
            <p className="inicio-lead">{BRAND.tagline}.</p>
            <div className="inicio-hero-actions">
              <Link href="#comecar" className="inicio-button">
                Começar grátis
              </Link>
              <Link href="/entrar" className="inicio-link-button">
                Já tenho conta
              </Link>
            </div>
          </div>
          <div id="comecar" className="inicio-choice">
            <h2>O que você faz?</h2>
            <p>Escolha a sua área para começar o cadastro grátis.</p>
            <NicheChoice singleColumn />
          </div>
        </section>

        {ROWS.map((row, i) => (
          <section key={row.title} className={i === 0 ? "inicio-row inicio-row--lead" : "inicio-row"}>
            <div>
              <h2>{row.title}</h2>
              <p>{row.text}</p>
            </div>
            <div className={row.phone ? "inicio-shot inicio-shot--phone" : "inicio-shot"} data-slot={`produto-${i + 1}`} data-kind="product">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={row.image.src} width={row.image.width} height={row.image.height} alt={row.image.alt} loading="lazy" />
            </div>
          </section>
        ))}

        <section className="inicio-close">
          <h2>Escolha a sua área e comece grátis</h2>
          <div className="inicio-close-actions">
            <Link href="#comecar" className="inicio-button">
              Começar grátis
            </Link>
            <Link href="/entrar" className="inicio-link-button">
              Já tenho conta
            </Link>
          </div>
        </section>

        <footer className="inicio-footer">
          <span className="inicio-wordmark">
            <AppMark className="h-6" /> {BRAND.name}
          </span>
          <nav aria-label="Rodapé">
            <Link href="/termos">Termos de uso</Link>
            <Link href="/privacidade">Privacidade</Link>
          </nav>
        </footer>
      </div>
    </main>
  );
}
