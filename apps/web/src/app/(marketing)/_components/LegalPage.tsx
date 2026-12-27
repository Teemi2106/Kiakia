import { getMarketingAccount } from "@/lib/auth/marketing-account";
import { Header } from "./Header";
import { Footer } from "./Footer";

interface LegalContent {
  subtitle: string;
  sections: { number: number; title: string; paragraphs: string[] }[];
}

export async function LegalPage({ title, content }: { title: string; content: LegalContent }) {
  const account = await getMarketingAccount();

  return (
    <main className="flex min-h-screen flex-col bg-kk-cream">
      <Header account={account} prelaunch />
      <article className="mx-auto w-full max-w-3xl flex-1 px-4 py-16 sm:px-6">
        <p className="font-inter text-sm font-semibold uppercase tracking-wide text-[#5B403C]">KIAKIA LIMITED</p>
        <h1 className="mt-2 font-sora text-3xl font-bold text-[#1C1B1B]">{title}</h1>
        <p className="mt-2 text-sm text-[#5B403C]/80">{content.subtitle}</p>

        <nav aria-label="Contents" className="mt-8 rounded-xl border border-[#E4BEB8]/60 bg-[#FCF9F8] p-4">
          <ul className="space-y-1 text-sm text-[#5B403C]">
            {content.sections.map((section) => (
              <li key={section.number}>
                <a href={`#s${section.number}`} className="underline-offset-2 hover:underline">
                  {section.number}. {section.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-10 space-y-10">
          {content.sections.map((section) => (
            <section key={section.number} id={`s${section.number}`} className="scroll-mt-24">
              <h2 className="font-sora text-xl font-bold text-[#1C1B1B]">
                {section.number}. {section.title}
              </h2>
              <div className="mt-3 space-y-3 leading-7 text-[#5B403C]">
                {section.paragraphs.map((paragraph, index) => (
                  <p key={index} className="whitespace-pre-line">{paragraph}</p>
                ))}
              </div>
            </section>
          ))}
        </div>
      </article>
      <Footer />
    </main>
  );
}
