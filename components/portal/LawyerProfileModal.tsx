"use client";

import "./sosIntake1920.css";
import { useEffect, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { UserX } from "lucide-react";
import VerifiedBadge from "../VerifiedBadge";
import { langLabel } from "@/components/marketplace/bits";
import { LEGAL_SERVICES, legalServiceLabel, type CatalogLocale } from "@/lib/legalServices";
import {
  getLawyerById,
  getLawyerPrivateChat,
  demoPrivateChat,
  type BackendLawyer,
} from "@/lib/services/backend";
import { ApiError, errDetail, isDemoUnavailable, isProviderUnavailable } from "@/lib/http";
import { evalBusinessHours, responseDeadline, deadlineLabel } from "@/lib/businessHours";
import { DEFAULT_BUSINESS_HOURS, getBusinessHours, type BusinessHours } from "@/lib/services/backend";
import { isDemoCheckout, type PaymentIntent } from "@/lib/services/checkout";
import { CheckoutIntent } from "./OrderMilestones";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { track } from "@/lib/productAnalytics";
import { initials, humanizeSlug } from "@/lib/lawyers";
import { fmtUzs } from "@/lib/money";
import Modal from "@/components/admin/Modal";
import { Skeleton } from "./DataState";
import { regionLabel } from "@/lib/labels";
import { fmtRating } from "@/lib/date";
import { goToPaymentPage } from "@/lib/services/paymentProviders";

const som = (n: number) => (n ? fmtUzs(n) : "—");

// A specialization slug in the reader's language, never an English slug in
// the Uzbek page: the area names (enums.areas), then the practice-area catalog
// (lib/legalServices: "family-divorce", "realestate-lease-contract"), then the
// area or catalog category a compound slug starts with ("labor-disputes" ->
// "labor", "civil-cases" -> "civil").
const CATALOG_KEYS = new Set(LEGAL_SERVICES.flatMap((c) => [c.key, ...c.services.map((s) => s.key)]));
// enums.areas keys written in camelCase ("realEstate"), matched without case.
const CAMEL_AREAS = ["realEstate"];
type AreaT = { has: (key: string) => boolean; (key: string): string };
export function specName(te: AreaT, value: string, locale: string): string {
  const k = value.trim().toLowerCase();
  if (!k) return value;
  const loc: CatalogLocale = locale === "ru" || locale === "en" ? locale : "uz";
  const area = (x: string) => {
    const key = CAMEL_AREAS.find((a) => a.toLowerCase() === x) ?? x;
    return te.has(`areas.${key}`) ? te(`areas.${key}`) : "";
  };
  const head = k.split(/[-_]/)[0];
  return (
    area(k) ||
    (CATALOG_KEYS.has(k) ? legalServiceLabel(k, loc) : "") ||
    area(head) ||
    (CATALOG_KEYS.has(head) ? legalServiceLabel(head, loc) : "") ||
    humanizeSlug(value)
  );
}

// Read-only advocate/lawyer profile shown from the matches list (and reusable
// elsewhere). No single-lawyer GET on the backend, so getLawyerById resolves
// the profile from the directory list by user id.
export default function LawyerProfileModal({
  userId,
  open,
  onClose,
}: {
  userId: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("portal.client.lawyerProfile");
  const te = useTranslations("enums");
  const tm = useTranslations("marketplace");
  const tx = useTranslations("lxSos");
  const ta = useTranslations("common.a11y");
  const tcommon = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const { session } = useAuth();
  const [data, setData] = useState<BackendLawyer | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "done">("loading");
  const [busy, setBusy] = useState(false);
  const [chooseErr, setChooseErr] = useState<string | null>(null);
  const [hours, setHours] = useState<BusinessHours>(DEFAULT_BUSINESS_HOURS);
  useEffect(() => {
    if (!session) return;
    let alive = true;
    getBusinessHours().then((h) => { if (alive) setHours(h); }).catch(() => {});
    return () => { alive = false; };
  }, [session]);
  const [hoursNote, setHoursNote] = useState<string | null>(null);
  useEffect(() => {
    if (open && userId) track("lawyer_viewed", { properties: { lawyer_id: userId, surface: "modal" } });
  }, [open, userId]);
  const orderHref = () => `/portal/client/services?lawyer=${encodeURIComponent(data?.userId ?? "")}&name=${encodeURIComponent(data?.name ?? "")}`;
  function chooseOrder() {
    if (!data?.userId) return;
    if (!session) { router.push("/login"); return; }
    const now = Date.now();
    if (!evalBusinessHours(hours, now).workingTime && !hoursNote) {
      const when = deadlineLabel(responseDeadline(hours, now, 30), now, { today: t("today"), tomorrow: t("tomorrow") });
      setHoursNote(t("afterHours", { when }));
      return;
    }
    onClose();
    router.push(orderHref());
  }
  const [intent, setIntent] = useState<PaymentIntent | null>(null);

  // Back to loading whenever a profile is (re)opened (during render, not in the effect).
  const reqKey = open && userId ? userId : null;
  const [prevReqKey, setPrevReqKey] = useState(reqKey);
  if (reqKey !== prevReqKey) {
    setPrevReqKey(reqKey);
    if (reqKey) {
      setStatus("loading");
      setData(null);
      setIntent(null);
    }
  }

  useEffect(() => {
    if (!open || !userId) return;
    let alive = true;
    getLawyerById(userId)
      .then((l) => {
        if (!alive) return;
        setData(l);
        setStatus(l ? "done" : "error");
      })
      .catch(() => alive && setStatus("error"));
    return () => {
      alive = false;
    };
  }, [open, userId]);

  // Back from the checkout page may restore this page from the bfcache with the
  // button still busy (it stays busy while the browser navigates away).
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Same "choose" flow as the directory: reuse an existing private chat or pay
  // for one, then jump into the chat room.
  async function choose() {
    if (!data?.userId || busy) return;
    if (!session) {
      router.push("/login");
      return;
    }
    setBusy(true);
    setChooseErr(null);
    let leaving = false; // stay busy while the browser opens the checkout
    try {
      const existing = await getLawyerPrivateChat(data.userId);
      if (existing) {
        router.push(`/portal/chat/${existing.id}`);
        return;
      }
      if (!isDemoCheckout()) {
        // 2026-11-21 contract §0.3: no checkout of its own for a private chat
        // (POST /payments answers 403 to a client); it opens with a paid order.
        setChooseErr(tcommon("privateChatViaOrder"));
        return;
      }
      const r = await demoPrivateChat({ lawyer_user_id: data.userId });
      if (r.chatRoomId) router.push(`/portal/chat/${r.chatRoomId}`);
      // Real checkout: same-tab navigation (a popup after an await is blocked).
      else if (r.paymentUrl) {
        leaving = true;
        goToPaymentPage(r.paymentUrl, r.paymentId);
      }
    } catch (e) {
      const demoClosed = e instanceof ApiError && e.status === 400 && /demo/i.test(e.detail || "");
      setChooseErr(isProviderUnavailable(e) || isDemoUnavailable(e) || demoClosed ? tcommon("paymentUnavailable") : errDetail(e) || t("notFound"));
    } finally {
      if (!leaving) setBusy(false);
    }
  }

  const kind = data && data.sellerType.toLowerCase().includes("advokat") ? "advocate" : "lawyer";
  const areaLabel = (s: string) => specName(te, s, locale);
  const langs = data ? [...new Set(data.languages.map((l) => langLabel(tm, l)))] : [];

  // The dashboard's specialist card in a dialog: the navy initials circle, the
  // name on its own line, the role as a grey chip with the green "Tasdiqlangan"
  // check beside it (VerifiedBadge, drawn as .cx-ok in sosIntake1920.css), chip
  // tiles for the numbers, .cx-tag chips with translated labels.
  return (
    <Modal open={open} onClose={onClose} title={t("title")}>
      {status === "loading" ? (
        <Skeleton rows={4} />
      ) : status === "error" || !data ? (
        <div className="cx-empty sosi-lp sosi-lp--none">
          <span className="cx-empty__ic"><UserX /></span>
          <b>{t("notFound")}</b>
          <p>{tx("lp.notFoundText")}</p>
          <button className="btn btn--line btn--sm" type="button" onClick={onClose}>{ta("close")}</button>
        </div>
      ) : (
        <div className="lprof sosi-lp">
          <div className="lprof__head">
            <div className="lprof__av sosi-lp__av">{initials(data.name || "—")}</div>
            <div className="lprof__id">
              <div className="lprof__n">{data.name || "—"}</div>
              <div className="lprof__tags sosi-lp__role">
                <span className={`advcard__kind advcard__kind--${kind} cx-tag`}>{t(`kind.${kind}`)}</span>
                {data.verified ? <VerifiedBadge name={data.name} subtitle={t(`kind.${kind}`)} text={data.badgeLabel} /> : <span className="lprof__vf lprof__vf--un">{t("unverified")}</span>}
                {data.publicId ? <span className="lprof__pid">{data.publicId}</span> : null}
              </div>
            </div>
          </div>

          <div className="lprof__stats">
            <div>
              <b>{data.rated ? fmtRating(data.rating, locale) : t("unrated")}</b>
              <span>{t("rating")}</span>
            </div>
            <div>
              <b>{data.reviews}</b>
              <span>{t("reviews")}</span>
            </div>
            <div>
              <b>{data.experienceYears}</b>
              <span>{t("experience")}</span>
            </div>
            <div>
              <b>{data.totalCases}</b>
              <span>{t("totalCases")}</span>
            </div>
          </div>

          <div className="lprof__wins">
            <div>
              <b>{data.winsCount}</b>
              <span>{t("fullWin")}</span>
            </div>
            <div>
              <b>{data.partialWins}</b>
              <span>{t("partialWin")}</span>
            </div>
            <div>
              <b>{data.successRate ? `${fmtRating(data.successRate, locale, 0)}%` : "—"}</b>
              <span>{t("successRate")}</span>
            </div>
          </div>

          {data.specializations.length ? (
            <div className="lprof__row">
              <span className="lprof__lbl">{t("specializations")}</span>
              <div className="lprof__chips">
                {data.specializations.map((s, i) => (
                  <span className="lprof__chip cx-tag" key={i}>
                    {areaLabel(s)}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {langs.length ? (
            <div className="lprof__row">
              <span className="lprof__lbl">{t("languages")}</span>
              <div className="lprof__chips">
                {langs.map((s) => (
                  <span className="lprof__chip cx-tag" key={s}>
                    {s}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {data.region ? (
            <div className="lprof__row">
              <span className="lprof__lbl">{t("region")}</span>
              <span>{[regionLabel(te, data.region), data.district].filter(Boolean).join(" · ")}</span>
            </div>
          ) : null}
          {data.barAssociation ? (
            <div className="lprof__row">
              <span className="lprof__lbl">{t("bar")}</span>
              <span>{data.barAssociation}</span>
            </div>
          ) : null}
          {data.organizationName ? (
            <div className="lprof__row">
              <span className="lprof__lbl">{t("organization")}</span>
              <span>{data.organizationName}</span>
            </div>
          ) : null}
          {data.bio ? <p className="lprof__bio">{data.bio}</p> : null}

          <div className="lprof__ft">
            <div className="lprof__price">
              <b>{som(data.basePrice)}</b>
              <span>{t("priceNote")}</span>
            </div>
            <button className="btn btn--pri" type="button" onClick={chooseOrder}>
              {hoursNote ? t("continue") : t("choose")}
            </button>
            <button className="btn btn--line" type="button" onClick={choose} disabled={busy} title={t("privateChatHint")}>
              {busy ? t("opening") : t("privateChat")}
            </button>
          </div>
          {hoursNote ? <p className="lprof__note" role="status">{hoursNote}</p> : null}
          {chooseErr ? <p className="lprof__err">{chooseErr}</p> : null}
          {intent ? <div style={{ marginTop: 14 }}><CheckoutIntent intent={intent} onCancel={() => setIntent(null)} /></div> : null}
        </div>
      )}
    </Modal>
  );
}
