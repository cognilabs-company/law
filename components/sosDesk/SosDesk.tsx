"use client";

import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import DeskFrame, { DeskNote, DeskSkeleton, DeskTag } from "@/components/deskFrame/DeskFrame";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { errDetail, isAborted, isForbidden, parseServerTime } from "@/lib/http";
import { notify } from "@/lib/toast";
import {
  advanceSos,
  claimSos,
  DIRECTIONS,
  getCandidates,
  getSos,
  offerLawyer,
  PROVIDERS,
  requestPayment,
  respondOffer,
  setDirection,
  type Candidate,
  type Direction,
  type Provider,
  type SosItem,
  type SosSpace,
} from "./api";
import "./sosDesk.css";

const POLL_MS = 10_000;

const STATUS: Record<string, string> = {
  operator_ringing: "Operator qo'ng'irog'i",
  operator_pending: "Operator kutilmoqda",
  operator_connected: "Operator ulangan",
  ready_for_assignment: "Advokat tayinlashga tayyor",
  lawyer_offered: "Advokatga taklif yuborilgan",
  assigned: "Advokat tayinlangan",
  on_the_way: "Yo'lda",
  arrived: "Yetib kelgan",
  completed: "Yakunlangan",
};
const DIRECTION: Record<Direction, string> = {
  civil: "Fuqarolik",
  economic: "Iqtisodiy",
  administrative: "Ma'muriy",
  criminal: "Jinoyat",
};
const PAYMENT: Record<string, string> = { paid: "To'langan", pending: "To'lov kutilmoqda", unpaid: "To'lanmagan", failed: "To'lov amalga oshmadi" };
const NEXT: Record<string, { to: string; label: string }> = {
  assigned: { to: "on_the_way", label: "Yo'lga chiqdim" },
  on_the_way: { to: "arrived", label: "Yetib keldim" },
  arrived: { to: "completed", label: "Yakunlash" },
};
const PROVIDER_LABEL: Record<Provider, string> = { click: "Click", atmos: "Atmos" };

const fail = (e: unknown, fallback: string): string => {
  if (isForbidden(e)) return "Bu amal uchun ruxsat yo'q.";
  return errDetail(e) || fallback;
};
const dirLabel = (d: string): string => (d in DIRECTION ? DIRECTION[d as Direction] : d);

function when(at: string, locale: string): string {
  const t = parseServerTime(at);
  if (!Number.isFinite(t)) return "";
  try {
    return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(t));
  } catch {
    return "";
  }
}

type Load = { status: "loading" } | { status: "ready" } | { status: "forbidden" } | { status: "error" };

