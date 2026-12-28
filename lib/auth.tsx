"use client";

import { clearAgreementDrafts } from "@/lib/agreementDraft";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { registrationPractice } from "@/lib/services/workspaceSos";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { setToken } from "./client";
import { endLiveOfficeSession } from "./liveOfficeSession";
import { ApiError, setAccountClosedHandler, setForbiddenHandler, setMyIdRequiredHandler, setRefreshHandler } from "./http";
import { mustVerify, type Identity } from "./identity";
import { notify } from "./toast";
import { normUzPhone } from "./phone";
import { forgetMyIdBinding } from "./myid";
import { can, hasRole, permissionsOf, rolesOf, samePermissions } from "./permissions";
import type { PlanTier, ProfessionalProfile, RegistrationDraft } from "./types";
import { scoreCompleteness } from "./services/registration";
import { readReferral } from "./referral";
import {
  apiLogin,
  loginVerify2fa,
  apiMe,
  apiLogout,
  apiRefresh,
  registerStart,
  registerVerify,
  type BackendRole,
  type AuthResult,
  type AcceptedConsentRef,
  type RegisterStartResult,
  type RegistrationConsentRef,
  type TwoFactorChallenge,
} from "./services/backend";

export type Role = "client" | "lawyer" | "advocate";
export type Session = {
  role: Role;
  name: string;
  phone: string;
  id: string;
  lexgoId?: string;
  accountStatus?: string;
  plan: PlanTier;
  completeness: number;
  profile?: ProfessionalProfile;
  token?: string;
  refreshToken?: string;
  roles?: string[];
  permissions?: string[];
  twoFactorEnabled?: boolean;
  twoFactorMethod?: string;
  // Raw primary backend role (admin, manager, call_center, yurist…). The UI
  // `role` maps every staff role to "client", so RBAC reads this instead.
  backendRole?: string;
  // Backend says 2FA is mandatory for this account.
  twoFactorRequired?: boolean;
  // /auth/me can_set_superadvokat: the primary superadmin only.
  canSetSuperadvokat?: boolean;
  // /auth/me is_primary_superadmin: only then is mobile test monitoring shown.
  isPrimarySuperadmin?: boolean;
  // undefined = unknown (/auth/me doesn't expose the link state).
  telegramLinked?: boolean;
  // Legal consents the server reports as accepted (lib/consents.ts seeds them
  // as synced). Empty until /auth/me exposes them.
  acceptedConsents?: AcceptedConsentRef[];
};

// What the server said about the owner's identity in THIS page's life. Never
// stored: a remembered "verified" would outlive a real answer. "error" = the
// last read failed and nothing is known; "loading" = not read yet.
export type IdentityState = { status: "loading" | "error"; data: null } | { status: "ready"; data: Identity };
const IDENTITY_LOADING: IdentityState = { status: "loading", data: null };
// Shown on the login form: the refresh session ended (401/403 on refresh), or
// a freshly registered account has to sign in (its role needs 2FA), or the
// account was closed for good (handoff 2026-12-06 §14.6).
export type AuthNotice = "sessionExpired" | "loginRequired" | "accountClosed" | null;

const KEY = "lexgo_session";
// Epoch ms of the last real user interaction in ANY tab. A token refresh is
// only spent while that is inside the role's inactivity window (2h for admin,
// superadmin and manager, 8h otherwise), so a forgotten tab's background polls
// can't keep renewing the session forever, while a present-but-passive user
// (an operator waiting for incoming calls, a long call, an open chat) keeps
// working. Past the window the refresh fails quietly and the backend's own
// inactivity rule decides on the user's next action.
const LAST_ACTIVITY_KEY = "lexgo_last_activity";
const ACTIVITY_THROTTLE_MS = 15_000;
const STAFF_IDLE_WINDOW_MS = 2 * 60 * 60 * 1000;
const IDLE_WINDOW_MS = 8 * 60 * 60 * 1000;
const STAFF_IDLE_ROLES = ["admin", "superadmin", "manager"];
// Set by expireSession just before the session is removed, so other tabs can
// tell "expired" from a deliberate logout and show the same notice.
const EXPIRED_AT_KEY = "lexgo_session_expired_at";
const EXPIRED_NOTICE_MS = 10_000;
// TelegramLinkCard's per-tab pending link (sessionStorage). Dropped whenever
// this tab's session ends or switches to another account.
const TG_LINK_KEY = "lexgo_tg_link";
function clearTelegramLink(): void {
  forgetMyIdBinding();
  try {
    sessionStorage.removeItem(TG_LINK_KEY);
  } catch {
    /* storage unavailable */
  }
}

