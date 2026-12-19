"use client";

import { useEffect, useRef, useState } from "react";
import { Link } from "@/i18n/navigation";
import {
  SPACE_LABEL,
  STATUS_LABEL,
  STATUS_STEPS,
  isFresh,
  isSpace,
  stepOf,
  type Metric,
  type WsRequest,
} from "./wsCore";

function Progress({ status }: { status: string }) {
  const at = stepOf(status);
  return (
    <ol className="wsp-steps" aria-label="So'rov bosqichlari">
      {STATUS_STEPS.map((s, i) => (
        <li key={s} data-done={i < at || undefined} aria-current={i === at ? "step" : undefined}>
          <i aria-hidden="true" />
          <span>{STATUS_LABEL[s]}</span>
        </li>
      ))}
    </ol>
  );
}

type FormProps = {
  prefill: string;
  busy: boolean;
  onCreate: (title: string, description: string) => Promise<boolean>;
};

function RequestForm({ prefill, busy, onCreate }: FormProps) {
  const [title, setTitle] = useState(prefill);
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (prefill) {
      ref.current?.focus();
      ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [prefill]);

  return (
    <form
      className="wsp-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await onCreate(title.trim(), text.trim());
        if (ok) {
          setTitle("");
          setText("");
        }
      }}
    >
      <label className="wsp-field">
        <span>Qisqa sarlavha</span>
        <input
          ref={ref}
          type="text"
          value={title}
          maxLength={160}
          required
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Masalan, haftalik daromad ko'rsatkichi kerak"
        />
      </label>
      <label className="wsp-field">
        <span>Nima kerakligini yozing</span>
        <textarea
          value={text}
          rows={4}
          maxLength={2000}
          required
          onChange={(e) => setText(e.target.value)}
          placeholder="Qaysi ma'lumot, qaysi davr va qanday ko'rinishda kerakligini yozing."
        />
      </label>
      <button type="submit" className="wsp-btn wsp-btn--pri" disabled={busy || !title.trim() || !text.trim()}>
        So&apos;rov yuborish
      </button>
    </form>
  );
}

type Props = {
  requests: WsRequest[];
  metrics: Map<string, Metric>;
  prefill: string;
  busy: boolean;
  onCreate: (title: string, description: string) => Promise<boolean>;
  onSeen: (id: string) => void;
};

