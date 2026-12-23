"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { notify } from "@/lib/toast";
import { createLegalAidRequest } from "@/lib/services/backend";
import { IconShieldCheck } from "@/components/icons";

export default function LegalAidSection() {
  const t = useTranslations("legalAid");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [details, setDetails] = useState("");
  const [state, setState] = useState<"idle" | "sending">("idle");
  // Set at once, unlike the state: a second click in the same moment sends nothing.
  const sent = useRef(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sent.current) return;
    if (!name.trim() || !phone.trim() || !details.trim()) {
      notify.error(t("required"), { id: "legalAid-form" });
      return;
    }
    sent.current = true;
    setState("sending");
    try {
      await createLegalAidRequest({
        title: details.trim().slice(0, 80),
        payload: { name: name.trim(), phone: phone.trim(), details: details.trim() },
      });
      sent.current = false;
      setState("idle");
      notify.success(t("success"), { id: "legalAid-form" });
      setName("");
      setPhone("");
      setDetails("");
    } catch (error) {
      sent.current = false;
      setState("idle");
      notify.error(t("failed"), { id: "legalAid-form", error });
    }
  }

  return (
    <section className="sec">
      <div className="wrap" style={{ maxWidth: 720 }}>
        <div className="head">
          <span className="kick">
            <IconShieldCheck />
            {t("kicker")}
          </span>
          <h1 className="h2">{t("title")}</h1>
          <p className="lead">{t("lead")}</p>
        </div>
        <form className="cform" onSubmit={submit} noValidate>
          <div>
            <label htmlFor="la-name">{t("name")}</label>
            <input id="la-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("namePh")} />
          </div>
          <div>
            <label htmlFor="la-phone">{t("phone")}</label>
            <input id="la-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+998 __ ___ __ __" />
          </div>
          <div>
            <label htmlFor="la-details">{t("details")}</label>
            <textarea id="la-details" value={details} onChange={(e) => setDetails(e.target.value)} placeholder={t("detailsPh")} />
          </div>
          <button className="btn btn--pri" type="submit" disabled={state === "sending"}>
            {state === "sending" ? t("sending") : t("submit")}
          </button>
        </form>
      </div>
    </section>
  );
}
