import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import AiAsk from "@/components/ai/AiAsk";
import AiExamples from "@/components/ai/AiExamples";
import AiPlay from "@/components/ai/AiPlay";
import SandRoot, { type FixedShape } from "@/components/sand/SandRoot";
import { getPathname, Link } from "@/i18n/navigation";
import "@/components/ai/aiSand.css";

type Props = { params: Promise<{ locale: string }> };

const PLAY: FixedShape[] = ["ring", "sphere", "galaxy", "vortex", "scales", "codex", "document", "segring", "handshake", "burst", "shield"];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "aiPage" });
  return { title: t("metaTitle"), description: t("metaDesc") };
}

// Each section is a scene: when it reaches the middle of the screen the sand
// behind the page becomes its shape (data-scene), changing in its own way
// (data-style), at its place (data-slot; side by default).
export default async function Page({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "aiPage" });
  const list = (key: string) => t.raw(key) as string[];

  return (
    <SandRoot word={t("play.word")}>
      <section className="aix-scene aix-hero" data-scene="ring" data-style="gather" aria-labelledby="aix-hero-t">
        <div className="aix-copy">
          <p className="aix-kick">{t("hero.kicker")}</p>
          <h1 id="aix-hero-t" className="aix-h1">
            {t("hero.title")}
          </h1>
          <p className="aix-lead">{t("hero.lead")}</p>
          <AiAsk
            action={getPathname({ href: "/chat", locale })}
            label={t("hero.label")}
            placeholder={t("hero.placeholder")}
            send={t("hero.send")}
            note={t("hero.note")}
            suggestLabel={t("hero.suggestLabel")}
            suggest={t.raw("hero.suggest") as { label: string; q: string }[]}
          />
        </div>
        <span className="aix-scroll" aria-hidden="true">
          {t("hero.scroll")}
        </span>
      </section>

      <section className="aix-scene" data-scene="codex" data-style="drift" aria-labelledby="aix-sources-t">
        <div className="aix-copy">
          <p className="aix-kick">{t("sources.kicker")}</p>
          <h2 id="aix-sources-t" className="aix-h2">
            {t("sources.title")}
          </h2>
          <p className="aix-text">{t("sources.text")}</p>
          <ul className="aix-list">
            {list("sources.items").map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="aix-scene" data-scene="vortex" data-style="vortex" aria-labelledby="aix-understand-t">
        <div className="aix-copy">
          <p className="aix-kick">{t("understand.kicker")}</p>
          <h2 id="aix-understand-t" className="aix-h2">
            {t("understand.title")}
          </h2>
          <p className="aix-text">{t("understand.text")}</p>
          <ol className="aix-steps">
            {list("understand.items").map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
        </div>
      </section>

      <section className="aix-scene" data-scene="scales" data-style="rise" aria-labelledby="aix-cite-t">
        <div className="aix-copy">
          <p className="aix-kick">{t("cite.kicker")}</p>
          <h2 id="aix-cite-t" className="aix-h2">
            {t("cite.title")}
          </h2>
          <p className="aix-text">{t("cite.text")}</p>
          <AiExamples items={t.raw("cite.examples") as { q: string; a: string }[]} qLabel={t("cite.q")} aLabel={t("cite.a")} listLabel={t("cite.listLabel")} />
        </div>
      </section>

      <section className="aix-scene" data-scene="document" data-style="drift" aria-labelledby="aix-documents-t">
        <div className="aix-copy">
          <p className="aix-kick">{t("documents.kicker")}</p>
          <h2 id="aix-documents-t" className="aix-h2">
            {t("documents.title")}
          </h2>
          <p className="aix-text">{t("documents.text")}</p>
          <ul className="aix-tags">
            {list("documents.items").map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="aix-scene" data-scene="segring" data-style="explode" aria-labelledby="aix-analysis-t">
        <div className="aix-copy">
          <p className="aix-kick">{t("analysis.kicker")}</p>
          <h2 id="aix-analysis-t" className="aix-h2">
            {t("analysis.title")}
          </h2>
          <p className="aix-text">{t("analysis.text")}</p>
          <ul className="aix-list">
            {list("analysis.items").map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="aix-scene" data-scene="handshake" data-style="rise" aria-labelledby="aix-lawyer-t">
        <div className="aix-copy">
          <p className="aix-kick">{t("lawyer.kicker")}</p>
          <h2 id="aix-lawyer-t" className="aix-h2">
            {t("lawyer.title")}
          </h2>
          <p className="aix-text">{t("lawyer.text")}</p>
          <div className="aix-btns">
            <Link href="/services" className="aix-btn aix-btn--ghost">
              {t("lawyer.cta")}
            </Link>
          </div>
        </div>
      </section>

      <section className="aix-scene" data-scene="play" data-style="ripple" aria-labelledby="aix-play-t">
        <div className="aix-copy">
          <p className="aix-kick">{t("play.kicker")}</p>
          <h2 id="aix-play-t" className="aix-h2">
            {t("play.title")}
          </h2>
          <p className="aix-text">{t("play.text")}</p>
          <AiPlay
            shapes={PLAY.map((id) => ({ id, label: t(`play.shapes.${id}`) }))}
            shapesLabel={t("play.shapesLabel")}
            label={t("play.label")}
            placeholder={t("play.placeholder")}
            submit={t("play.submit")}
            word={t("play.word")}
            hint={t("play.hint")}
            error={t("play.error")}
          />
        </div>
      </section>

      <section className="aix-scene aix-final" data-scene="burst" data-style="explode" data-slot="top" aria-labelledby="aix-final-t">
        <div className="aix-copy">
          <h2 id="aix-final-t" className="aix-h2">
            {t("final.title")}
          </h2>
          <p className="aix-text">{t("final.text")}</p>
          <div className="aix-btns">
            <Link href="/chat" className="aix-btn aix-btn--light">
              {t("final.primary")}
            </Link>
            <Link href="/subscription" className="aix-btn aix-btn--ghost">
              {t("final.secondary")}
            </Link>
          </div>
          <p className="aix-note">{t("final.note")}</p>
        </div>
      </section>
    </SandRoot>
  );
}