function readStoredMs(key: string): number {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}
function storeNowMs(key: string): void {
  try {
    localStorage.setItem(key, String(Date.now()));
  } catch {
    /* storage unavailable */
  }
}

// Throttled per tab (a few seconds of lag is nothing next to the window).
let lastActivityMark = 0;
function markActivity(): void {
  const now = Date.now();
  if (now - lastActivityMark < ACTIVITY_THROTTLE_MS) return;
  lastActivityMark = now;
  storeNowMs(LAST_ACTIVITY_KEY);
}
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

// Page load and navigation count as activity. A separate component, so route
// changes don't re-render AuthProvider and every useAuth consumer.
function NavigationActivity({ onMove }: { onMove: () => void }) {
  const pathname = usePathname();
  useEffect(() => {
    markActivity();
    onMove();
  }, [pathname, onMove]);
  return null;
}

// Which account a session belongs to: its id, or the phone when the backend
// gave no id. '' = unknown, which never matches anything.
const ownerOf = (s: Session | null | undefined): string => (s ? s.id || s.phone || "" : "");
const sameOwner = (a: Session | null | undefined, b: Session | null | undefined): boolean => {
  const k = ownerOf(a);
  return !!k && k === ownerOf(b);
};

// Our UI has client|lawyer|advocate; the backend has client|yurist|advokat
// (+ advokat_tashkiloti and internal staff roles). Map lawyer↔yurist,
// advocate↔advokat (advokat_tashkiloti also lands in the advocate portal).
const toBackendRole = (r: Role): BackendRole =>
  r === "client" ? "client" : r === "lawyer" ? "yurist" : "advokat";
const fromBackendRole = (r: BackendRole): Role =>
  r === "yurist" ? "lawyer" : r === "advokat" || r === "advokat_tashkiloti" ? "advocate" : "client";

type AuthCtx = {
  session: Session | null;
  ready: boolean;
  login: (phone: string, password: string) => Promise<Session | { twoFactor: TwoFactorChallenge }>;
  // Complete a 2FA login challenge (returned by login) with the SMS/app code.
  completeLogin2fa: (verificationId: string, code: string, phone: string) => Promise<Session>;
  startRegistration: (draft: RegistrationDraft, consents: readonly RegistrationConsentRef[]) => Promise<RegisterStartResult>;
  register: (
    draft: RegistrationDraft,
    verificationId: string,
    code: string,
  ) => Promise<Session | { pending: true; message: string } | { loginRequired: true; message: string }>;
  update: (patch: Partial<Session>) => void;
  logout: () => void;
  authNotice: AuthNotice;
  clearAuthNotice: () => void;
  // Re-read roles/permissions from /auth/me into the stored session. Resolves
  // true when they changed.
  refreshPermissions: () => Promise<boolean>;
  identity: IdentityState;
  // Reads /auth/me again; the fresh flags, or null when they could not be read.
  refreshIdentity: () => Promise<Identity | null>;
  // A refused action asked for the MyID check: counts up, so each one is seen.
  myIdAsked: number;
};

const Ctx = createContext<AuthCtx | null>(null);

// Stored session from localStorage (client only; null on the server).
function readStoredSession(): Session | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