export default function WsRequests({ requests, metrics, prefill, busy, onCreate, onSeen }: Props) {
  return (
    <div className="wsp-split">
      <section className="wsp-panel" aria-labelledby="wsp-req-new">
        <header className="wsp-panel__h">
          <div>
            <h2 id="wsp-req-new">Dasturchiga so&apos;rov</h2>
            <p>Yangi ko&apos;rsatkich yoki hisobot kerak bo&apos;lsa, shu yerda yozing. Holatini kuzatib borasiz.</p>
          </div>
        </header>
        <RequestForm key={prefill} prefill={prefill} busy={busy} onCreate={onCreate} />
      </section>
      <section className="wsp-panel" aria-labelledby="wsp-req-list">
        <header className="wsp-panel__h">
          <div>
            <h2 id="wsp-req-list">Mening so&apos;rovlarim</h2>
            <p>Tayyor bo&apos;lgan so&apos;rovlar «Yangi» belgisi bilan chiqadi. Ko&apos;rganingizdan so&apos;ng belgilang.</p>
          </div>
        </header>
        {requests.length ? (
          <ul className="wsp-reqs">
            {requests.map((r) => {
              const m = r.metricKey ? metrics.get(r.metricKey) : undefined;
              return (
                <li key={r.id} className="wsp-req" data-st={r.status}>
                  <div className="wsp-req__top">
                    <h3>{r.title}</h3>
                    {isFresh(r) && <span className="wsp-new">Yangi</span>}
                    <span className="wsp-pill" data-st={r.status}>
                      {STATUS_LABEL[r.status] ?? "Navbatda"}
                    </span>
                  </div>
                  {r.description && <p className="wsp-req__d">{r.description}</p>}
                  <Progress status={r.status} />
                  {r.metricKey && (
                    <p className="wsp-req__m">{`Tayyor ko'rsatkich: ${m ? m.label : r.metricKey}`}</p>
                  )}
                  {isFresh(r) && (
                    <button type="button" className="wsp-btn" disabled={busy} onClick={() => onSeen(r.id)}>
                      Ko&apos;rdim
                      <span className="sr-only">{`: ${r.title}`}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="wsp-empty">Hali so&apos;rov yuborilmagan.</p>
        )}
      </section>
    </div>
  );
}

type QueueProps = {
  requests: WsRequest[];
  metrics: Metric[];
  busy: boolean;
  onAct: (id: string, status: "doing" | "done", metricKey: string) => void;
};

export function WsDevQueue({ requests, metrics, busy, onAct }: QueueProps) {
  const [filter, setFilter] = useState<"open" | "done" | "all">("open");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const list = requests.filter((r) =>
    filter === "all" ? true : filter === "done" ? r.status === "done" || r.status === "seen" : r.status !== "done" && r.status !== "seen",
  );
  const open = requests.filter((r) => r.status !== "done" && r.status !== "seen").length;

  return (
    <section className="wsp-panel" aria-labelledby="wsp-dev-q">
      <header className="wsp-panel__h">
        <div>
          <h2 id="wsp-dev-q">Dasturchi navbati</h2>
          <p>{`Ochiq so'rovlar: ${open} ta. Jarayonga oling, tayyor bo'lganda ko'rsatkichni biriktirib yakunlang.`}</p>
        </div>
        <div className="wsp-seg" role="group" aria-label="Navbat filtri">
          <button type="button" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>
            Ochiq
          </button>
          <button type="button" aria-pressed={filter === "done"} onClick={() => setFilter("done")}>
            Yakunlangan
          </button>
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
            Hammasi
          </button>
        </div>
      </header>
      {list.length ? (
        <ul className="wsp-reqs">
          {list.map((r) => {
            const sel = picked[r.id] ?? r.metricKey;
            const closed = r.status === "done" || r.status === "seen";
            return (
              <li key={r.id} className="wsp-req" data-st={r.status}>
                <div className="wsp-req__top">
                  <h3>{r.title}</h3>
                  <span className="wsp-pill" data-st={r.status}>
                    {STATUS_LABEL[r.status] ?? "Navbatda"}
                  </span>
                  {isSpace(r.space) ? (
                    <Link className="wsp-tag" href={`/workspace/${r.space}`}>
                      {SPACE_LABEL[r.space]}
                    </Link>
                  ) : (
                    <span className="wsp-tag">{r.space}</span>
                  )}
                </div>
                {r.description && <p className="wsp-req__d">{r.description}</p>}
                <Progress status={r.status} />
                <div className="wsp-req__act">
                  <label className="wsp-field">
                    <span>Tayyor ko&apos;rsatkich</span>
                    <select value={sel} onChange={(e) => setPicked((p) => ({ ...p, [r.id]: e.target.value }))}>
                      <option value="">Biriktirilmagan</option>
                      {metrics.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="wsp-panel__acts">
                    {r.status !== "doing" && !closed && (
                      <button type="button" className="wsp-btn" disabled={busy} onClick={() => onAct(r.id, "doing", sel)}>
                        Jarayonga olish
                        <span className="sr-only">{`: ${r.title}`}</span>
                      </button>
                    )}
                    {r.status !== "done" && r.status !== "seen" && (
                      <button type="button" className="wsp-btn wsp-btn--pri" disabled={busy} onClick={() => onAct(r.id, "done", sel)}>
                        Tayyor
                        <span className="sr-only">{`: ${r.title}`}</span>
                      </button>
                    )}
                    {r.status === "done" && sel !== r.metricKey && (
                      <button type="button" className="wsp-btn" disabled={busy} onClick={() => onAct(r.id, "done", sel)}>
                        Ko&apos;rsatkichni yangilash
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="wsp-empty">Bu bo&apos;limda so&apos;rov yo&apos;q.</p>
      )}
    </section>
  );
}
