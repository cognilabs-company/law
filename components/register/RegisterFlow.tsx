"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { isReferralShape, readReferral, referralFromUrl, validateReferral } from "@/lib/referral";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import FieldError from "@/components/ui/FieldError";
import { ApiError, errDetail, errorCode, isOffline, isOtpExpired, isRateLimited, retryAfterSec } from "@/lib/http";
import { consentsFor, currentConsents, listLegalConsents, type ConsentDoc, type RegisterStartResult, type RegistrationConsentRef, type RegistrationRole } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import { consentFault, isTicked, useRegistrationDocs, withTick, type RegistrationTick } from "@/lib/useRegistrationDocs";
import { clearPendingRegistration, savePendingRegistration } from "@/lib/consents";
import { LEGAL_FALLBACK_ITEMS, legalLang } from "@/lib/legal";
import { isValidUzPhone, maskUzPhone, normUzPhone } from "@/lib/phone";
import { track } from "@/lib/productAnalytics";
import { REGISTER_OTP_METHODS, registerOtpMethod, type OtpDeliveryMethod } from "@/lib/otpDelivery";
import OtpMethodPicker, { useOtpMethodName } from "@/components/auth/OtpMethodPicker";
import { OTP_RESEND_SEC, fmtClock, useOtpTimer } from "@/lib/useOtpTimer";
import { OtpCountdown, OtpResendButton } from "@/components/auth/OtpStatus";
import {
  emptyDraft,
  emptyProfile,
  type AccountType,
  type AdvocateStats,
  type ProfessionalProfile,
  type RegistrationDraft,
} from "@/lib/types";
import { useRegionOptions } from "@/lib/useRegions";
import Select, { type Option } from "@/components/Select";
import TimePicker from "@/components/TimePicker";
import { IconLogo, IconLogoText, IconChevronLeft, IconArrowRight, IconCheck, IconShieldCheck, IconBriefcase } from "../icons";
import PhoneStep from "./PhoneStep";
import AccountTypeCards from "./AccountTypeCards";
import PhotoUpload from "./PhotoUpload";
import ProfilePreview from "./ProfilePreview";
import ChipMulti from "./ChipMulti";
import CheckBox from "../CheckBox";
import { directionsFor, isDirection } from "@/lib/services/workspaceSos";
import PasswordInput from "../PasswordInput";
import ConsentChecklist from "../legal/ConsentChecklist";
import RegistrationConsents from "./RegistrationConsents";
import TelegramLinkCard from "@/components/portal/TelegramLinkCard";
import { fmtInt } from "@/lib/date";

const ZERO_STATS: AdvocateStats = {
  totalCases: 0,
  fullyWonCases: 0,
  partiallyWonCases: 0,
  successRate: 0,
};

const STEPS_BY_TYPE: Record<AccountType, string[]> = {
  client: ["clientInfo"],
  // Service selection moved out of registration → lawyers pick offered
  // services later in "My services" (app/[locale]/portal/lawyer/services).
  lawyer: ["lawyerBasic"],
  // NOTE: work history, practice-area (expertise) selection and case stats are
  // intentionally NOT collected at registration — they belong in the seller's
  // profile editor so sign-up stays short. See ADVOCATE_PROFILE_TODO.md.
  // T1A-02: 5 steps — personal (+ selfie), professional (licence + scan),
  // expertise (areas / regions / languages / work hours), pricing, review
  // with one checkbox per legal document.
  advocate: ["personal", "professional", "expertise", "pricing", "review"],
};
// T1A-02 / S-38: every step is saved so a half-finished sign-up resumes where
// it stopped (24 h). The password is never stored, nor what a client or an
// advocate agreed to: `agreed` is the legal specialist's own list only.
const DRAFT_KEY = "lexgo_reg_draft";
type SavedDraft = { at: number; idx: number; draft: Omit<RegistrationDraft, "password">; agreed?: Record<string, boolean> };
// The documents asked at sign-up are the role's own (contract, 26 December
// 2026). A legal specialist (yurist) keeps the general list.
const DOC_ROLE: Record<AccountType, RegistrationRole | null> = { client: "client", advocate: "advokat", lawyer: null };
const NO_DOCS: ConsentDoc[] = [];
function readSavedDraft(): SavedDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const s = raw ? (JSON.parse(raw) as SavedDraft) : null;
    return s && s.draft?.accountType && Date.now() - s.at < 24 * 3600 * 1000 ? s : null;
  } catch { return null; }
}
export function clearRegDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ } }
const WEEK_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const LANG_KEYS = ["uz", "ru", "en", "kaa", "tr", "ar"] as const;
const AREA_KEYS = ["criminal", "economic", "civil", "family", "labor", "administrative", "tax", "ip", "migration", "realEstate"] as const;
// The four broad areas are the case categories an advocate picks above
// ("Ish toifalari"); the older practice-area list keeps only the narrower
// ones, so no option is offered twice. The profile's practice areas still
// hold both: the picked categories first, then the optional extras.
const EXTRA_AREA_KEYS = AREA_KEYS.filter((k) => !isDirection(k));
// Recommended hourly range (so'm) per specialization until the catalogue provides one (T1-08).
const PRICE_HINT: Record<string, [number, number]> = { criminalAdmin: [300000, 800000], economicCivil: [250000, 700000], both: [300000, 800000] };

const ADV_STEPS = STEPS_BY_TYPE.advocate;

