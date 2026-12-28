"use client";

import "./identity.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { mustVerify } from "@/lib/identity";
import { myIdProfilePath } from "@/lib/myid";
import { notify } from "@/lib/toast";
import Modal from "@/components/admin/Modal";
import { IconExternal, IconShieldCheck } from "@/components/icons";

// An action the server refused until this person passes MyID. It is said over
// the page, which stays as it is; the check runs in a new tab, and coming
// back re-reads the account (lib/auth). The refused request is never sent
// again by itself: the person presses their own button once more.
export default function MyIdRequiredHost() {
  const t = useTranslations("myid.gate");
  const locale = useLocale();
  const { myIdAsked, identity, session } = useAuth();
  const [seen, setSeen] = useState(myIdAsked);
  const open = myIdAsked > seen && identity.status === "ready" && mustVerify(identity.data);
  const waiting = useRef(false);
  const verified = identity.status === "ready" && identity.data.verified;
  useEffect(() => {
    if (open) waiting.current = true;
    else if (verified && waiting.current) {
      waiting.current = false;
      notify.success(t("passed"), { id: "myid-passed" });
    }
  }, [open, verified, t]);
  return (
    <Modal
      open={open}
      onClose={() => setSeen(myIdAsked)}
      title={t("title")}
      icon={<IconShieldCheck />}
      size="sm"
      initialFocus="title"
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={() => setSeen(myIdAsked)}>
            {t("later")}
          </button>
          <a className="btn btn--pri" href={`${myIdProfilePath(locale, session?.role)}#myid`} target="_blank" rel="noopener">
            {t("start")}
            <IconExternal />
          </a>
        </>
      }
    >
      <p className="idg__say">{t("text")}</p>
      <p className="idg__say">{t("draftKept")}</p>
    </Modal>
  );
}
