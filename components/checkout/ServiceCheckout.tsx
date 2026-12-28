"use client";

import "@/components/services/services.css";
import "@/components/services/shop.css";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { BadgeCheck, Check, Compass, Crown, Layers, Medal, MessagesSquare, PenLine, Plane, SlidersHorizontal, Timer, UserRound, Wallet, Zap } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import CheckBox from "@/components/CheckBox";
import Select from "@/components/Select";
import { IconAlert, IconChat, IconChevronDown, IconChevronLeft, IconPhone, IconVideo } from "@/components/icons";
import IntakeAttachments, { type Voice } from "@/components/marketplace/IntakeAttachments";
import { useFlowCaps } from "@/components/marketplace/order/useFlowCaps";
import { OptionGroups } from "@/components/marketplace/PriceOptions";
import { useMarketError } from "@/components/marketplace/useMarketError";
import ContactGuardNote, { useContactStrip } from "@/components/ui/ContactGuardNote";
import StatusNote from "@/components/ui/StatusNote";
import { Tile, type Tone } from "@/components/ui/fresh";
import { categoryArt } from "@/components/marketplace/categoryArt";
import SupportPhone from "@/components/support/SupportPhone";
import { Link, useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { findContacts } from "@/lib/contactGuard";
import { shortDateTime } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { personName } from "@/lib/labels";
import { fmtUzs } from "@/lib/money";
import { useRememberService } from "@/lib/recentServices";
import { setReturnTo } from "@/lib/returnTo";
import { getServicePassport, type BackendService } from "@/lib/services/backend";
import { getFamily, memberName, type FamilyMember } from "@/lib/services/family";
import { PAYMENT_PROVIDER_ERRORS, PRICE_OPTION_ERRORS, PURCHASE_PROVIDERS, findLostMarketPurchase, listMarketplaceOrders, marketErrorCode, purchaseAnswerLost, type MarketOrder, type MarketService, type PurchaseAttachment, type PurchaseProvider } from "@/lib/services/marketplace";
import { getPriceOptions, type PriceOptionSection } from "@/lib/services/priceOptions";
import {
  DIRECTIONS,
  checkoutSelection,
  getServicePreferences,
  quoteSelection,
  selectionBody,
  selectionProblem,
  type Channel,
  type Experience,
  type Priority,
  type SelectionQuote,
  type ServicePreferences,
  type Speed,
  type Tier,
} from "@/lib/services/serviceSelection";
import { travelIntakeReady, type TravelIntake } from "@/lib/services/serviceWorkflow";
import { refreshCheckoutProviders, useCheckoutProviders } from "@/lib/useCheckoutProviders";
import { useRegionOptions } from "@/lib/useRegions";
import { useServiceViewed } from "@/lib/useServiceViewed";

// Ordering one service (guide 2026-12-26): the case, the preferences, the
// price the backend works out for exactly those answers, then the order,
// which is paid from its own page. The client never picks a person here.
// Any change to an answer drops the reviewed price.

const NOTE_MAX = 1000;
const LANGS = ["uz", "ru", "en"] as const;
const CHANNEL_ICON: Record<Channel, typeof IconChat> = { chat: IconChat, audio: IconPhone, video: IconVideo };
const ordersHref = (id: string) => `/portal/client/marketplace-orders/${encodeURIComponent(id)}`;

const nowMs = () => Date.now();

type Problem = { text: string; fix?: "tier" | "experience" | "none" };

// The levels as they look everywhere here: a colour, a sign and rising bars.
const LEVEL: Record<string, { tone: Tone; icon: ReactNode; n: number }> = {
  trusted: { tone: "blue", icon: <BadgeCheck />, n: 1 },
  experienced: { tone: "violet", icon: <Medal />, n: 2 },
  expert: { tone: "amber", icon: <Crown />, n: 3 },
};

// A question's name with its sign; the green tick says it is answered.
function Head({ icon, tone = "blue", done, children }: { icon: ReactNode; tone?: Tone; done?: boolean; children: ReactNode }) {
  return (
    <>
      <Tile tone={tone} px={40}>{icon}</Tile>
      {children}
      {done ? <span className="sk-h__ok" aria-hidden><Check /></span> : null}
    </>
  );
}

function Choice({ type, name, on, off, onPick, title, icon, desc, tag, price, look = "", level }: { look?: string; level?: string; type: "radio" | "checkbox"; name: string; on: boolean; off?: boolean; onPick: () => void; title: ReactNode; icon?: ReactNode; desc?: string; tag?: string; price?: string }) {
  const lv = level ? LEVEL[level] : undefined;
  return (
    <label className={`svck__o${on ? " is-on" : ""}${off ? " is-off" : ""}${look ? ` ${look}` : ""}${lv ? ` sk-lv t-${lv.tone}` : ""}`}>
      <input type={type} name={name} checked={on} disabled={off} onChange={onPick} />
      {lv ? (
        <span className="sk-lv__top" aria-hidden>
          <Tile tone={lv.tone} solid={on} px={46}>{lv.icon}</Tile>
          <span className="sk-bars">{[1, 2, 3].map((n) => <i key={n} className={n > lv.n ? "o" : undefined} style={{ "--n": n } as CSSProperties} />)}</span>
        </span>
      ) : null}
      <span className="svck__on">
        {icon}
        {title}
      </span>
      {desc ? <span className="svck__od">{desc}</span> : null}
      {tag ? <span className="svck__tag">{tag}</span> : null}
      {price ? <span className="svck__op">{price}</span> : null}
    </label>
  );
}

function Err({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p className="svck__err" role="alert" id={id}>
      <IconAlert aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

export default function ServiceCheckout({ serviceId, onBack, onOpenOrder }: { serviceId: string; onBack?: () => void; onOpenOrder?: (orderId: string) => void }) {
  const t = useTranslations("svc.checkout");
  const locale = useLocale();
  const [got, setGot] = useState<{ service: BackendService; prefs: ServicePreferences } | null>(null);
  const [failed, setFailed] = useState<"" | "missing" | "error">("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    Promise.all([getServicePassport(serviceId, locale), getServicePreferences(serviceId)])
      .then(([p, prefs]) => {
        if (!alive) return;
        if (!p.service.id || !p.service.isActive) return setFailed("missing");
        setFailed("");
        setGot({ service: p.service, prefs });
      })
      .catch((e) => {
        if (!alive) return;
        logApiError("service.preferences", e);
        setFailed(e instanceof ApiError && (e.status === 404 || e.status === 422) ? "missing" : "error");
      });
    return () => {
      alive = false;
    };
  }, [serviceId, locale, tick]);

  const back = onBack ? (
    <button type="button" className="svck__back" style={{ border: 0, background: "none", font: "inherit", cursor: "pointer" }} onClick={onBack}>
      <IconChevronLeft aria-hidden="true" />
      {t("back")}
    </button>
  ) : (
    <Link href="/portal/client/services" className="svck__back">
      <IconChevronLeft aria-hidden="true" />
      {t("back")}
    </Link>
  );
  return (
    <div className="svck" data-ai-id="services.checkout">
      {back}
      {failed ? (
        <div className="svck__state">
          <StatusNote tone={failed === "missing" ? "neutral" : "err"} title={t(failed === "missing" ? "missing" : "loadError")}>
            {failed === "missing" ? t("missingText") : null}
          </StatusNote>
          {failed === "error" ? (
            <button type="button" className="btn btn--line btn--sm" style={{ justifySelf: "start" }} onClick={() => (setFailed(""), setTick((n) => n + 1))}>
              {t("retry")}
            </button>
          ) : null}
        </div>
      ) : !got ? (
        <div className="svck__g" aria-busy="true">
          <span className="sr-only" role="status">{t("loading")}</span>
          <div className="svck__form" aria-hidden="true">
            <div className="svcat__ghost" />
            <div className="svcat__ghost" />
          </div>
          <div className="svcat__ghost" aria-hidden="true" />
        </div>
      ) : (
        <Checkout key={got.service.id} service={got.service} start={got.prefs} onOpenOrder={onOpenOrder} />
      )}
    </div>
  );
}

function Checkout({ service, start, onOpenOrder }: { service: BackendService; start: ServicePreferences; onOpenOrder?: (orderId: string) => void }) {
  const t = useTranslations("svc.checkout");
  const tt = useTranslations("svc.tier");
  const tp = useTranslations("marketplace.purchase");
  const tv = useTranslations("swf.purchase");
  const locale = useLocale();
  const router = useRouter();
  const uid = useId();
  const { session } = useAuth();
  const marketErr = useMarketError();
  const caps = useFlowCaps();
  const regions = useRegionOptions();
  const pays = useCheckoutProviders();

  const [prefs, setPrefs] = useState(start);
  const [prefsBusy, setPrefsBusy] = useState(false);
  const [direction, setDirection] = useState(start.direction);
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<PurchaseAttachment[]>([]);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [dependent, setDependent] = useState("");
  const [tier, setTier] = useState<Tier | "">("");
  const [experience, setExperience] = useState<Experience>("any");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [speed, setSpeed] = useState<Speed>("today");
  const [more, setMore] = useState(false);
  const [region, setRegion] = useState("");
  const [language, setLanguage] = useState("");
  const [priorities, setPriorities] = useState<Priority[]>([]);
  const [previous, setPrevious] = useState("");
  const [optionIds, setOptionIds] = useState<string[]>([]);
  const [travel, setTravel] = useState<TravelIntake>({ required: false, region: "", acknowledged: false });
  const [payWith, setPayWith] = useState<PurchaseProvider | "">("");

  const [sections, setSections] = useState<PriceOptionSection[]>([]);
  const [optTry, setOptTry] = useState(0);
  const [children, setChildren] = useState<FamilyMember[]>([]);
  const [past, setPast] = useState<MarketOrder[]>([]);

  const [tried, setTried] = useState(false);
  const [quoted, setQuoted] = useState<{ key: string; q: SelectionQuote } | null>(null);
  const [busy, setBusy] = useState<"" | "quote" | "order">("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [moved, setMoved] = useState(false);
  const sending = useRef(false);
  const lostAt = useRef(0);
  const quoteCtl = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const priceRef = useRef<HTMLDivElement>(null);

  const strip = useContactStrip((v) => setNote(v.slice(0, NOTE_MAX)));
  const onBusy = useCallback((b: boolean) => setAttaching(b), []);
  const contacts = findContacts(note);
  useServiceViewed(service.id);
  const remembered = useMemo<MarketService>(
    () => ({ id: service.id, title: service.name, categoryId: service.categoryId ?? "", categoryTitle: service.categoryTitle ?? "", basePrice: service.price ?? 0, selectedPrice: service.price ?? 0, price: service.price ?? 0, currency: "UZS", deliveryMinutes: 0, experienceNote: "", advokatRequired: service.advokatRequired, isSponsored: false }),
    [service],
  );
  useRememberService(remembered, "", "");

  useEffect(() => {
    const c = new AbortController();
    getPriceOptions("service", service.id, c.signal)
      .then((f) => {
        const known = new Set(f.sections.flatMap((s) => s.options.map((o) => o.id)));
        setSections(f.sections);
        setOptionIds((cur) => (cur.every((id) => known.has(id)) ? cur : cur.filter((id) => known.has(id))));
      })
      .catch((e) => !isAborted(e) && setSections([]));
    return () => c.abort();
  }, [service.id, optTry]);
  // A child on the family plan, and specialists the client already worked
  // with: both only add a choice, so a failure just leaves it out.
  useEffect(() => {
    const c = new AbortController();
    getFamily(c.signal).then((f) => setChildren(f.members.filter((m) => m.relation === "child" && m.status === "approved" && m.covered && !m.phone)), () => undefined);
    listMarketplaceOrders("client", { signal: c.signal }).then((l) => setPast(l.filter((o) => (o.status === "completed" || o.status === "rated") && o.lawyerUserId)), () => undefined);
    return () => c.abort();
  }, []);

  const offered = PURCHASE_PROVIDERS.filter((p) => pays.options.some((o) => o.provider === p));
  const provider: PurchaseProvider | "" = payWith && offered.includes(payWith) ? payWith : offered.includes("click") ? "click" : (offered[0] ?? "");

  const tiers = prefs.tiers;
  const byTier = tiers.length > 0;
  const needDirection = prefs.directionRequired && !direction;
  const noneFree = byTier && !needDirection && !prefsBusy && !tiers.some((x) => x.available);
  const picked = tiers.find((x) => x.code === tier && x.available);

  const body = selectionBody({
    serviceId: service.id,
    note,
    direction,
    speed,
    channels,
    tier: picked ? picked.code : "",
    experience: byTier ? "any" : experience,
    region,
    language,
    priorities,
    previousOrderId: previous,
    dependentId: dependent,
    optionIds,
    attachments: files,
    voices: voices.map(({ fileId, seconds }) => ({ fileId, seconds })),
    travel: caps.travel ? travel : null,
    provider,
  });
  const key = JSON.stringify(body);
  const quote = quoted && quoted.key === key ? quoted.q : null;
  // The answers changed after the price was shown: said once, until re-asked.
  const stale = !!quoted && !quote && busy !== "quote";
  const [prevKey, setPrevKey] = useState(key);
  if (key !== prevKey) {
    setPrevKey(key);
    setProblem(null);
    setMoved(false);
  }

  const missing = {
    note: !note.trim(),
    direction: needDirection,
    tier: byTier && !picked && !noneFree,
    channels: !channels.length,
    travel: caps.travel && !travelIntakeReady(travel),
  };
  const blocked = Object.values(missing).some(Boolean) || contacts.length > 0 || noneFree;

  function pickDirection(v: string) {
    setDirection(v);
    setPrefsBusy(true);
    getServicePreferences(service.id, v)
      .then(setPrefs, (e) => setProblem({ text: marketErr(e, t("loadError")) }))
      .finally(() => setPrefsBusy(false));
  }
  const toggleChannel = (c: Channel) => setChannels((l) => (l.includes(c) ? l.filter((x) => x !== c) : [...l, c]));
  const togglePriority = (p: Priority) => setPriorities((l) => (l.includes(p) ? l.filter((x) => x !== p) : l.length < prefs.maxPriorities ? [...l, p] : l));

  function refuse(e: unknown) {
    if (e instanceof ApiError && e.status === 401) {
      setReturnTo(`/portal/client/services/order/${encodeURIComponent(service.id)}`);
      router.push("/login");
      return;
    }
    const p = selectionProblem(e);
    if (p.fix === "order" && p.orderId) return openOrder(p.orderId);
    if (p.fix === "tier") {
      // The level went busy between the page and the send.
      setProblem({ text: t("fix.tier"), fix: "tier" });
      setTier("");
      void getServicePreferences(service.id, direction).then(setPrefs, () => undefined);
      return;
    }
    if (p.fix === "experience") return setProblem({ text: t("fix.experience"), fix: "experience" });
    if (p.fix === "none") return setProblem({ text: t("fix.none"), fix: "none" });
    const code = marketErrorCode(e);
    if (PRICE_OPTION_ERRORS.includes(code)) setOptTry((n) => n + 1);
    if (PAYMENT_PROVIDER_ERRORS.includes(code)) {
      refreshCheckoutProviders();
      return setProblem({ text: t("fix.provider") });
    }
    if (code && t.has(`errors.${code}`)) return setProblem({ text: t(`errors.${code}`) });
    if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) return setProblem({ text: t(e.status === 0 ? "errors.offline" : "errors.server") });
    setProblem({ text: marketErr(e, t("errors.server")) });
  }

  function openOrder(id: string) {
    if (onOpenOrder) onOpenOrder(id);
    else router.push(ordersHref(id));
  }

  async function review() {
    setTried(true);
    if (attaching || busy) return;
    if (blocked) {
      requestAnimationFrame(() => {
        const el = form.current?.querySelector<HTMLElement>("[data-bad] textarea, [data-bad] input:not(:disabled), [data-bad] button");
        el?.scrollIntoView({ block: "center" });
        el?.focus({ preventScroll: true });
      });
      return;
    }
    quoteCtl.current?.abort();
    const c = new AbortController();
    quoteCtl.current = c;
    setBusy("quote");
    setProblem(null);
    try {
      const q = await quoteSelection(body, c.signal);
      setQuoted({ key, q });
      requestAnimationFrame(() => priceRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    } catch (e) {
      if (!isAborted(e)) refuse(e);
    } finally {
      setBusy("");
    }
  }

  async function order() {
    if (!quote || sending.current || attaching) return;
    sending.current = true;
    setBusy("order");
    setProblem(null);
    setMoved(false);
    const findLost = async () => {
      const hit = await findLostMarketPurchase({ serviceId: service.id, since: lostAt.current });
      return hit?.orderId ?? "";
    };
    try {
      // The last send got no answer: that order may exist already.
      if (lostAt.current) {
        const id = await findLost();
        lostAt.current = 0;
        if (id) return openOrder(id);
      }
      const r = await checkoutSelection(body, quote);
      openOrder(r.orderId);
    } catch (e) {
      if (purchaseAnswerLost(e)) {
        lostAt.current = lostAt.current || nowMs();
        const id = await findLost().catch(() => "");
        if (id) openOrder(id);
        else setProblem({ text: t("lost") });
      } else if (selectionProblem(e).fix === "requote") {
        // The price moved: the new one is shown and agreed to again.
        setQuoted(null);
        try {
          setQuoted({ key, q: await quoteSelection(body) });
          setMoved(true);
        } catch (again) {
          refuse(again);
        }
      } else refuse(e);
    } finally {
      sending.current = false;
      setBusy("");
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!quote) void review();
  };
  const money = (n: number) => t("money", { sum: fmtUzs(n) });
  const bad = (on: boolean) => (tried && on ? true : undefined);
  // The ticket: every answer given so far, with its sign.
  const chosen = [
    picked ? { k: t("sum.level"), v: tt(`${picked.code}.t`), tone: LEVEL[picked.code]?.tone ?? "blue", icon: LEVEL[picked.code]?.icon ?? <Medal /> } : null,
    direction && prefs.directionRequired ? { k: t("sum.direction"), v: t(`directions.${direction}`), tone: "teal", icon: <Compass /> } : null,
    channels.length ? { k: t("sum.contact"), v: channels.map((c) => t(`channels.${c}`)).join(", "), tone: "teal", icon: <MessagesSquare /> } : null,
    { k: t("sum.speed"), v: t(`speeds.${speed}`), tone: "slate", icon: speed === "asap" ? <Zap /> : <Timer /> },
    dependent ? { k: t("sum.for"), v: memberName(children.find((c) => c.id === dependent) ?? { firstName: "", lastName: "", middleName: "" }), tone: "violet", icon: <UserRound /> } : null,
  ].filter((x) => !!x) as { k: string; v: string; tone: Tone; icon: ReactNode }[];

  if (session && session.role !== "client")
    return (
      <div className="svck__state">
        <StatusNote tone="neutral" title={t("clientOnly")}>{t("clientOnlyText")}</StatusNote>
      </div>
    );

  return (
    <div className="svck__g">
      <form ref={form} className="svck__form" onSubmit={submit} noValidate aria-label={t("title")}>
        <section className="sk-svc">
          <i style={{ "--img": `url(${categoryArt(service.categoryTitle ? [service.categoryTitle] : [], service.name)})` } as CSSProperties} aria-hidden />
          <div>
            <h1>{service.name}</h1>
            {service.description && service.description !== service.name ? <p>{service.description}</p> : null}
          </div>
        </section>

        <fieldset className="svck__card sk" data-bad={bad(missing.note || contacts.length > 0)}>
          <legend><Head icon={<PenLine />} done={!missing.note && !contacts.length}>{t("case.title")}</Head></legend>
          <div className="svck__field">
            <label className="sr-only" htmlFor={`${uid}-note`}>{t("case.label")}</label>
            <textarea
              id={`${uid}-note`}
              className="svck__ta"
              value={note}
              maxLength={NOTE_MAX}
              placeholder={t("case.hint")}
              aria-invalid={bad(missing.note)}
              aria-describedby={tried && missing.note ? `${uid}-note-e` : undefined}
              onChange={(e) => strip.change(e.target.value, e)}
              onBlur={() => strip.blur(note)}
              data-ai-id="services.checkout.note"
              data-ai-private
            />
            <span className={`svck__cnt${note.length > NOTE_MAX * 0.8 ? " is-near" : ""}`} aria-hidden="true">{note.length}/{NOTE_MAX}</span>
          </div>
          {tried && missing.note ? <Err id={`${uid}-note-e`}>{t("case.required")}</Err> : null}
          <ContactGuardNote hits={contacts} removed={strip.removed} verifiedLine={false} peer="specialist" />
          <IntakeAttachments files={files} voices={voices} onFiles={setFiles} onVoices={setVoices} onBusy={onBusy} compact />
          {children.length ? (
            <div className="svck__field">
              <span className="svck__lb" id={`${uid}-for`}>{t("for.label")}</span>
              <Select value={dependent} onChange={setDependent} labelId={`${uid}-for`} options={[{ value: "", label: t("for.me") }, ...children.map((c) => ({ value: c.id, label: memberName(c) }))]} />
            </div>
          ) : null}
        </fieldset>

        {prefs.directionRequired ? (
          <fieldset className="svck__card sk" data-bad={bad(missing.direction)}>
            <legend><Head icon={<Compass />} tone="teal" done={!missing.direction}>{t("direction.title")}</Head></legend>
            <div className="svck__opts svck__opts--4">
              {DIRECTIONS.map((d) => (
                <Choice key={d} type="radio" name={`${uid}-dir`} on={direction === d} onPick={() => pickDirection(d)} title={t(`directions.${d}`)} />
              ))}
            </div>
            {tried && missing.direction ? <Err>{t("direction.required")}</Err> : null}
          </fieldset>
        ) : null}

        {byTier ? (
          <fieldset className="svck__card sk" data-bad={bad(missing.tier || noneFree)} aria-busy={prefsBusy}>
            <legend><Head icon={<Medal />} tone="violet" done={!!picked}>{t("level.title")}</Head></legend>
            {needDirection ? <p className="svck__hint">{t("level.first")}</p> : null}
            <div className="svck__opts svck__opts--3">
              {tiers.map((x) => (
                <Choice
                  key={x.code}
                  level={x.code}
                  type="radio"
                  name={`${uid}-tier`}
                  on={picked?.code === x.code}
                  off={!x.available || prefsBusy}
                  onPick={() => setTier(x.code)}
                  title={tt(`${x.code}.t`)}
                  desc={tt(`${x.code}.d`)}
                  tag={x.available || needDirection || prefsBusy ? undefined : t("level.busy")}
                  price={x.price > 0 ? money(x.price) : undefined}
                />
              ))}
            </div>
            {noneFree ? (
              <div style={{ marginTop: 14 }}>
                <StatusNote tone="warn" title={t("level.none")}>
                  <Link href="/portal/client/support?new=1" className="btn btn--line btn--sm">{t("operator")}</Link>
                </StatusNote>
              </div>
            ) : tried && missing.tier && !needDirection ? (
              <Err>{t("level.required")}</Err>
            ) : null}
          </fieldset>
        ) : prefs.experience.length > 1 ? (
          <fieldset className="svck__card sk">
            <legend><Head icon={<Medal />} tone="violet">{t("exp.title")}</Head></legend>
            <div className="svck__opts svck__opts--3">
              {prefs.experience.map((x) => (
                <Choice key={x} type="radio" name={`${uid}-exp`} on={experience === x} onPick={() => setExperience(x)} title={t(`exp.${x}`)} />
              ))}
            </div>
          </fieldset>
        ) : null}

        <fieldset className="svck__card sk" data-bad={bad(missing.channels)}>
          <legend><Head icon={<MessagesSquare />} tone="teal" done={!missing.channels}>{t("contact.title")}</Head></legend>
          <div className="svck__opts svck__opts--3 svck__opts--ch">
            {prefs.channels.map((c) => {
              const Icon = CHANNEL_ICON[c];
              return <Choice key={c} look="sk-ch" type="checkbox" name={`${uid}-ch-${c}`} on={channels.includes(c)} onPick={() => toggleChannel(c)} icon={<Icon aria-hidden="true" />} title={t(`channels.${c}`)} tag={channels[0] === c && channels.length > 1 ? t("contact.first") : undefined} />;
            })}
          </div>
          {tried && missing.channels ? <Err>{t("contact.required")}</Err> : null}
          <span className="sr-only" id={`${uid}-speed`}>{t("contact.speed")}</span>
          <div className="sk-speed" role="radiogroup" aria-labelledby={`${uid}-speed`}>
            {prefs.speeds.map((s) => (
              <Choice key={s} type="radio" name={`${uid}-speed`} on={speed === s} onPick={() => setSpeed(s)} icon={s === "asap" ? <Zap aria-hidden /> : <Timer aria-hidden />} title={t(`speeds.${s}`)} />
            ))}
          </div>
        </fieldset>

        <section className="svck__card sk">
          <button type="button" className="svck__more" aria-expanded={more} aria-controls={`${uid}-more`} onClick={() => setMore((v) => !v)}>
            <span>
              <Tile tone="slate" px={40}><SlidersHorizontal /></Tile>
              <b>{t("wish.title")}</b>
            </span>
            <IconChevronDown aria-hidden="true" />
          </button>
          {more ? (
            <div className="svck__extra" id={`${uid}-more`}>
              <div className="svck__two">
                <div className="svck__field">
                  <span className="svck__lb" id={`${uid}-reg`}>{t("wish.region")}</span>
                  <Select value={region} onChange={setRegion} labelId={`${uid}-reg`} options={[{ value: "", label: t("wish.any") }, ...regions]} />
                </div>
                <div className="svck__field" style={{ marginTop: 0 }}>
                  <span className="svck__lb" id={`${uid}-lang`}>{t("wish.language")}</span>
                  <Select value={language} onChange={setLanguage} labelId={`${uid}-lang`} options={[{ value: "", label: t("wish.any") }, ...LANGS.map((l) => ({ value: l, label: t(`langs.${l}`) }))]} />
                </div>
              </div>
              {prefs.priorities.length ? (
                <div role="group" aria-labelledby={`${uid}-pri`}>
                  <p className="svck__sub" id={`${uid}-pri`}>{t("wish.matters", { n: prefs.maxPriorities })}</p>
                  <ul className="svcat__areas">
                    {prefs.priorities.map((p) => (
                      <li key={p}>
                        <button type="button" className="svcat__area" aria-pressed={priorities.includes(p)} disabled={!priorities.includes(p) && priorities.length >= prefs.maxPriorities} onClick={() => togglePriority(p)}>
                          {t(`priorities.${p}`)}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {priorities.includes("results") ? <p className="svck__note" style={{ marginTop: 8 }}>{t("wish.resultsNote")}</p> : null}
                </div>
              ) : null}
              {past.length ? (
                <div className="svck__field" style={{ marginTop: 16 }}>
                  <span className="svck__lb" id={`${uid}-prev`}>{t("wish.previous")}</span>
                  <Select
                    value={previous}
                    onChange={setPrevious}
                    labelId={`${uid}-prev`}
                    options={[{ value: "", label: t("wish.noPrevious") }, ...past.map((o) => ({ value: o.id, label: o.serviceTitle || t("service"), hint: [personName(o.lawyerName), o.createdAt ? shortDateTime(o.createdAt, locale) : ""].filter(Boolean).join(" · ") }))]}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        {sections.length ? (
          <section className="svck__card sk" aria-label={t("extras")}>
            <span className="sk-h"><Head icon={<Layers />} tone="green">{t("extras")}</Head></span>
            <OptionGroups sections={sections} picked={optionIds} onToggle={(id) => setOptionIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))} />
          </section>
        ) : null}

        {caps.travel ? (
          <fieldset className="svck__card sk" data-bad={bad(missing.travel)}>
            <legend><Head icon={<Plane />} tone="amber" done={!missing.travel}>{tv("question", { role: "other" })}</Head></legend>
            <div className="svck__opts svck__opts--2" style={{ marginTop: 10 }}>
              {[false, true].map((v) => (
                <Choice key={String(v)} type="radio" name={`${uid}-trv`} on={travel.required === v} onPick={() => setTravel((x) => ({ ...x, required: v }))} title={tv(v ? "yes" : "no")} />
              ))}
            </div>
            {travel.required ? (
              <div style={{ marginTop: 14, display: "grid", gap: 12 }}>
                <div className="svck__field">
                  <span className="svck__lb" id={`${uid}-trr`}>{tv("region")}</span>
                  <Select value={travel.region} onChange={(v) => setTravel((x) => ({ ...x, region: v }))} labelId={`${uid}-trr`} placeholder={tv("regionPh")} options={regions} invalid={tried && !travel.region} />
                  {tried && !travel.region ? <Err>{tv("regionRequired")}</Err> : null}
                </div>
                <p className="svck__note">{tv("costs", { role: "other" })}</p>
                <CheckBox checked={travel.acknowledged} onChange={(on) => setTravel((x) => ({ ...x, acknowledged: on }))} invalid={tried && !travel.acknowledged}>{tv("ack")}</CheckBox>
                {tried && !travel.acknowledged ? <Err>{tv("ackRequired")}</Err> : null}
              </div>
            ) : null}
          </fieldset>
        ) : null}

        {offered.length > 1 ? (
          <fieldset className="svck__card sk">
            <legend><Head icon={<Wallet />} tone="green">{t("pay.title")}</Head></legend>
            <div className="svck__opts svck__opts--2">
              {offered.map((p) => (
                <Choice key={p} type="radio" name={`${uid}-pay`} on={provider === p} onPick={() => setPayWith(p)} title={pays.labelOf(p) || tp(`providers.${p}.name`)} desc={tp(`providers.${p}.hint`)} />
              ))}
            </div>
          </fieldset>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>

      <aside className="svck__sum sk-sum" aria-label={t("sum.title")}>
        <div className="sk-sum__h svck__tot" ref={priceRef} aria-live="polite">
          <span>{quote ? t("sum.total") : t("sum.title")}</span>
          {quote ? <b key={quote.totalPrice}>{money(quote.totalPrice)}</b> : picked && picked.price > 0 && !stale && !optionIds.length ? <b key={picked.code}>{money(picked.price)}</b> : null}
        </div>
        <dl className="sk-rows">
          {chosen.map((x) => (
            <div key={x.k}>
              <dt><Tile tone={x.tone} px={34}>{x.icon}</Tile><span className="sr-only">{x.k}</span></dt>
              <dd>{x.v}</dd>
            </div>
          ))}
        </dl>
        {moved ? <StatusNote tone="warn" title={t("moved")}>{t("movedText")}</StatusNote> : null}
        {quote && (quote.breakdown.length || quote.planDiscount) ? (
          <dl className="svck__rows svck__rows--money">
            <div>
              <dt>{t("sum.base")}</dt>
              <dd>{money(quote.basePrice)}</dd>
            </div>
            {quote.breakdown.map((l, i) => (
              <div key={`${l.id}-${i}`}>
                <dt>{l.id === "subscription_discount" && quote.planDiscount ? t("sum.planDiscount", { n: quote.planDiscount.percent }) : l.id === "specialist_tier" && picked ? t("sum.tierFee", { level: tt(`${picked.code}.t`) }) : l.id === "senior" ? t("sum.seniorFee") : l.label}</dt>
                <dd>{l.amount < 0 ? "−" : "+"}{money(Math.abs(l.amount))}</dd>
              </div>
            ))}
            {quote.planDiscount && !quote.breakdown.some((l) => l.id === "subscription_discount") ? (
              <div>
                <dt>{t("sum.planDiscount", { n: quote.planDiscount.percent })}</dt>
                <dd>−{money(quote.planDiscount.amount)}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {!quote && stale ? <p className="svck__note" role="status">{t("sum.changed")}</p> : null}
        {problem ? (
          <div className="svck__fix" role="alert">
            <StatusNote tone="err" title={problem.text} />
            {problem.fix === "experience" ? (
              <button type="button" className="btn btn--line btn--sm" onClick={() => setExperience("any")}>{t("fix.dropExperience")}</button>
            ) : problem.fix ? (
              <Link href="/portal/client/support?new=1" className="btn btn--line btn--sm">{t("operator")}</Link>
            ) : null}
          </div>
        ) : null}
        {quote ? (
          <>
            <button type="button" className="btn btn--pri btn--lg" disabled={!!busy || attaching} onClick={() => void order()} data-ai-id="services.checkout.order">
              {busy === "order" ? t("ordering") : t("order")}
            </button>
            <p className="svck__note">{t("orderNote")}</p>
          </>
        ) : (
          <button type="button" className="btn btn--pri btn--lg" disabled={!!busy || attaching || noneFree} onClick={() => void review()} data-ai-id="services.checkout.review">
            {busy === "quote" ? t("counting") : attaching ? t("uploading") : t("review")}
          </button>
        )}
        <p className="svck__note">
          {t("help")} <SupportPhone hours={false} icon={false} />
        </p>
      </aside>
    </div>
  );
}