// Run `fn` while holding a cross-tab lock when the browser supports it (two
// tabs must not spend the same refresh token); otherwise just run it — http()
// already single-flights refreshes within this tab.
function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && "locks" in navigator && navigator.locks) {
    return navigator.locks.request("lexgo-refresh", fn).then((v) => v);
  }
  return fn();
}

const noSubscribe = () => () => {};

const FORBIDDEN_REFRESH_MS = 10_000;
const ACCESS_CHANGED_TOAST_ID = "lexgo-access-changed";
// A right given to someone already signed in never answers 403, so coming back
// to the tab re-reads /auth/me, at most this often.
const ACCESS_RECHECK_MS = 5 * 60_000;
const IDENTITY_RECHECK_MS = 5_000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [storedSession, setSession] = useState<Session | null>(readStoredSession);
  // false on the server and during hydration, true once hydrated — the stored
  // session stays hidden until then so server and client markup match.
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  const session = ready ? storedSession : null;
  const [authNotice, setAuthNotice] = useState<AuthNotice>(null);
  const [known, setKnown] = useState<{ owner: string; state: IdentityState } | null>(null);
  const [myIdAsked, setMyIdAsked] = useState(0);
  // Another account's answer is never this one's.
  const identity = known && known.owner && known.owner === ownerOf(session) ? known.state : IDENTITY_LOADING;

  const persist = useCallback((s: Session | null) => {
    if (!s) setKnown(null);
    if (s) {
      localStorage.setItem(KEY, JSON.stringify(s));
      localStorage.removeItem(EXPIRED_AT_KEY);
      setToken(s.token ?? null);
    } else {
      localStorage.removeItem(KEY);
      setToken(null);
      clearTelegramLink();
      clearAgreementDrafts();
    }
    setSession(s);
  }, []);

  const expireSession = useCallback(() => {
    // Before the removal, so other tabs' storage listener already sees it.
    storeNowMs(EXPIRED_AT_KEY);
    persist(null);
    setAuthNotice("sessionExpired");
  }, [persist]);

  // Called by http() on a 401 with `failedToken`, sent for account `owner`.
  // Returns a working access token of THAT account, or null. The session is
  // dropped ONLY when /auth/refresh itself answers 401/403 (inactive or
  // revoked); 429, 5xx and network errors keep it.
  const refreshSession = useCallback(
    (failedToken: string, owner: string): Promise<string | null> =>
      withRefreshLock(async () => {
        // Re-read inside the lock: another tab may have rotated the tokens
        // (or logged out) while we waited.
        const cur = readStoredSession();
        if (!cur?.token) return null;
        // Another account is stored now (logout + login meanwhile): never
        // replay the request under it, and leave that session alone.
        if (!owner || ownerOf(cur) !== owner) return null;
        if (failedToken && cur.token !== failedToken) {
          setToken(cur.token);
          return cur.token;
        }
        if (!cur.refreshToken) {
          expireSession();
          return null;
        }
        // Nobody has interacted (in any tab) within the role's inactivity
        // window: don't renew. The request fails quietly, the session stays,
        // and the user's next action (which records activity) refreshes,
        // where the backend's own inactivity rule decides.
        const idleWindow = sessionRoles(cur).some((r) => STAFF_IDLE_ROLES.includes(r))
          ? STAFF_IDLE_WINDOW_MS
          : IDLE_WINDOW_MS;
        if (Date.now() - readStoredMs(LAST_ACTIVITY_KEY) >= idleWindow) return null;
        try {
          const r = await apiRefresh(cur.refreshToken);
          const now = readStoredSession();
          // Logged out or re-logged meanwhile → leave that session alone, and
          // only hand back a token of the same account.
          if (!now || now.refreshToken !== cur.refreshToken) return sameOwner(now, cur) ? now?.token ?? null : null;
          if (!r.token) return null;
          persist({ ...now, token: r.token, refreshToken: r.refreshToken || now.refreshToken });
          return r.token;
        } catch (e) {
          if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 403)) return null;
          const now = readStoredSession();
          if (now && now.refreshToken !== cur.refreshToken) return sameOwner(now, cur) ? now.token ?? null : null;
          expireSession();
          return null;
        }
      }),
    [persist, expireSession],
  );

  // Declared before the mount effect so the /auth/me call below can refresh.
  useEffect(() => {
    setRefreshHandler(refreshSession);
    return () => setRefreshHandler(null);
  }, [refreshSession]);

  // Real user activity (any tab) is what keeps token refresh allowed: pointer,
  // key, touch and wheel input and returning to the tab, plus page load and
  // navigation (NavigationActivity, whose effect runs before these).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") markActivity();
    };
    const opts = { capture: true, passive: true } as const;
    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, markActivity, opts);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, markActivity, opts);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Another tab logged out, logged in, expired or rotated tokens → follow it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY && e.key !== null) return;
      const s = readStoredSession();
      // Signed out, or now another account: this tab's pending Telegram link
      // belongs to the previous one.
      let prevOwner = "";
      try {
        prevOwner = e.key === KEY && e.oldValue ? ownerOf(JSON.parse(e.oldValue) as Session) : "";
      } catch {
        /* unparsable old value */
      }
      if (!s || ownerOf(s) !== prevOwner) {
        clearTelegramLink();
        clearAgreementDrafts();
      }
      setSession(s);
      if (s) {
        // A live session arrived: any "session expired" notice is stale.
        setAuthNotice(null);
      } else {
        const at = readStoredMs(EXPIRED_AT_KEY);
        if (at && Date.now() - at < EXPIRED_NOTICE_MS) setAuthNotice("sessionExpired");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Merge /auth/me into the LATEST stored session: a refresh during apiMe()
  // has already persisted new tokens that must not be overwritten. Skipped
  // when the account changed (logout/login) while /auth/me was in flight.
  // Resolves true when the roles/permissions changed.
  const readAt = useRef(0);
  const readMe = useCallback(async (): Promise<{ changed: boolean; identity: Identity | null }> => {
    const nothing = { changed: false, identity: null };
    const stored = readStoredSession();
    if (!stored?.token) return nothing;
    readAt.current = Date.now();
    let u: Awaited<ReturnType<typeof apiMe>>;
    try {
      u = await apiMe();
    } catch {
      const owner = ownerOf(stored);
      // What this page already read stays; without it, "could not be read".
      setKnown((k) => (k?.owner === owner && k.state.status === "ready" ? k : { owner, state: { status: "error", data: null } }));
      return nothing;
    }
    const cur = readStoredSession();
    if (!cur || !sameOwner(cur, stored)) return nothing;
    if (!u.id || (cur.id && u.id !== cur.id)) {
      // An answer about nobody (or somebody else) says nothing about this
      // person: "could not be read", with a way to ask again.
      const owner = ownerOf(cur);
      setKnown((k) => (k?.owner === owner ? k : { owner, state: { status: "error", data: null } }));
      return nothing;
    }
    const next: Session = {
      ...cur,
      name: u.name || cur.name,
      phone: u.phone || cur.phone,
      lexgoId: u.lexgoId || cur.lexgoId,
      accountStatus: u.accountStatus || cur.accountStatus,
      roles: u.roles,
      permissions: u.permissions,
      backendRole: u.primaryRole || cur.backendRole,
      twoFactorEnabled: u.twoFactorEnabled,
      twoFactorMethod: u.twoFactorMethod,
      twoFactorRequired: u.twoFactorRequired,
      canSetSuperadvokat: u.canSetSuperadvokat,
      isPrimarySuperadmin: u.isPrimarySuperadmin,
      telegramLinked: u.telegramLinked ?? cur.telegramLinked,
      acceptedConsents: u.acceptedConsents?.length ? u.acceptedConsents : cur.acceptedConsents,
    };
    persist(next);
    const identity: Identity = u.identity ?? { verified: false, verifiedAt: "", action: "" };
    setKnown({ owner: ownerOf(next), state: { status: "ready", data: identity } });
    return { changed: !samePermissions(cur, next), identity };
  }, [persist]);
  const refreshPermissions = useCallback(async () => (await readMe()).changed, [readMe]);
  const refreshIdentity = useCallback(async () => (await readMe()).identity, [readMe]);

  // Refresh roles/permissions in the background for real (tokened) sessions.
  // An expired access token is refreshed inside http().
  useEffect(() => {
    const stored = readStoredSession();
    if (stored?.token) {
      setToken(stored.token);
      // After this commit: refreshPermissions persists (setState) once /auth/me answers.
      void Promise.resolve().then(refreshPermissions);
    } else if (stored) {
      setToken(stored.token ?? null);
    }
  }, [refreshPermissions]);

  // The account changed under this page (another tab signed in): its answer
  // is asked for too. A sign-in here has its own read, on leaving the form.
  const owner = ownerOf(session);
  const unread = !!owner && !!session?.token && known?.owner !== owner;
  useEffect(() => {
    if (!unread) return;
    const h = setTimeout(() => void readMe(), 2500);
    return () => clearTimeout(h);
  }, [unread, owner, readMe]);

  // After a sign-in /auth/me is read once the login form has been left: the
  // form's own redirect follows the session and must not run a second time.
  const waitingMyId = useRef(false);
  useEffect(() => {
    waitingMyId.current = identity.status === "error" || (identity.status === "ready" && !identity.data.verified && !!identity.data.action && identity.data.action !== "none");
  }, [identity]);
  const signedIn = useRef(false);
  const onMove = useCallback(() => {
    if (!signedIn.current) return;
    signedIn.current = false;
    void refreshPermissions();
  }, [refreshPermissions]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !readAt.current) return;
      const age = Date.now() - readAt.current;
      // Back from a MyID check done in another tab: who the account is may
      // have changed a moment ago.
      if (age >= ACCESS_RECHECK_MS || (age >= IDENTITY_RECHECK_MS && waitingMyId.current)) void refreshPermissions();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshPermissions]);

  // 403 safety net (owner law 2026-11-08): an action the account may no
  // longer do (permission revoked mid-session) re-reads the permissions —
  // every can()-gated action then leaves the screen — and one short notice
  // says so. Bursts of 403s (a page firing several requests) share one
  // refresh.
  const forbiddenAt = useRef(0);
  const tc = useTranslations("common");
  useEffect(() => {
    setForbiddenHandler(() => {
      if (Date.now() - forbiddenAt.current < FORBIDDEN_REFRESH_MS) return;
      forbiddenAt.current = Date.now();
      void refreshPermissions().then((changed) => {
        if (changed) notify.info(tc("accessChanged"), { id: ACCESS_CHANGED_TOAST_ID, duration: 5000 });
      });
    });
    return () => setForbiddenHandler(null);
  }, [refreshPermissions, tc]);

  // The server wants the MyID check first. The flags are read again and, for
  // the person who has to pass it, the screen says so over what they were
  // filling in; staff meet the same code about somebody else and see none.
  const askedAt = useRef(0);
  useEffect(() => {
    setMyIdRequiredHandler(() => {
      if (Date.now() - askedAt.current < 1500) return;
      askedAt.current = Date.now();
      void refreshIdentity().then((i) => {
        if (mustVerify(i)) setMyIdAsked((n) => n + 1);
      });
    });
    return () => setMyIdRequiredHandler(null);
  }, [refreshIdentity]);

  // Build + persist a session from a successful auth result.
  const sessionFromAuth = useCallback(
    (auth: AuthResult, phone: string, fallbackName?: string): Session => {
      const { token, refreshToken, user } = auth;
      setToken(token);
      const s: Session = {
        role: fromBackendRole(user.role),
        name: user.name || fallbackName || "",
        phone: user.phone || phone,
        id: user.id,
        lexgoId: user.lexgoId,
        accountStatus: user.accountStatus,
        plan: "free",
        completeness: user.role === "advokat" ? 60 : 100,
        token,
        refreshToken,
        roles: user.roles,
        permissions: user.permissions,
        twoFactorEnabled: user.twoFactorEnabled,
        twoFactorMethod: user.twoFactorMethod,
        backendRole: user.primaryRole,
        twoFactorRequired: user.twoFactorRequired,
        canSetSuperadvokat: user.canSetSuperadvokat,
        isPrimarySuperadmin: user.isPrimarySuperadmin,
        telegramLinked: user.telegramLinked,
        acceptedConsents: user.acceptedConsents,
      };
      persist(s);
      if (user.identity) setKnown({ owner: ownerOf(s), state: { status: "ready", data: user.identity } });
      signedIn.current = true;
      setAuthNotice(null);
      return s;
    },
    [persist],
  );

  const completeLogin2fa = useCallback(
    async (verificationId: string, code: string, rawPhone: string) => {
      const phone = normUzPhone(rawPhone);
      return sessionFromAuth(await loginVerify2fa(verificationId, code), phone);
    },
    [sessionFromAuth],
  );

  // Errors (bad credentials, 429, backend unreachable) reach the caller.
  const login = useCallback(
    async (rawPhone: string, password: string) => {
      const phone = normUzPhone(rawPhone);
      const res = await apiLogin(phone, password);
      // 2FA required (enabled, or mandatory for the role) → hand the challenge back.
      if ("twoFactorRequired" in res) return { twoFactor: res };
      return sessionFromAuth(res, phone);
    },
    [sessionFromAuth],
  );

  // Step 1: request an OTP. The code arrives by SMS or the Telegram bot and is
  // never in the response; 409/429/offline errors reach the caller.
  const startRegistration = useCallback(async (draft: RegistrationDraft, consents: readonly RegistrationConsentRef[]) => {
    const role = (draft.accountType ?? "client") as Role;
    return registerStart({
      role: toBackendRole(role),
      name: draft.profile.name,
      firstName: draft.profile.firstName,
      lastName: draft.profile.lastName,
      middleName: draft.profile.middleName,
      region: draft.profile.region,
      referralCode: draft.referralCode !== undefined ? draft.referralCode.trim() : readReferral(),
      phone: normUzPhone(draft.phone),
      password: draft.password,
      otpDeliveryMethod: draft.otpDeliveryMethod,
      // §3: only what the chosen role may hold; a client sends neither.
      ...registrationPractice(role, draft.profile.directions ?? [], draft.profile.sos === true),
      consents,
    });
  }, []);

  // Step 2: verify the OTP, create the session, then upsert the seller profile.
  const register = useCallback(
    async (draft: RegistrationDraft, verificationId: string, code: string) => {
      const role = (draft.accountType ?? "client") as Role;
      const completeness = scoreCompleteness(role, draft.profile);
      const finish = (s: Session) => {
        persist(s);
        signedIn.current = true;
        setAuthNotice(null);
        return s;
      };
      if (!verificationId) throw new ApiError(400, "verification_required");
      const res = await registerVerify(verificationId, code);
      // Account created, but its role needs 2FA at sign-in → go through /login.
      if ("loginRequired" in res) {
        setAuthNotice("loginRequired");
        return res;
      }
      // Seller roles are approval-based: no account/token yet — an admin must
      // accept the request. Surface a pending state instead of a session.
      if (res.pending) {
        return {
          pending: true as const,
          message: res.message || "Ro'yxatdan o'tish so'rovi adminga yuborildi",
        };
      }
      const { token, refreshToken, user } = res;
      setToken(token);
      if (user.identity) setKnown({ owner: user.id || user.phone || normUzPhone(draft.phone), state: { status: "ready", data: user.identity } });
      return finish({
        role,
        name: user.name || draft.profile.name,
        phone: user.phone || normUzPhone(draft.phone),
        id: user.id,
        lexgoId: user.lexgoId,
        accountStatus: user.accountStatus,
        plan: "free",
        completeness,
        profile: draft.profile,
        token,
        refreshToken,
        roles: user.roles,
        permissions: user.permissions,
        backendRole: user.primaryRole || toBackendRole(role),
        twoFactorEnabled: user.twoFactorEnabled,
        twoFactorMethod: user.twoFactorMethod,
        twoFactorRequired: user.twoFactorRequired,
        canSetSuperadvokat: user.canSetSuperadvokat,
        isPrimarySuperadmin: user.isPrimarySuperadmin,
        telegramLinked: user.telegramLinked,
        acceptedConsents: user.acceptedConsents,
      });
    },
    [persist],
  );

  // `update` is bound to the account shown when the caller rendered, so a
  // patch that lands after an await (another tab logged out or signed in as
  // someone else) is dropped. It merges into the LATEST stored session: tokens
  // and /auth/me fields another tab wrote are kept.
  const sessionOwner = ownerOf(storedSession);
  const update = useCallback(
    (patch: Partial<Session>) => {
      const latest = readStoredSession();
      if (!sessionOwner || !latest || ownerOf(latest) !== sessionOwner) return;
      persist({ ...latest, ...patch });
    },
    [sessionOwner, persist],
  );

  const logout = useCallback(() => {
    // Clear locally right away, then revoke this refresh session server-side
    // in the background with the captured tokens (apiLogout refreshes once
    // itself when the access token has already expired; it never throws).
    const cur = readStoredSession();
    // Close this tab's Live Office presence while the token still works.
    endLiveOfficeSession(cur?.token ?? null);
    setAuthNotice(null);
    localStorage.removeItem(EXPIRED_AT_KEY);
    persist(null);
    void apiLogout(cur?.refreshToken, cur?.token);
  }, [persist]);

  // A closed account: everything local goes (as on logout), and the login
  // form says why instead of "wrong password".
  useEffect(() => {
    setAccountClosedHandler(() => {
      if (readStoredSession()) logout();
      setAuthNotice("accountClosed");
    });
    return () => setAccountClosedHandler(null);
  }, [logout]);

  const clearAuthNotice = useCallback(() => setAuthNotice(null), []);

  return (
    <Ctx.Provider
      value={{ session, ready, login, completeLogin2fa, startRegistration, register, update, logout, authNotice, clearAuthNotice, refreshPermissions, identity, refreshIdentity, myIdAsked }}
    >
      <NavigationActivity onMove={onMove} />
      {children}
    </Ctx.Provider>
  );
}