export default function RegisterFlow() {
  const t = useTranslations("register");
  const locale = useLocale();
  const te = useTranslations("enums");
  const tw = useTranslations("wsos");
  const tc = useTranslations("common");
  const tOtp = useTranslations("register.otp");
  const tm = useTranslations("otpDelivery");
  const methodName = useOtpMethodName();
  const router = useRouter();
  const { startRegistration, register, session, ready } = useAuth();

  // Already signed in → registration is off-limits until logout.
  useEffect(() => {
    if (ready && session) router.replace(`/portal/${session.role}`);
  }, [ready, session, router]);

  const [draft, setDraft] = useState<RegistrationDraft>(emptyDraft());
  // Funnel events (product analytics): the visit to the form, then the first
  // time the number is complete. Never the number itself.
  const funnel = useRef({ started: false, phone: false });
  useEffect(() => {
    if (!ready || session || funnel.current.started) return;
    funnel.current.started = true;
    track("register_started");
  }, [ready, session]);
  const phoneOk = isValidUzPhone(draft.phone);
  useEffect(() => {
    if (!phoneOk || funnel.current.phone) return;
    funnel.current.phone = true;
    track("phone_entered");
  }, [phoneOk]);
  const [idx, setIdx] = useState(0);
  const [creating, setCreating] = useState(false);
  const [missing, setMissing] = useState<string[]>([]); // shown in red when a gated button is tapped
  const [resumed, setResumed] = useState(false);

  // OTP verification state
  const [verificationId, setVerificationId] = useState("");
  const [telegramLink, setTelegramLink] = useState("");
  // The channel the current code actually went through (the backend's
  // delivery_method), so the verify step says where to look for it.
  const [sentVia, setSentVia] = useState<OtpDeliveryMethod | "">("");
  // The verify step's "get the code another way" list is open.
  const [otherOpen, setOtherOpen] = useState(false);
  const [code, setCode] = useState("");
  const [starting, setStarting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyErr, setVerifyErr] = useState<string | null>(null);
  // Expiry / resend cooldown / wrong-code lock of the current code.
  const otp = useOtpTimer();
  const [resending, setResending] = useState(false);
  const [otpNote, setOtpNote] = useState<string | null>(null);
  // Registration details the pending code was issued for (see keyOf).
  const [issuedKey, setIssuedKey] = useState("");
  // Error from requesting the OTP (step 1). Shown in the footer on the profile
  // step, since verifyErr is only rendered on the later verify step.
  // wait = the server refused a new code for now (cooldown / daily quota).
  // channel = the picked delivery channel is down (503): offer the others
  // instead of silently using one of them.
  // The server refused the region (region_invalid): cleared, said under the field.
  const [regionRefused, setRegionRefused] = useState(false);
  const [startErr, setStartErr] = useState<{ msg: string; login?: boolean; wait?: boolean; channel?: OtpDeliveryMethod } | null>(null);
  // Three wrong codes → the server blocks the phone for 15 min and the old
  // code is dead: the inputs are hidden until the block ends and a new code
  // is requested (register/start again — no separate resend endpoint).
  const [locked, setLocked] = useState(false);
  const [pendingMsg, setPendingMsg] = useState<string | null>(null);
  // T0-15 / T1-01 §5: the last onboarding step, right after the account
  // exists and before entering the portal — offers linking the Telegram bot.
  // Skippable; TelegramLinkCard needs a live session, which register() has
  // just created by the time this shows.
  const [tgOfferRole, setTgOfferRole] = useState<string | null>(null);

  // A client's and an advocate's two documents, and what was ticked of them:
  // in memory only, for the exact text shown.
  const tl = useTranslations("legal");
  const lang = legalLang(locale);
  const docRole = draft.accountType ? DOC_ROLE[draft.accountType] : null;
  const regDocs = useRegistrationDocs(docRole, lang);
  const [ticks, setTicks] = useState<RegistrationTick[]>([]);
  const [docsChanged, setDocsChanged] = useState(false);
  // The legal specialist's list: each current legal document, with
  // placeholders (terms, privacy, disclaimer) while it loads or fails. A
  // language change reloads it (ticks are kept by slug).
  const general = draft.accountType === "lawyer";
  const legalDocs = useResource(() => (general ? listLegalConsents(lang).then(currentConsents) : Promise.resolve(NO_DOCS)), [lang, general]);
  const [agreed, setAgreed] = useState<Record<string, boolean>>({});
  const roleDocs = consentsFor(legalDocs.data, draft.accountType ?? "client");
  const consentItems = legalDocs.status === "ready" && roleDocs.length ? roleDocs : LEGAL_FALLBACK_ITEMS;
  const consentsOk = docRole ? regDocs.status === "ready" && regDocs.docs.every((d) => isTicked(ticks, docRole, d)) : consentItems.every((c) => agreed[c.slug]);
  // What goes with the request for a code.
  const accepted: RegistrationConsentRef[] = docRole
    ? ticks.filter((k) => k.role === docRole && regDocs.docs.some((d) => isTicked([k], docRole, d))).map((k) => ({ documentId: k.id, version: k.version }))
    : legalDocs.status === "ready"
      ? roleDocs.filter((d) => agreed[d.slug]).map((d) => ({ documentId: d.id, version: d.version }))
      : [];
  // Resume a saved sign-up (deferred: not a sync setState in the effect).
  useEffect(() => {
    const s = readSavedDraft();
    if (!s) return;
    const h = setTimeout(() => {
      setDraft((d) => ({ ...d, ...s.draft, profile: { ...emptyProfile(), ...(s.draft.profile || {}) }, otpDeliveryMethod: registerOtpMethod(s.draft.otpDeliveryMethod), password: "" }));
      // An older draft may hold ticks of the general list for any role.
      setAgreed(s.draft.accountType === "lawyer" ? s.agreed || {} : {});
      setIdx(Math.max(2, Math.min(s.idx, 2 + (STEPS_BY_TYPE[s.draft.accountType!] || []).length - 1)));
      setResumed(true);
    }, 0);
    return () => clearTimeout(h);
  }, []);
  useEffect(() => {
    if (!draft.accountType || draft.phoneVerified) return;
    const { password: _pw, ...rest } = draft;
    void _pw;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), idx, draft: rest, ...(general ? { agreed } : {}) } satisfies SavedDraft)); } catch { /* ignore */ }
  }, [draft, idx, agreed, general]);

  const steps = useMemo(
    () => ["phone", "type", ...(draft.accountType ? [...STEPS_BY_TYPE[draft.accountType], "verify"] : [])],
    [draft.accountType],
  );
  const step = steps[idx];
  const total = draft.accountType ? steps.length : steps.length + 3; // hint more to come

  const p = draft.profile;
  // The details a code is issued for; any change (the channel and the
  // documents agreed to included) needs a new code.
  const keyOf = (d: RegistrationDraft) =>
    JSON.stringify([d.accountType, d.phone, d.profile.firstName, d.profile.lastName, d.profile.middleName, d.profile.region, d.password, d.otpDeliveryMethod, d.referralCode ?? "", accepted]);
  function setProfile(patch: Partial<ProfessionalProfile>) {
    setDraft((d) => ({ ...d, profile: { ...d.profile, ...patch } }));
  }
  // First/last/middle name are separate inputs; keep `name` in sync for backend
  // + display ("First Last Middle").
  function setName(patch: { firstName?: string; lastName?: string; middleName?: string }) {
    setDraft((d) => {
      const firstName = (patch.firstName ?? d.profile.firstName ?? "").trimStart();
      const lastName = (patch.lastName ?? d.profile.lastName ?? "").trimStart();
      const middleName = (patch.middleName ?? d.profile.middleName ?? "").trimStart();
      return {
        ...d,
        profile: { ...d.profile, firstName, lastName, middleName, name: `${firstName} ${lastName} ${middleName}`.replace(/\s+/g, " ").trim() },
      };
    });
  }

  // The referral code (2026-11-21 contract §5.2): shown again, pre-filled
  // from ?ref= (or the code kept from an earlier visit), and checked with
  // GET /referrals/{code}/validate while the user types.
  const refCode = (draft.referralCode ?? "").trim();
  const [refCheck, setRefCheck] = useState<{ code: string; state: "valid" | "invalid" | "error"; name: string } | null>(null);
  useEffect(() => {
    if (draft.referralCode !== undefined) return;
    const h = setTimeout(() => {
      const code = referralFromUrl(window.location.search) || readReferral();
      if (code) setDraft((d) => (d.referralCode === undefined ? { ...d, referralCode: code } : d));
    }, 0);
    return () => clearTimeout(h);
  }, [draft.referralCode]);
  useEffect(() => {
    if (!refCode || !isReferralShape(refCode)) return;
    const ctl = new AbortController();
    const h = setTimeout(() => {
      validateReferral(refCode, ctl.signal)
        .then((r) => setRefCheck({ code: refCode, state: r.valid ? "valid" : "invalid", name: r.referrerName }))
        .catch((e: unknown) => {
          if (!ctl.signal.aborted) setRefCheck({ code: refCode, state: e instanceof ApiError && e.status === 404 ? "invalid" : "error", name: "" });
        });
    }, 400);
    return () => {
      clearTimeout(h);
      ctl.abort();
    };
  }, [refCode]);
  const refShown = refCode && refCheck?.code === refCode ? refCheck : null;
  const refBad = !!refCode && (!isReferralShape(refCode) || refShown?.state === "invalid");
  const refField = (
    <div className="rf__ref" data-ai-id="register.referral">
      <label htmlFor="rf-referral">
        {t("fields.referral")} <span className="rf__opt">{t("optional")}</span>
      </label>
      <input
        id="rf-referral"
        value={draft.referralCode ?? ""}
        onChange={(e) => setDraft((d) => ({ ...d, referralCode: e.target.value.replace(/\s+/g, "").slice(0, 32) }))}
        placeholder={t("fields.referralPh")}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={refBad || undefined}
        aria-describedby="rf-referral-note"
      />
      <p id="rf-referral-note" className={`rf__hint${refBad ? " rf__hint--bad" : refShown?.state === "valid" ? " rf__hint--ok" : ""}`} role={refBad ? "alert" : undefined}>
        {!refCode
          ? t("fields.referralHint")
          : refBad
            ? t("fields.referralInvalid")
            : refShown?.state === "valid"
              ? refShown.name
                ? t("fields.referralValid", { name: refShown.name })
                : t("fields.referralValidNoName")
              : refShown?.state === "error"
                ? t("fields.referralUnchecked")
                : t("fields.referralChecking")}
      </p>
    </div>
  );

  const pwField = (
    <div>
      <label>{t("fields.password")}</label>
      <PasswordInput
        value={draft.password}
        onChange={(e) => setDraft((d) => ({ ...d, password: e.target.value }))}
        placeholder={t("fields.passwordPh")}
        autoComplete="new-password"
      />
      <p className="rf__hint">{t("fields.passwordHint")}</p>
    </div>
  );

  function next() {
    setMissing([]);
    setStartErr(null);
    setIdx((i) => Math.min(i + 1, steps.length - 1));
  }
  function back() {
    setMissing([]);
    setStartErr(null);
    setIdx((i) => Math.max(i - 1, 0));
  }
  // A gated primary button was tapped: continue if ready, else reveal what's missing.
  function tryAdvance(action: () => void) {
    const m = missingFields();
    if (m.length) {
      setMissing(m);
      // The only thing left is asked on an earlier step: back to its field.
      if (step === "review" && consentsOk) setIdx(2);
      return;
    }
    setMissing([]);
    action();
  }
  function chooseType(type: AccountType) {
    setMissing([]);
    // Agreed to for one role is never carried over to another.
    if (type !== draft.accountType) {
      setTicks([]);
      setDocsChanged(false);
    }
    setDraft((d) => ({
      ...d,
      accountType: type,
      profile: {
        ...d.profile,
        stats: type === "advocate" ? ZERO_STATS : d.profile.stats,
      },
    }));
    setIdx(2);
  }

  // Keep only the newest verification: a new code supersedes the old one, so
  // id, typed code, Telegram link and timer are replaced together.
  function applyIssue(r: RegisterStartResult, d: RegistrationDraft) {
    setLocked(false);
    setVerificationId(r.verificationId);
    setCode("");
    setTelegramLink(r.telegramBotLink);
    setSentVia(r.deliveryMethod || d.otpDeliveryMethod);
    setOtherOpen(false);
    setIssuedKey(keyOf(d));
    otp.issue(r.expiresAt);
    if (r.resendInSec > 0) otp.cooldown(r.resendInSec);
  }
  // 503 from register/start = the chosen channel's provider is down.
  const channelDown = (e: unknown) => e instanceof ApiError && e.status === 503;

  // Remember what was accepted (real ids/versions only, so nothing while the
  // list is unavailable — the gate then asks after the first login). Saved only
  // once the phone is verified; ConsentGate posts it once a token exists: right
  // after verify, or at the first login for approval-based / 2FA roles.
  // The legal specialist's list only: a client's and an advocate's pair is
  // stored by the server itself when the code is verified.
  function savePendingConsents() {
    if (docRole) {
      clearPendingRegistration(normUzPhone(draft.phone));
      return;
    }
    if (legalDocs.status !== "ready") return;
    savePendingRegistration(normUzPhone(draft.phone), legalDocs.data.filter((d) => agreed[d.slug]));
  }

  // The server refused what was agreed to: the code (if any) is dropped, the
  // texts are loaded anew and asked again. Nothing is ticked for the person.
  function askAgain(fault: "again" | "down") {
    setVerificationId("");
    setIssuedKey("");
    setCode("");
    setTelegramLink("");
    setOtpNote(null);
    setVerifyErr(null);
    setTicks([]);
    setAgreed({});
    setDocsChanged(fault === "again");
    if (docRole) regDocs.reload();
    else {
      void legalDocs.refresh();
      setStartErr({ msg: fault === "again" ? t("docs.changed") : t("docs.error") });
    }
    setIdx(steps.length - 2);
    setTimeout(() => document.querySelector(".consent")?.scrollIntoView({ block: "center" }), 0);
  }

  // One request at a time, whatever the taps: state alone is a render late.
  const asking = useRef(false);

  // Last profile step → request the OTP, then advance to the verify step.
  // `via` = the user picked another channel after the chosen one failed.
  async function startReg(via?: OtpDeliveryMethod) {
    if (!draft.accountType || starting || asking.current) return;
    const d = via ? { ...draft, otpDeliveryMethod: via } : draft;
    if (via) setDraft(d);
    // A still-valid code for the same details → reuse it instead of burning
    // the resend cooldown and the daily OTP quota.
    if (verificationId && issuedKey === keyOf(d) && otp.issued && !otp.expired) {
      next();
      return;
    }
    if (startErr?.wait && otp.resendIn > 0) return;
    asking.current = true;
    setStarting(true);
    setVerifyErr(null);
    setStartErr(null);
    try {
      const r = await startRegistration(d, accepted);
      setStarting(false);
      if (!r.verificationId) {
        setStartErr({ msg: t("verify.startError") });
        return;
      }
      applyIssue(r, d);
      setDocsChanged(false);
      track("otp_started", { properties: { channel: d.otpDeliveryMethod } });
      setOtpNote(null);
      next();
    } catch (e) {
      setStarting(false);
      const fault = consentFault(errorCode(e));
      // 409 = this phone already has an account → point the user to login.
      if (fault) {
        askAgain(fault);
      } else if (isRateLimited(e)) {
        otp.cooldown(retryAfterSec(e, OTP_RESEND_SEC));
        setStartErr({ msg: errDetail(e) || tc("rateLimited"), wait: true });
      } else if (e instanceof ApiError && e.status === 409) {
        setStartErr({ msg: t("verify.phoneExists"), login: true });
      } else if (e instanceof ApiError && (e.code === "referral_code_invalid" || /referral/i.test(e.code ?? ""))) {
        // §5.2: an unknown code is refused at registration — the field says so.
        const code = (d.referralCode ?? "").trim();
        if (code) setRefCheck({ code, state: "invalid", name: "" });
        setStartErr({ msg: t("fields.referralInvalid") });
      } else if (errorCode(e) === "region_invalid") {
        // The list has changed since it was picked: back to the step that asks it.
        setProfile({ region: "" });
        setRegionRefused(true);
        const at = steps.findIndex((s) => s === "clientInfo" || s === "lawyerBasic" || s === "personal");
        if (at >= 0) setIdx(at);
      } else if (channelDown(e)) {
        setStartErr({ msg: tm("unavailable", { method: methodName(d.otpDeliveryMethod) }), channel: d.otpDeliveryMethod });
      } else {
        setStartErr({ msg: t("verify.startError") });
      }
    } finally {
      asking.current = false;
    }
  }

  // Verify step → "Resend code": issue a new code for the same details, or —
  // `via` — through another channel the user picked ("get the code another
  // way"). The channel is only switched once the new code is out.
  async function resend(via?: OtpDeliveryMethod) {
    if (!draft.accountType || resending || verifying || asking.current || otp.resendIn > 0) return;
    const d = via ? { ...draft, otpDeliveryMethod: via } : draft;
    asking.current = true;
    setResending(true);
    setVerifyErr(null);
    setOtpNote(null);
    try {
      const r = await startRegistration(d, accepted);
      if (r.verificationId) {
        if (via) setDraft(d);
        applyIssue(r, d);
        track("otp_started", { properties: { channel: d.otpDeliveryMethod, resend: true } });
        setOtpNote(tOtp("resent"));
      } else {
        setVerifyErr(tOtp("resendError"));
      }
    } catch (e) {
      const fault = consentFault(errorCode(e));
      if (fault) {
        askAgain(fault);
      } else if (isRateLimited(e)) {
        const wait = retryAfterSec(e, OTP_RESEND_SEC);
        if (wait > OTP_RESEND_SEC * 2) { setLocked(true); otp.block(wait); } else otp.cooldown(wait);
        setVerifyErr(errDetail(e) || tc("rateLimited"));
      } else if (e instanceof ApiError && e.status === 409) {
        setVerifyErr(t("verify.phoneExists"));
      } else if (channelDown(e)) {
        // Name the channel that failed and keep the others on offer.
        setVerifyErr(tm("unavailable", { method: methodName(d.otpDeliveryMethod) }));
        setOtherOpen(true);
      } else {
        setVerifyErr(tOtp("resendError"));
      }
    } finally {
      asking.current = false;
      setResending(false);
    }
  }

  // Verify step → confirm the code, create the session, go to the portal.
  async function doVerify() {
    if (verifying || resending || asking.current) return;
    // Locked, or expired (the countdown already asks for a new code).
    if (otp.blockedIn > 0 || otp.expired || code.length !== 6) return;
    asking.current = true;
    setVerifying(true);
    setVerifyErr(null);
    setOtpNote(null);
    setCreating(true);
    try {
      const s = await register(draft, verificationId, code);
      track("otp_succeeded", { properties: { account_type: draft.accountType ?? "client" } });
      // Verified: runs before React renders the new session, so the gate finds it.
      savePendingConsents();
      clearRegDraft();
      // Seller roles come back pending admin approval — show a review screen
      // instead of entering a portal (no account exists yet).
      if ("pending" in s) {
        setPendingMsg(s.message);
        return;
      }
      // Account created, but its role needs 2FA at sign-in → sign in at /login
      // (the login form says why).
      if ("loginRequired" in s) {
        router.replace("/login");
        return;
      }
      // One more onboarding screen (Telegram) before the portal — the account
      // now has a live session, so stop the "creating" overlay and show it.
      setCreating(false);
      setTgOfferRole(s.role);
    } catch (e) {
      setVerifying(false);
      setCreating(false);
      const fault = consentFault(errorCode(e));
      if (fault) {
        askAgain(fault);
      } else if (isRateLimited(e)) {
        // Too many wrong codes → locked; count down the server's wait.
        otp.block(retryAfterSec(e, OTP_RESEND_SEC));
        setLocked(true);
        setCode("");
        setVerifyErr(errDetail(e) || tc("rateLimited"));
      } else if (isOtpExpired(e)) {
        otp.expire();
      } else if (!(e instanceof ApiError)) {
        // Not an HTTP error (a bug, or a non-JSON 2xx): the server may have
        // been reached, so never claim it was unreachable.
        setVerifyErr(t("verify.error"));
      } else if (isOffline(e)) {
        // Network (status 0) / proxy 502: the code was never checked, keep it for a retry.
        setVerifyErr(tc("offline"));
      } else if (e.status >= 500) {
        setVerifyErr(t("verify.serverError"));
      } else {
        setVerifyErr(t("verify.incorrect"));
      }
    } finally {
      asking.current = false;
    }
  }

  // The 14 keys and their labels from GET /regions (2026-11-21 §5.1).
  const regionOpts: Option[] = useRegionOptions();
  const specOpts: Option[] = (["criminalAdmin", "economicCivil", "both"] as const).map((k) => ({
    value: k,
    label: t(`advocate.specOptions.${k}`),
  }));
  const structureOpts: Option[] = (["byuro", "firma", "hayat"] as const).map((k) => ({
    value: k,
    label: t(`advocate.structureOptions.${k}`),
  }));

  const pwOk = draft.password.length >= 8;
  // Required-field labels still missing on the current step (empty = ready).
  function missingFields(): string[] {
    const m: string[] = [];
    const needName = () => {
      if (!p.firstName?.trim()) m.push(t("fields.firstName"));
      if (!p.lastName?.trim()) m.push(t("fields.lastName"));
    };
    const needPw = () => {
      if (!pwOk) m.push(t("fields.password"));
    };
    switch (step) {
      case "clientInfo":
        needName();
        if (!p.region) m.push(t("fields.region"));
        needPw();
        break;
      case "lawyerBasic":
      case "personal":
        needName();
        if (!p.region) m.push(t("fields.region"));
        // §3 (2026-12-21): a legal specialist picks civil and/or economic.
        if (step === "lawyerBasic" && !(p.directions ?? []).some((d) => directionsFor("lawyer").includes(d as never))) m.push(tw("pro.areasTitle"));
        needPw();
        break;
      case "professional":
        if (!p.licenseNumber?.trim()) m.push(t("advocate.license"));
        if (!p.specialization?.trim()) m.push(t("advocate.specialization"));
        break;
      case "expertise":
        if (!(p.directions ?? []).length) m.push(tw("pro.areasTitle"));
        if (!(p.serviceRegions ?? []).length) m.push(t("advocate.expertise.regions"));
        if (!p.languages.length) m.push(t("fields.languages"));
        break;
      case "pricing":
        if (!(p.hourlyPrice && p.hourlyPrice > 0)) m.push(t("advocate.pricing.price"));
        break;
    }
    // Last profile step (lastProfileStep is declared below).
    if (draft.accountType && idx === steps.length - 2 && !consentsOk) m.push(tl("consent.missing"));
    // A resumed sign-up comes without the password (it is never stored).
    if (step === "review") needPw();
    return m;
  }
  const canContinue = () => missingFields().length === 0;

  // The last profile step is right before "verify".
  const lastProfileStep = !!draft.accountType && idx === steps.length - 2;
  // The channels the verify step can switch the code to.
  const otherMethods = REGISTER_OTP_METHODS.filter((m) => m !== (sentVia || draft.otpDeliveryMethod));
  const showFooter = !["phone", "type", "verify"].includes(step);

  // Advocate mini-stepper index
  const advPos = ADV_STEPS.indexOf(step);

  // Account created and signed in → last onboarding screen (Telegram bot),
  // then the portal. Skippable.
  // An advocate's first job inside: the certificate, which the system reads
  // for the tenure (the sign-up itself cannot take the file).
  const advNext =
    draft.accountType === "advocate" ? (
      <div className="rf__benefit rf__tenure rf__next" role="note">
        <b>
          <IconShieldCheck aria-hidden="true" />
          {t("advocate.nextTitle")}
        </b>
        <p>{t("advocate.nextText")}</p>
      </div>
    ) : null;

  if (tgOfferRole) {
    return (
      <div className="rf">
        <div className="rf__bg" />
        <div className="rf__card">
          <div className="rf__step" style={{ textAlign: "center", alignItems: "center" }}>
            <span className="rf__ico rf__ico--brand">
              <IconCheck />
            </span>
            <h1 className="rf__title">{t("done.title")}</h1>
            <p className="rf__sub">{t("done.telegramLead")}</p>
          </div>
          {advNext}
          <div style={{ marginTop: 8 }}>
            <TelegramLinkCard />
          </div>
          <button
            className="btn btn--grad btn--full btn--lg"
            type="button"
            onClick={() => router.replace(`/portal/${tgOfferRole}`)}
            style={{ marginTop: 18 }}
          >
            {t("done.toPortal")}
            <IconArrowRight />
          </button>
        </div>
      </div>
    );
  }

  // Seller registration submitted → awaiting admin approval.
  if (pendingMsg) {
    return (
      <div className="rf">
        <div className="rf__bg" />
        <div className="rf__card">
          <div className="rf__step" style={{ textAlign: "center", alignItems: "center" }}>
            <span className="rf__ico rf__ico--brand">
              <IconCheck />
            </span>
            <h1 className="rf__title">{t("pending.title")}</h1>
            <p className="rf__sub">{locale === "uz" && pendingMsg ? pendingMsg : t("pending.hint")}</p>
            <p className="rf__sub">{t("pending.hint")}</p>
            {advNext}
            <button
              className="btn btn--grad btn--full btn--lg"
              type="button"
              onClick={() => router.replace("/login")}
              style={{ marginTop: 18 }}
            >
              {t("pending.toLogin")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rf">
      <div className="rf__bg" />
      <div className="rf__card">
        <div className="rf__top">
          <span className="rf__logo">
            <span className="logo__m">
              <IconLogo />
            </span>
            <IconLogoText />
          </span>
          {draft.accountType ? (
            <span className="rf__step-n">{t("progress", { n: idx + 1, total })}</span>
          ) : null}
        </div>
        <div className="rf__bar">
          <span style={{ width: `${((idx + 1) / total) * 100}%` }} />
        </div>

        {resumed && showFooter ? <div className="rf__previewnote" style={{ margin: "10px 0 0" }}>{t("resumed")}</div> : null}
        {draft.accountType === "advocate" && advPos >= 0 ? (
          <div className="rf__stepper">
            {ADV_STEPS.map((s, i) => (
              <span
                key={s}
                className={`rf__stepper-i${i === advPos ? " on" : ""}${i < advPos ? " done" : ""}`}
              >
                <i>{i < advPos ? <IconCheck /> : i + 1}</i>
                {t(`advocate.steps.${s}`)}
              </span>
            ))}
          </div>
        ) : null}

        <div className="rf__body">
          {step === "phone" ? (
            <PhoneStep
              phone={draft.phone}
              onChange={(v) => setDraft((d) => ({ ...d, phone: v }))}
              method={draft.otpDeliveryMethod}
              onMethod={(m) => setDraft((d) => ({ ...d, otpDeliveryMethod: m }))}
              onSent={next}
            />
          ) : null}

          {step === "verify" ? (
            <div className="rf__step">
              <span className="rf__ico rf__ico--brand">
                <span className="rf__otpnum">6</span>
              </span>
              <h1 className="rf__title">{t("verify.title")}</h1>
              <p className="rf__sub">
                {tm(`sentTo.${sentVia || draft.otpDeliveryMethod}`, { phone: maskUzPhone(draft.phone) })}
              </p>
              {(sentVia || draft.otpDeliveryMethod) === "telegram_bot" && telegramLink && !otp.expired && !locked ? (
                <a className="btn btn--line btn--full rf__tg" href={telegramLink} target="_blank" rel="noopener noreferrer">
                  {t("verify.telegramBtn")}
                </a>
              ) : null}
              {locked ? (
                <div className="rf__locked" role="status">
                  <b>{otp.blockedIn > 0 ? tOtp("blockedTitle") : tOtp("blockedOver")}</b>
                  <span>{otp.blockedIn > 0 ? tOtp("blockedFor", { time: fmtClock(otp.blockedIn) }) : tOtp("blockedOverText")}</span>
                  {verifyErr && otp.blockedIn > 0 ? <p className="rf__otpmsg rf__otpmsg--err">{verifyErr}</p> : null}
                  {otp.blockedIn <= 0 ? (
                    <button className="btn btn--grad btn--full" type="button" onClick={() => void resend()} disabled={resending}>
                      {resending ? tOtp("resending") : tOtp("newCode")}
                    </button>
                  ) : null}
                  <button type="button" className="rf__link rf__link--muted" onClick={back}>
                    <IconChevronLeft />
                    {t("verify.change")}
                  </button>
                </div>
              ) : (
              <>
              <div className="otp">
                {Array.from({ length: 6 }).map((_, i) => (
                  <input
                    key={i}
                    className="otp__box"
                    inputMode="numeric"
                    maxLength={i === 0 ? 6 : 1}
                    autoComplete={i === 0 ? "one-time-code" : "off"}
                    // an expired code is gone from the field too
                    value={otp.expired ? "" : code[i] ?? ""}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, "");
                      if (i === 0 && v.length > 1) {
                        setCode(v.slice(0, 6));
                        return;
                      }
                      const arr = code.padEnd(6, " ").split("");
                      arr[i] = v.slice(-1) || " ";
                      setCode(arr.join("").replace(/\s/g, ""));
                    }}
                    aria-label={`digit ${i + 1}`}
                  />
                ))}
              </div>
              <OtpCountdown timer={otp} />
              {verifyErr ? <p className="rf__otpmsg rf__otpmsg--err">{verifyErr}</p> : null}
              {otpNote ? <p className="rf__otpmsg rf__otpmsg--ok">{otpNote}</p> : null}
              <button
                className="btn btn--grad btn--full btn--lg"
                type="button"
                onClick={doVerify}
                disabled={verifying || resending || code.length !== 6 || otp.expired || otp.blockedIn > 0}
                style={{ marginTop: 18 }}
              >
                {verifying ? t("verify.verifying") : t("verify.submit")}
                {verifying ? null : <IconCheck />}
              </button>
              <div className="rf__otpactions">
                <button type="button" className="rf__link rf__link--muted" onClick={back}>
                  <IconChevronLeft />
                  {t("verify.change")}
                </button>
                <OtpResendButton timer={otp} busy={resending} onResend={() => void resend()} />
              </div>
              {otherMethods.length ? (
                <div className="rf__otherway">
                  {otherOpen ? (
                    <>
                      <OtpMethodPicker
                        name="rf-otp-other"
                        legend={tm("otherMethod")}
                        methods={otherMethods}
                        value=""
                        onChange={(m) => void resend(m)}
                        disabled={resending || verifying || otp.resendIn > 0}
                        compact
                      />
                      {otp.resendIn > 0 ? <p className="rf__otpmsg rf__otpmsg--muted">{tm("otherMethodIn", { time: fmtClock(otp.resendIn) })}</p> : null}
                    </>
                  ) : (
                    <button type="button" className="rf__link rf__link--muted" onClick={() => setOtherOpen(true)} aria-expanded={false}>
                      {tm("otherMethod")}
                    </button>
                  )}
                </div>
              ) : null}
              </>
              )}
            </div>
          ) : null}

          {step === "type" ? (
            <div className="rf__step rf__step--wide">
              <button type="button" className="rf__back" onClick={back}>
                <IconChevronLeft />
                {t("back")}
              </button>
              <h1 className="rf__title">{t("type.title")}</h1>
              <p className="rf__sub">{t("type.subtitle")}</p>
              <AccountTypeCards onChoose={chooseType} />
            </div>
          ) : null}

          {step === "clientInfo" ? (
            <div className="rf__step">
              <h1 className="rf__title">{t("client.title")}</h1>
              <p className="rf__sub">{t("client.subtitle")}</p>
              <div className="cform" style={{ maxWidth: "none", marginTop: 20 }}>
                <div className="cform__row2">
                  <div>
                    <label>{t("fields.firstName")}</label>
                    <input value={p.firstName ?? ""} onChange={(e) => setName({ firstName: e.target.value })} placeholder={t("fields.firstNamePh")} autoFocus />
                  </div>
                  <div>
                    <label>{t("fields.lastName")}</label>
                    <input value={p.lastName ?? ""} onChange={(e) => setName({ lastName: e.target.value })} placeholder={t("fields.lastNamePh")} />
                  </div>
                  <div>
                    <label>{t("fields.middleName")} <span className="rf__opt">{t("optional")}</span></label>
                    <input value={p.middleName ?? ""} onChange={(e) => setName({ middleName: e.target.value })} placeholder={t("fields.middleNamePh")} />
                  </div>
                </div>
                <div>
                  <label>{t("fields.region")}</label>
                  <Select value={p.region ?? ""} onChange={(v) => setProfile({ region: v })} options={regionOpts} ariaLabel={t("fields.region")} placeholder={t("fields.regionPh")} />
                  <FieldError id="rf-region-err" msg={regionRefused && !p.region ? tc("apiErrors.region_invalid") : ""} />
                </div>
                <div>
                  <label>
                    {t("fields.email")} <span className="rf__opt">{t("optional")}</span>
                  </label>
                  <input type="email" value={p.email ?? ""} onChange={(e) => setProfile({ email: e.target.value })} placeholder={t("fields.emailPh")} />
                </div>
                {refField}
                {pwField}
              </div>
              <p className="rf__wow">{t("client.wow")}</p>
            </div>
          ) : null}

          {step === "lawyerBasic" ? (
            <div className="rf__step rf__step--wide">
              <h1 className="rf__title">{t("lawyer.basicTitle")}</h1>
              <p className="rf__sub">{t("lawyer.basicSubtitle")}</p>
              <div className="cform" style={{ maxWidth: "none", marginTop: 8 }}>
                <div className="cform__row2">
                  <div>
                    <label>{t("fields.firstName")}</label>
                    <input value={p.firstName ?? ""} onChange={(e) => setName({ firstName: e.target.value })} placeholder={t("fields.firstNamePh")} autoFocus />
                  </div>
                  <div>
                    <label>{t("fields.lastName")}</label>
                    <input value={p.lastName ?? ""} onChange={(e) => setName({ lastName: e.target.value })} placeholder={t("fields.lastNamePh")} />
                  </div>
                  <div>
                    <label>{t("fields.middleName")} <span className="rf__opt">{t("optional")}</span></label>
                    <input value={p.middleName ?? ""} onChange={(e) => setName({ middleName: e.target.value })} placeholder={t("fields.middleNamePh")} />
                  </div>
                </div>
                <div className="cform__row2">
                  <div>
                    <label>{t("fields.region")}</label>
                    <Select value={p.region ?? ""} onChange={(v) => setProfile({ region: v })} options={regionOpts} ariaLabel={t("fields.region")} placeholder={t("fields.regionPh")} />
                    <FieldError id="rf-region-err" msg={regionRefused && !p.region ? tc("apiErrors.region_invalid") : ""} />
                  </div>
                  <div>
                    <label>{t("lawyer.expLabel")}</label>
                    <input type="number" min={0} value={p.experienceYears ?? ""} onChange={(e) => setProfile({ experienceYears: parseInt(e.target.value || "0", 10) || 0 })} placeholder={t("fields.experiencePh")} />
                  </div>
                </div>
                <div className="rf__benefit">
                  <b>{t("advocate.expBenefitTitle")}</b>
                  <p>{t("lawyer.expBenefit")}</p>
                </div>
                <div data-ai-id="register.directions">
                  <label>{tw("pro.areasTitle")}</label>
                  <ChipMulti options={directionsFor("lawyer").map((k) => ({ value: k, label: tw(`dir.${k}`) }))} value={(p.directions ?? []).filter((d) => directionsFor("lawyer").includes(d as never))} onChange={(v) => setProfile({ directions: v, sos: false })} />
                  <p className="rf__hint">{tw("pro.areasLeadLawyer")}</p>
                </div>
                {refField}
                {pwField}
              </div>
            </div>
          ) : null}

          {step === "personal" ? (
            <div className="rf__step rf__step--wide">
              <h1 className="rf__title">{t("advocate.personalTitle")}</h1>
              <p className="rf__sub">{t("advocate.personalSubtitle")}</p>
              <PhotoUpload value={p.photo} name={p.name} onChange={(u) => setProfile({ photo: u })} label={t("fields.photo")} hint={t("fields.photoHint")} />
              <PhotoUpload value={p.selfie} name="" capture="user" onChange={(u) => setProfile({ selfie: u })} label={t("advocate.selfie")} hint={p.selfie ? t("advocate.selfieDone") : t("advocate.selfieHint")} />
              <div className="cform" style={{ maxWidth: "none" }}>
                <div className="cform__row2">
                  <div>
                    <label>{t("fields.firstName")}</label>
                    <input value={p.firstName ?? ""} onChange={(e) => setName({ firstName: e.target.value })} placeholder={t("fields.firstNamePh")} />
                  </div>
                  <div>
                    <label>{t("fields.lastName")}</label>
                    <input value={p.lastName ?? ""} onChange={(e) => setName({ lastName: e.target.value })} placeholder={t("fields.lastNamePh")} />
                  </div>
                  <div>
                    <label>{t("fields.middleName")} <span className="rf__opt">{t("optional")}</span></label>
                    <input value={p.middleName ?? ""} onChange={(e) => setName({ middleName: e.target.value })} placeholder={t("fields.middleNamePh")} />
                  </div>
                </div>
                <div className="cform__row2">
                  <div>
                    <label>{t("fields.email")}</label>
                    <input type="email" value={p.email ?? ""} onChange={(e) => setProfile({ email: e.target.value })} placeholder={t("fields.emailPh")} />
                  </div>
                  <div>
                    <label>{t("fields.phone")}</label>
                    <input value={draft.phone} readOnly className="rf__ro" aria-label={t("fields.phone")} />
                  </div>
                </div>
                <div className="cform__row2">
                  <div>
                    <label>{t("fields.region")}</label>
                    <Select value={p.region ?? ""} onChange={(v) => setProfile({ region: v })} options={regionOpts} ariaLabel={t("fields.region")} placeholder={t("fields.regionPh")} />
                    <FieldError id="rf-region-err" msg={regionRefused && !p.region ? tc("apiErrors.region_invalid") : ""} />
                  </div>
                  <div />
                </div>
                {refField}
                {pwField}
              </div>
            </div>
          ) : null}

          {step === "professional" ? (
            <div className="rf__step rf__step--wide">
              <h1 className="rf__title">{t("advocate.professionalTitle")}</h1>
              <p className="rf__sub">{t("advocate.professionalSubtitle")}</p>
              <div className="cform" style={{ maxWidth: "none" }}>
                <div className="cform__row2">
                  <div>
                    <label>{t("advocate.license")}</label>
                    <input value={p.licenseNumber ?? ""} onChange={(e) => setProfile({ licenseNumber: e.target.value })} placeholder={t("advocate.licensePh")} />
                  </div>
                  <div>
                    <label>{t("advocate.specialization")}</label>
                    <Select value={p.specialization ?? ""} onChange={(v) => setProfile({ specialization: v })} options={specOpts} ariaLabel={t("advocate.specialization")} placeholder={t("advocate.specPlaceholder")} />
                  </div>
                </div>
                <div className="cform__row2">
                  <div>
                    <label>{t("advocate.structure")}</label>
                    <Select value={p.advocateStructure ?? ""} onChange={(v) => setProfile({ advocateStructure: v })} options={structureOpts} ariaLabel={t("advocate.structure")} placeholder={t("advocate.structurePlaceholder")} />
                  </div>
                  <div>
                    <label>{t("advocate.orgName")}</label>
                    <input value={p.orgName ?? ""} onChange={(e) => setProfile({ orgName: e.target.value })} placeholder={t("advocate.orgNamePh")} />
                  </div>
                </div>
                {/* Advocate tenure is counted by LexGo from the verified
                    certificate (contract 2026-10-29 §14): never typed or
                    worked out here. Registration (/auth/register) takes no
                    certificate file or status date, so the certificate is
                    the first thing to upload once inside — said here, not
                    collected and dropped. */}
                <div className="rf__benefit rf__tenure">
                  <b>
                    <IconShieldCheck aria-hidden="true" />
                    {t("advocate.tenureTitle")}
                  </b>
                  <p>{t("advocate.tenureVerified")}</p>
                </div>
                <div className="rf__wh">
                  <label>{t("advocate.priorTitle")}</label>
                  <p className="rf__hint">{t("advocate.priorHint")}</p>
                  <div className="cform__row2">
                    <div>
                      <label>{t("advocate.lawExp")}</label>
                      <input type="number" min={0} value={p.lawyerYears ?? ""} onChange={(e) => setProfile({ lawyerYears: parseInt(e.target.value || "0", 10) || 0 })} placeholder={t("fields.experiencePh")} />
                    </div>
                    <div />
                  </div>
                  {/* Workplaces before advocate status are verified records
                      (experience_kind=pre_advocate_employment), added once
                      the account exists. */}
                  <p className="rf__hint rf__later">
                    <IconBriefcase aria-hidden="true" />
                    {t("advocate.work.priorLater")}
                  </p>
                </div>
                <div className="rf__benefit">
                  <b>{t("advocate.expBenefitTitle")}</b>
                  <p>{t("advocate.expBenefit")}</p>
                </div>
              </div>
            </div>
          ) : null}

          {step === "expertise" ? (
            <div className="rf__step rf__step--wide">
              <h1 className="rf__title">{t("advocate.expertise.title")}</h1>
              <p className="rf__sub">{t("advocate.expertise.subtitle")}</p>
              <div className="cform" style={{ maxWidth: "none" }}>
                <div data-ai-id="register.directions">
                  <label>{tw("pro.areasTitle")}</label>
                  <ChipMulti
                    options={directionsFor("advocate").map((k) => ({ value: k, label: tw(`dir.${k}`) }))}
                    value={p.directions ?? []}
                    onChange={(v) => setProfile({ directions: v, practiceAreas: [...v, ...p.practiceAreas.filter((a) => !isDirection(a))] })}
                  />
                  <p className="rf__hint">{tw("pro.areasLead")}</p>
                </div>
                {/* Taking SOS work is a yes/no choice, so a checkbox, not a lone chip. */}
                <div className="cbxcard" data-ai-id="register.sos">
                  <CheckBox checked={!!p.sos} onChange={(on) => setProfile({ sos: on })} hint={tw("reg.sosHint")}>
                    {tw("pro.sos")}
                  </CheckBox>
                </div>
                <div>
                  <label>{t("advocate.expertise.areasMore")}</label>
                  <ChipMulti
                    options={EXTRA_AREA_KEYS.map((k) => ({ value: k, label: te(`areas.${k}`) }))}
                    value={p.practiceAreas.filter((a) => !isDirection(a))}
                    onChange={(v) => setProfile({ practiceAreas: [...(p.directions ?? []).filter(isDirection), ...v] })}
                  />
                </div>
                <div>
                  <label>{t("advocate.expertise.regions")}</label>
                  <ChipMulti options={regionOpts} value={p.serviceRegions ?? []} onChange={(v) => setProfile({ serviceRegions: v })} />
                </div>
                <div>
                  <label>{t("fields.languages")}</label>
                  <ChipMulti options={LANG_KEYS.map((k) => ({ value: k, label: t(`languages.${k}`) }))} value={p.languages} onChange={(v) => setProfile({ languages: v })} />
                </div>
                <div>
                  <label>{t("advocate.expertise.hours")}</label>
                  <ChipMulti options={WEEK_DAYS.map((k) => ({ value: k, label: t(`advocate.expertise.days.${k}`) }))} value={p.workDays ?? ["mon", "tue", "wed", "thu", "fri"]} onChange={(v) => setProfile({ workDays: v })} />
                  <div className="cform__row2" style={{ marginTop: 10 }}>
                    <div>
                      <label>{t("advocate.expertise.from")}</label>
                      <TimePicker value={p.workFrom ?? "09:00"} onChange={(v) => setProfile({ workFrom: v })} placeholder="09:00" ariaLabel={t("advocate.expertise.from")} step={15} />
                    </div>
                    <div>
                      <label>{t("advocate.expertise.to")}</label>
                      <TimePicker value={p.workTo ?? "18:00"} onChange={(v) => setProfile({ workTo: v })} placeholder="18:00" ariaLabel={t("advocate.expertise.to")} step={15} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {step === "pricing" ? (
            <div className="rf__step rf__step--wide">
              <h1 className="rf__title">{t("advocate.pricing.title")}</h1>
              <p className="rf__sub">{t("advocate.pricing.subtitle")}</p>
              <div className="cform" style={{ maxWidth: "none" }}>
                {(() => { const r = PRICE_HINT[p.specialization ?? ""] ?? PRICE_HINT.both; return (
                  <div className="rf__benefit">
                    <b>{t("advocate.pricing.recommended")}</b>
                    <p>{t("advocate.pricing.range", { min: fmtInt(r[0], locale), max: fmtInt(r[1], locale) })}</p>
                  </div>
                ); })()}
                <div className="cform__row2">
                  <div>
                    <label>{t("advocate.pricing.price")}</label>
                    <input inputMode="numeric" value={p.hourlyPrice ? String(p.hourlyPrice) : ""} onChange={(e) => setProfile({ hourlyPrice: parseInt(e.target.value.replace(/\D/g, "") || "0", 10) || 0 })} placeholder="500000" />
                    <p className="rf__hint">{t("advocate.pricing.hint")}</p>
                  </div>
                  <div />
                </div>
              </div>
            </div>
          ) : null}

          {step === "review" ? (
            <div className="rf__step rf__step--wide">
              <h1 className="rf__title">{t("advocate.review.title")}</h1>
              <p className="rf__sub">{t("advocate.review.subtitle")}</p>
              <div className="rf__previewnote">{t("advocate.review.previewNote")}</div>
              <ProfilePreview p={p} />
            </div>
          ) : null}

          {lastProfileStep && docRole ? (
            <RegistrationConsents
              // Another role's or language's texts start with no reader open.
              key={`${docRole}:${lang}`}
              res={regDocs}
              ticked={(d) => isTicked(ticks, docRole, d)}
              onTick={(d, on) => setTicks((k) => withTick(k, docRole, d, on))}
              changed={docsChanged}
              disabled={starting}
            />
          ) : lastProfileStep ? (
            <ConsentChecklist
              items={consentItems}
              checked={agreed}
              onToggle={(slug, on) => {
                setAgreed((a) => ({ ...a, [slug]: on }));
                // Unticked again: no earlier acceptance for this phone may linger.
                if (!on) clearPendingRegistration(normUzPhone(draft.phone));
              }}
              hint
            />
          ) : null}
        </div>

        {showFooter ? (
          <>
            {missing.length ? (
              <div className="rf__missing" role="alert">
                <b>{t("fillFirst")}</b>
                <span>{missing.join(", ")}</span>
              </div>
            ) : null}
            {startErr ? (
              <div className="rf__missing" role="alert">
                <b>{startErr.msg}</b>
                {startErr.login ? (
                  <button type="button" className="rf__inlinelink" onClick={() => router.push(readReferral() ? `/login?ref=${encodeURIComponent(readReferral())}` : "/login")}>
                    {t("verify.goLogin")}
                  </button>
                ) : null}
                {startErr.channel ? (
                  <span className="rf__otherbtns">
                    {REGISTER_OTP_METHODS.filter((m) => m !== startErr.channel).map((m) => (
                      <button key={m} type="button" className="rf__inlinelink" onClick={() => void startReg(m)} disabled={starting}>
                        {tm("sendVia", { method: methodName(m) })}
                      </button>
                    ))}
                  </span>
                ) : null}
              </div>
            ) : null}
            <div className="rf__foot">
              <button type="button" className="btn btn--ghost" onClick={back}>
                <IconChevronLeft />
                {t("back")}
              </button>
              {lastProfileStep ? (
                <button
                  type="button"
                  className={`btn btn--grad btn--lg${canContinue() ? "" : " btn--gated"}`}
                  aria-disabled={!canContinue()}
                  disabled={starting}
                  onClick={() => (starting ? null : tryAdvance(startReg))}
                >
                  {starting
                    ? t("verify.sending")
                    : startErr?.wait && otp.resendIn > 0
                      ? tOtp("resendIn", { time: fmtClock(otp.resendIn) })
                      : t("verify.getCode")}
                  {starting ? null : <IconArrowRight />}
                </button>
              ) : (
                <button
                  type="button"
                  className={`btn btn--grad btn--lg${canContinue() ? "" : " btn--gated"}`}
                  aria-disabled={!canContinue()}
                  onClick={() => tryAdvance(next)}
                >
                  {t("continue")}
                  <IconArrowRight />
                </button>
              )}
            </div>
          </>
        ) : null}
      </div>

      {creating ? (
        <div className="rf__creating">
          <div className="rf__creating-c">
            <span className="rf__spinner" />
            <b>{t("done.creating")}</b>
          </div>
        </div>
      ) : null}
    </div>
  );
}