export default function SosDesk({ space }: { space: SosSpace }): ReactElement {
  const { session } = useAuth();
  const me = session?.id ?? "";
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [items, setItems] = useState<SosItem[]>([]);
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [rev, setRev] = useState(0);
  const [stale, setStale] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(
    async (silent: boolean) => {
      try {
        const d = await getSos(space);
        if (!alive.current) return;
        setItems(d.items);
        setSpecialties(d.specialties);
        setRev((n) => n + 1);
        setStale(false);
        setLoad({ status: "ready" });
      } catch (e) {
        if (!alive.current || isAborted(e)) return;
        if (isForbidden(e)) setLoad({ status: "forbidden" });
        else if (silent) setStale(true);
        else setLoad({ status: "error" });
      }
    },
    [space],
  );

  useEffect(() => {
    alive.current = true;
    const first = window.setTimeout(() => void refresh(false), 0);
    const poll = window.setInterval(() => {
      if (!document.hidden) void refresh(true);
    }, POLL_MS);
    return () => {
      alive.current = false;
      window.clearTimeout(first);
      window.clearInterval(poll);
    };
  }, [refresh]);

  const title = space === "crm" ? "SOS navbati" : "SOS chaqiruvlari";
  const lead =
    space === "crm"
      ? "Kelayotgan SOS murojaatlarini qabul qiling, yo'nalishni belgilang va advokat taklif qiling."
      : "Sizga yuborilgan takliflar va faol chaqiruvlar.";

  const [picked, setPicked] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const current = items.find((i) => i.id === picked) ?? items[0] ?? null;
  const locale = typeof navigator !== "undefined" ? navigator.language : "uz";

  return (
    <DeskFrame
      title={title}
      lead={lead}
      back={{ href: `/workspace/${space}`, label: space === "crm" ? "Ish maydoni" : "Mutaxassis maydoni" }}
      className="so"
      wide
      busy={load.status === "loading"}
      actions={
        <button type="button" className="df-btn" onClick={() => void refresh(true)}>
          <RefreshCw size={16} aria-hidden="true" />
          Yangilash
        </button>
      }
    >
      {space === "pro" && load.status === "ready" && (
        <DeskNote action={<Link className="df-btn" href="/workspace/pro/attendance">Maslahatlarni ochish</Link>}>
          Tergov yoki sud bo‘yicha taklifni qabul qilgach, mijoz bilan maslahatni shu bo‘limda boshlang.
        </DeskNote>
      )}
      {stale && load.status === "ready" ? <DeskNote tone="warn">Ro'yxatni yangilab bo'lmadi. Ko'rsatilayotgan ma'lumot eskirgan bo'lishi mumkin.</DeskNote> : null}
      {load.status === "loading" ? <DeskSkeleton rows={3} /> : null}
      {load.status === "forbidden" ? <DeskNote tone="bad">Bu bo'limga kirish uchun ruxsatingiz yo'q.</DeskNote> : null}
      {load.status === "error" ? (
        <DeskNote
          tone="bad"
          action={
            <button type="button" className="df-btn df-btn--sm" onClick={() => void refresh(false)}>
              Qayta urinish
            </button>
          }
        >
          SOS ro'yxatini yuklab bo'lmadi.
        </DeskNote>
      ) : null}
      {load.status === "ready" && items.length === 0 ? <p className="df-empty">Hozircha faol SOS murojaatlari yo'q.</p> : null}
      {load.status === "ready" && current ? (
        <div className="df-split" data-open={mobileOpen}>
          <nav className="df-split__list" aria-label="SOS murojaatlari">
            <ul className="df-rows">
              {items.map((it) => (
                <li key={it.id}>
                  <button
                    type="button"
                    className="df-rowbtn"
                    aria-current={it.id === current.id}
                    onClick={() => {
                      setPicked(it.id);
                      setMobileOpen(true);
                    }}
                  >
                    <b>{it.title || it.category || "SOS murojaati"}</b>
                    <span className="so-rowmeta">
                      <DeskTag tone={it.status === "completed" ? "ok" : it.status.startsWith("operator") ? "warn" : "info"}>{STATUS[it.status] ?? it.status}</DeskTag>
                      <small>{when(it.createdAt, locale)}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <section className="df-split__view" aria-label="Tanlangan murojaat">
            <button type="button" className="df-btn df-btn--quiet df-btn--sm df-split__back" onClick={() => setMobileOpen(false)}>
              <ArrowLeft size={16} aria-hidden="true" />
              Ro'yxatga qaytish
            </button>
            <SosCard key={current.id} item={current} space={space} me={me} specialties={specialties} rev={rev} onChanged={() => void refresh(true)} />
          </section>
        </div>
      ) : null}
    </DeskFrame>
  );
}

function SosCard({
  item,
  space,
  me,
  specialties,
  rev,
  onChanged,
}: {
  item: SosItem;
  space: SosSpace;
  me: string;
  specialties: string[];
  rev: number;
  onChanged: () => void;
}): ReactElement {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [direction, setDir] = useState<Direction | "">("");
  const [specialty, setSpecialty] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [provider, setProvider] = useState<Provider>("click");
  const [confirm, setConfirm] = useState(false);
  const [dest, setDest] = useState("");
  const locale = typeof navigator !== "undefined" ? navigator.language : "uz";

  const run = async (key: string, fn: () => Promise<unknown>, ok: string, fallback: string): Promise<boolean> => {
    setBusy(key);
    setError("");
    try {
      await fn();
      notify.success(ok);
      onChanged();
      return true;
    } catch (e) {
      const msg = fail(e, fallback);
      setError(msg);
      notify.error(msg, { error: e });
      return false;
    } finally {
      setBusy("");
    }
  };

  const st = item.status;
  const owned = !!me && item.operatorUserId === me;
  const mine = !!me && item.sellerUserId === me;
  const isDocument = item.category === "urgent_document";
  const unclaimed = !item.operatorUserId && (isDocument || st === "operator_ringing" || st === "operator_pending");
  const canDirection = space === "crm" && owned && st === "operator_connected" && item.paymentStatus !== "paid";
  const paid = item.paymentStatus === "paid";
  const canOffer = space === "crm" && owned && paid && (st === "operator_connected" || st === "ready_for_assignment");
  const dirValue = direction || (item.direction as Direction | "");
  const amountNum = Number(amount);
  const saved = !!item.direction && dirValue === item.direction && (specialty ?? item.specialty) === item.specialty;
  const amountOk = saved && amountNum <= 2147483647 && /^\d+$/.test(amount) && amountNum > 0 && Number.isSafeInteger(amountNum);
  const next = NEXT[st];

  return (
    <article className="so-case">
      <div className="so-case__top">
        <DeskTag tone="info">{STATUS[st] ?? st}</DeskTag>
        {item.paymentStatus ? <DeskTag tone={paid ? "ok" : "warn"}>{PAYMENT[item.paymentStatus] ?? item.paymentStatus}</DeskTag> : null}
        <time className="so-time">{when(item.createdAt, locale)}</time>
      </div>
      <h2>{item.title || item.category || "SOS murojaati"}</h2>
      {item.description ? <p className="so-desc">{item.description}</p> : null}
      <dl className="df-dl">
        {item.category ? <><dt>Toifa</dt><dd>{isDocument ? "Shoshilinch hujjat" : item.category === "urgent_attendance" ? "Tergov yoki sudda ishtirok" : item.category}</dd></> : null}
        {item.region ? <><dt>Hudud</dt><dd>{item.region}</dd></> : null}
        {item.direction ? <><dt>Yo'nalish</dt><dd>{dirLabel(item.direction)}</dd></> : null}
        {item.specialty ? <><dt>Mutaxassislik</dt><dd>{item.specialty}</dd></> : null}
        {item.destination ? <><dt>Manzil</dt><dd>{item.destination}</dd></> : null}
      </dl>

      {space === "crm" && unclaimed ? (
        <div className="so-actions">
          <button
            type="button"
            className="df-btn df-btn--pri"
            disabled={!!busy}
            onClick={() => void run("claim", () => claimSos(item.id), isDocument ? "Murojaat sizga biriktirildi." : "Qo'ng'iroq boshlandi.", "SOS'ni qabul qilib bo'lmadi.")}
          >
            {busy === "claim" ? "Kuting…" : isDocument ? "Nazoratga olish" : "Qabul qilish va bepul qo'ng'iroq"}
          </button>
        </div>
      ) : null}

      {canDirection ? (
        <section className="so-step" aria-label="Yo'nalish va to'lov">
          <div className="so-row">
            <label>
              <span>Yo'nalish</span>
              <select value={dirValue} onChange={(e) => setDir(e.target.value as Direction | "")}>
                <option value="">Tanlang</option>
                {DIRECTIONS.map((d) => (
                  <option key={d} value={d}>
                    {DIRECTION[d]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Mutaxassislik (ixtiyoriy)</span>
              <select value={specialty ?? item.specialty} onChange={(e) => setSpecialty(e.target.value)}>
                <option value="">Belgilanmagan</option>
                {specialties.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="df-btn"
              disabled={!dirValue || !!busy}
              onClick={() =>
                void run(
                  "dir",
                  () => setDirection(item.id, dirValue as Direction, (specialty ?? item.specialty) || undefined),
                  "Yo'nalish saqlandi.",
                  "Yo'nalishni saqlab bo'lmadi.",
                )
              }
            >
              {busy === "dir" ? "Saqlanmoqda…" : "Yo'nalishni saqlash"}
            </button>
          </div>

          {!paid ? (
            <div className="so-row">
              <label>
                <span>Summa (so'm)</span>
                <input
                  inputMode="numeric"
                  value={amount}
                  placeholder="Masalan, 150000"
                  onChange={(e) => {
                    setAmount(e.target.value.replace(/\D/g, ""));
                    setConfirm(false);
                  }}
                />
              </label>
              <label>
                <span>To'lov tizimi</span>
                <select
                  value={provider}
                  onChange={(e) => {
                    setProvider(e.target.value as Provider);
                    setConfirm(false);
                  }}
                >
                  {PROVIDERS.map((p) => (
                    <option key={p} value={p}>
                      {PROVIDER_LABEL[p]}
                    </option>
                  ))}
                </select>
              </label>
              {!saved && <p>Avval yo‘nalishni saqlang.</p>}
              {!confirm ? (
                <button type="button" className="df-btn" disabled={!amountOk || !!busy} onClick={() => setConfirm(true)}>
                  To'lov so'rovi
                </button>
              ) : null}
            </div>
          ) : null}
          {confirm && !paid ? (
            <div className="so-confirm" role="group" aria-label="To'lovni tasdiqlash">
              <p>
                Mijozga <strong>{new Intl.NumberFormat("uz").format(amountNum)} so'm</strong> miqdorida {PROVIDER_LABEL[provider]} orqali to'lov so'rovi yuboriladi. Davom etasizmi?
              </p>
              <div className="so-actions">
                <button
                  type="button"
                  className="df-btn df-btn--pri"
                  disabled={!amountOk || !!busy}
                  onClick={async () => {
                    if (await run("pay", () => requestPayment(item.id, amountNum, provider), "To'lov so'rovi yuborildi.", "To'lov so'rovini yuborib bo'lmadi.")) setConfirm(false);
                  }}
                >
                  {busy === "pay" ? "Yuborilmoqda…" : "Tasdiqlash va yuborish"}
                </button>
                <button type="button" className="df-btn" disabled={!!busy} onClick={() => setConfirm(false)}>
                  Bekor qilish
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {canOffer ? <Candidates id={item.id} rev={rev} busy={busy} run={run} /> : null}

      {space === "pro" && mine && st === "lawyer_offered" ? <Offer item={item} busy={busy} run={run} /> : null}

      {space === "pro" && mine && next ? (
        <div className="so-step">
          <label>
            <span>Manzil (mijoz aytgan, ixtiyoriy)</span>
            <input value={dest || item.destination} onChange={(e) => setDest(e.target.value)} maxLength={300} />
          </label>
          <div className="so-actions">
            <button
              type="button"
              className="df-btn df-btn--pri"
              disabled={!!busy}
              onClick={() =>
                void run("adv", () => advanceSos(item.id, next.to, (dest || item.destination).trim() || undefined), "Holat yangilandi.", "Holatni yangilab bo'lmadi.")
              }
            >
              {busy === "adv" ? "Saqlanmoqda…" : next.label}
            </button>
          </div>
        </div>
      ) : null}

      {error ? <DeskNote tone="bad">{error}</DeskNote> : null}
    </article>
  );
}

type Run = (key: string, fn: () => Promise<unknown>, ok: string, fallback: string) => Promise<boolean>;

function Candidates({ id, rev, busy, run }: { id: string; rev: number; busy: string; run: Run }): ReactElement {
  const [list, setList] = useState<Candidate[] | null>(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState("");

  useEffect(() => {
    const ac = new AbortController();
    getCandidates(id, ac.signal)
      .then((l) => {
        setList(l);
        setErr("");
      })
      .catch((e) => {
        if (!isAborted(e)) setErr(fail(e, "Nomzodlar ro'yxatini yuklab bo'lmadi."));
      });
    return () => ac.abort();
  }, [id, rev]);

  return (
    <section className="so-step" aria-label="Advokat taklif qilish">
      <h3>Mos mutaxassislar</h3>
      {err ? <DeskNote tone="bad">{err}</DeskNote> : null}
      {list === null && !err ? <p className="so-empty">Yuklanmoqda…</p> : null}
      {list && list.length === 0 ? <p className="so-empty">Bu yo'nalish bo'yicha mos mutaxassis topilmadi.</p> : null}
      <ul className="so-cands">
        {(list ?? []).map((c) => (
          <li key={c.userId}>
            <div>
              <strong>{c.name}</strong>
              <span className="so-sub">
                {c.internal ? "Ichki xodim" : "Mutaxassis"} · {c.distanceKm === null ? "masofa noma'lum" : `${c.distanceKm.toFixed(1)} km`}
              </span>
            </div>
            <button
              type="button"
              className="df-btn"
              disabled={!!busy}
              onClick={() => {
                setPick(c.userId);
                void run("offer", () => offerLawyer(id, c.userId), `${c.name}ga taklif yuborildi.`, "Taklifni yuborib bo'lmadi.");
              }}
            >
              {busy === "offer" && pick === c.userId ? "Yuborilmoqda…" : "Taklif qilish"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Offer({ item, busy, run }: { item: SosItem; busy: string; run: Run }): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const end = parseServerTime(item.deadlineAt);
  const left = Number.isFinite(end) ? Math.max(0, Math.ceil((end - now) / 1000)) : null;
  const expired = left === 0;
  const clock = left === null ? "—" : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <section className="so-step so-offer" aria-label="Taklif">
      <p>
        Sizga ushbu chaqiruv taklif qilindi. Javob berish uchun qolgan vaqt:{" "}
        <strong className={`so-clock${left !== null && left <= 10 ? " so-clock--low" : ""}`} role="timer">
          {clock}
        </strong>
      </p>
      {expired ? <DeskNote tone="warn">Javob muddati tugadi.</DeskNote> : null}
      <div className="so-actions">
        <button
          type="button"
          className="df-btn df-btn--pri"
          disabled={!!busy || expired}
          onClick={() => void run("accept", () => respondOffer(item.id, "accept"), "Taklif qabul qilindi.", "Taklifni qabul qilib bo'lmadi.")}
        >
          {busy === "accept" ? "Yuborilmoqda…" : "Qabul qilish"}
        </button>
        <button
          type="button"
          className="df-btn"
          disabled={!!busy || expired}
          onClick={() => void run("reject", () => respondOffer(item.id, "reject"), "Taklif rad etildi.", "Taklifni rad etib bo'lmadi.")}
        >
          {busy === "reject" ? "Yuborilmoqda…" : "Rad etish"}
        </button>
      </div>
    </section>
  );
}