// True while a session is still stored in this browser. After a failed request
// it tells "the refresh definitively failed and the session was expired" (gone)
// from a transient refresh failure (still stored).
export function hasStoredSession(): boolean {
  return readStoredSession() !== null;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth must be used within AuthProvider");
  return c;
}

// Lowercased, de-duplicated assigned roles plus the primary backend role.
// Primary roles now carry their own permission matrix, so RBAC must not
// depend on an explicit assigned-role row.
export function sessionRoles(s: Session | null): string[] {
  return rolesOf(s);
}

// Call-center rights as the backend checks them (is_call_center_user): the
// call_center primary role, a call_center / call_center_lawyer role, or the
// callcenter.access permission. Queue, call log and logging a call need it.
export function isCallCenterUser(s: Session | null): boolean {
  if (!s) return false;
  // An identity check (which workspace to open), not an action gate: no
  // superadmin bypass here.
  return permissionsOf(s).includes("callcenter.access") || hasRole(s, ["call_center", "call_center_lawyer"]);
}

// Permission codes that unlock an /admin page — mirrors the `perm`s in
// AdminShell's NAV. Primary roles now get default NON-admin permissions too
// (lawyer/advocate: orders, cases, documents), so "has any permission" is no
// longer admin access.
export const ADMIN_PERMISSIONS = [
  "leads.manage",
  "services.manage",
  "subscriptions.manage",
  "templates.manage",
  "ads.manage",
  "users.manage",
  "lawyers.verify",
  "approvals.manage",
  "legal_aid.manage",
  "notifications.manage",
  "roles.manage",
  // Payouts page. orders/meetings/organizations.manage are NOT here: sellers
  // hold them by default and must not get admin access.
  "payments.manage",
  // Call-center staff (queue, call log); sellers never hold it.
  "callcenter.access",
  // The CRM (contract 2026-10-26): staff-only codes, never held by sellers.
  "crm.leads.view",
  "crm.analytics.self",
  "crm.analytics.global",
  // SOS prices and timings (contract 2026-12-21 §6): staff-only.
  "workspace.sos_prices",
  // Reports, expenses and internal documents (contract 2026-12-21 §9–12):
  // staff-only grants, each opening its own page.
  "executive.analytics.view",
  "workspace.admin",
  "workspace.expenses",
  "workspace.approve",
  "workspace.marketing",
  "workspace.legal",
  "workspace.publish",
  "workspace.developer",
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

// Starting audio/video calls follows the backend's meetings.manage permission
// (call-center, admin, manager, organization owners); call-center roles keep it
// even on sessions stored before permissions were saved. Everyone else can
// still receive/join.
export function canMakeCalls(s: Session | null): boolean {
  return can(s, "meetings.manage") || sessionRoles(s).some((r) => r.includes("call_center"));
}

// A marketplace (external) advokat, yurist or advokat tashkiloti account —
// not a call-center lawyer, operator or admin (2026-11-21 contract §6). They
// may not search users, and may start a call only in the chat of a paid,
// active order, with that order's client: the people search and "new
// meeting" are not shown to them.
const EXTERNAL_SELLER_ROLES = ["yurist", "advokat", "advokat_tashkiloti", "lawyer", "advocate", "organization"];
export function isExternalSeller(s: Session | null): boolean {
  if (!s) return false;
  if (isCallCenterUser(s) || hasAdminAccess(s)) return false;
  return EXTERNAL_SELLER_ROLES.includes(s.role) || sessionRoles(s).some((r) => EXTERNAL_SELLER_ROLES.includes(r));
}

// Admin access = an admin/superadmin role, or a permission that unlocks at
// least one admin page (so AdminShell never admits someone with an empty nav).
export function hasAdminAccess(s: Session | null): boolean {
  if (!s) return false;
  // call_center_lawyer works the urgent queue in the admin call-center
  // workspace (2026-11-03), whatever permissions its session carries.
  if (sessionRoles(s).some((r) => r === "superadmin" || r === "admin" || r === "call_center_lawyer")) return true;
  return (s.permissions ?? []).some((p) => (ADMIN_PERMISSIONS as readonly string[]).includes(p));
}

// Roles that must use 2FA at login and cannot turn it off (DELETE /auth/2fa → 403).
const MANDATORY_2FA_ROLES = ["yurist", "advokat", "advokat_tashkiloti", "admin", "superadmin", "manager", "call_center", "sales"];
// Decided from roles only (primary backend role, assigned roles, UI role):
// the meaning of an /auth/me two_factor_required flag is unverified and could
// mean "this account uses 2FA", which would hide Disable from clients. A
// mismatch still surfaces as the 403 message in TwoFactorCard.disable().
export function requiresTwoFactor(s: Session | null): boolean {
  if (!s) return false;
  // role !== "client" also covers lawyer/advocate sessions stored before
  // backendRole existed.
  if (s.role !== "client") return true;
  return sessionRoles(s).some((r) => MANDATORY_2FA_ROLES.includes(r) || r.startsWith("call_center") || r.startsWith("sales"));
}
