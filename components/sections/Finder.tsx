"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { LEGAL_AREAS } from "@/lib/legalAreas";
import Select, { type Option } from "@/components/Select";
import {
  IconBriefcase,
  IconFileText,
  IconSparkle,
  IconSearch,
  IconArrowRight,
  IconScale,
  IconUsers,
  IconBolt,
} from "@/components/icons";
import ScrollCue from "@/components/ui/ScrollCue";

type Tab = "service" | "doc" | "ai";

// One place for the three tabs, so the row is a map instead of three
// near-identical hand-written buttons.
const TABS: { key: Tab; Icon: typeof IconBriefcase }[] = [
  { key: "service", Icon: IconBriefcase },
  { key: "doc", Icon: IconFileText },
  { key: "ai", Icon: IconSparkle },
];

const QUICK = ["family", "labor", "property", "criminal"] as const;
const DOC_TYPES = ["contract", "application", "complaint", "claim", "poa", "corporate"];

export default function Finder() {
  const tf = useTranslations("finder");
  const ta = useTranslations("lxClient.area");
  const router = useRouter();
  const { session } = useAuth();

  const [tab, setTab] = useState<Tab>("service");
  const [area, setArea] = useState("");
  const [need, setNeed] = useState("");
  const [doc, setDoc] = useState("contract");
  const [who, setWho] = useState("individual");
  const [by, setBy] = useState("ai");
  const [ask, setAsk] = useState("");

  const areaOpts: Option[] = [{ value: "", label: tf("anyArea") }, ...LEGAL_AREAS.map((a) => ({ value: a.key, label: ta(`${a.key}.t`) }))];
  const docOpts: Option[] = DOC_TYPES.map((d) => ({ value: d, label: tf(`docTypes.${d}`) }));
  const whoOpts: Option[] = [
    { value: "individual", label: tf("forWhom.individual") },
    { value: "soleTrader", label: tf("forWhom.soleTrader") },
    { value: "legalEntity", label: tf("forWhom.legalEntity") },
  ];
  const byOpts: Option[] = [
    { value: "ai", label: tf("preparedBy.ai") },
    { value: "lawyer", label: tf("preparedBy.lawyer") },
  ];

  // Hand a message off to the AI chat, which auto-sends it. Logged-in users
  // get their own portal chat; anonymous visitors get the public one.
  function goChat(text: string) {
    const t = text.trim();
    if (!t) return;
    const base = session ? `/portal/${session.role}/ai` : "/chat";
    router.push(`${base}?q=${encodeURIComponent(t)}`);
  }
  function prepareDoc(docKey: string) {
    goChat(
      tf("docSeed", { doc: tf(`docTypes.${docKey}`), who: tf(`forWhom.${who}`) }),
    );
  }

  function findServices(text: string, a: string) {
    const qs = new URLSearchParams();
    if (text.trim()) qs.set("q", text.trim());
    if (a) qs.set("area", a);
    router.push(`/services${qs.size ? `?${qs}` : ""}`);
  }

  return (
    <div className="finder">
      <div className="finder__c">
        <ScrollCue className="ftabs" role="tablist">
          {TABS.map(({ key, Icon }) => (
            <button
              key={key}
              className="ftab"
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => {
                setTab(key);
              }}
            >
              <Icon />
              {tf(`tabs.${key}`)}
            </button>
          ))}
        </ScrollCue>

        {tab === "service" ? (
          <form
            className="fform on"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              findServices(need, area);
            }}
          >
            <div className="fbar fbar--svc">
              <div className="fbar__f fbar__f--txt">
                <label htmlFor="finder-need"><IconSearch />{tf("labels.service")}</label>
                <input id="finder-need" className="fbar__in" value={need} maxLength={200} onChange={(e) => setNeed(e.target.value)} placeholder={tf("servicePh")} />
              </div>
              <div className="fbar__f">
                <label><IconScale />{tf("labels.area")}</label>
                <Select value={area} onChange={setArea} options={areaOpts} ariaLabel={tf("labels.area")} />
              </div>
              <button className="fgo" type="submit">
                <IconSearch />
                <span>{tf("buttons.search")}</span>
              </button>
            </div>
            <div className="fhint">
              <b><IconBolt />{tf("hints.popular")}</b>
              {QUICK.map((a) => (
                <button key={a} className="qc" type="button" onClick={() => findServices("", a)}>
                  {ta(`${a}.t`)}
                </button>
              ))}
            </div>
          </form>
        ) : null}

        {tab === "doc" ? (
          <div className="fform on">
            <div className="fbar">
              <div className="fbar__f">
                <label><IconFileText />{tf("labels.docType")}</label>
                <Select value={doc} onChange={setDoc} options={docOpts} ariaLabel={tf("labels.docType")} />
              </div>
              <div className="fbar__f">
                <label><IconUsers />{tf("labels.forWhom")}</label>
                <Select value={who} onChange={setWho} options={whoOpts} ariaLabel={tf("labels.forWhom")} />
              </div>
              <div className="fbar__f">
                <label><IconBolt />{tf("labels.preparedBy")}</label>
                <Select value={by} onChange={setBy} options={byOpts} ariaLabel={tf("labels.preparedBy")} />
              </div>
              <button className="fgo" type="button" onClick={() => prepareDoc(doc)}>
                <IconArrowRight />
                <span>{tf("buttons.openTemplate")}</span>
              </button>
            </div>
            <div className="fhint">
              <b><IconBolt />{tf("hints.templates")}</b>
              {(tf.raw("quickDoc") as { label: string; doc: string }[]).map((q, i) => (
                <button
                  key={i}
                  className="qc"
                  type="button"
                  onClick={() => {
                    setDoc(q.doc);
                    prepareDoc(q.doc);
                  }}
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {tab === "ai" ? (
          <div className="fform on">
            <div className="fbar fbar--ai">
              <div className="fbar__f fbar__f--txt">
                <label><IconSparkle />{tf("labels.yourProblem")}</label>
                <textarea
                  rows={2}
                  value={ask}
                  onChange={(e) => setAsk(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && ask.trim()) {
                      e.preventDefault();
                      goChat(ask.trim());
                    }
                  }}
                  placeholder={tf("askPlaceholder")}
                />
              </div>
              <button
                className="fgo"
                type="button"
                onClick={() => goChat(ask)}
              >
                <IconSparkle />
                <span>{tf("buttons.analyze")}</span>
              </button>
            </div>
            <div className="fhint">
              <b><IconBolt />{tf("hints.examples")}</b>
              {(tf.raw("quickAsk") as { label: string; text: string }[]).map((q, i) => (
                <button key={i} className="qc" type="button" onClick={() => goChat(q.text)}>
                  {q.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

      </div>
    </div>
  );
}
