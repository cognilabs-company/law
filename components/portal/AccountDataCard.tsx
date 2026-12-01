"use client";

import "./accountData.css";
import "./profile1920.css";
import { useState, type ReactElement } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { IconDownload, IconFolder, IconTrash } from "@/components/icons";
import AccountClosureDialog from "@/components/account/AccountClosureDialog";

// The user's own data from the profile: a copy of it, and closing the
// account. The backend has no self-service export yet, so the download says
// so plainly and points to support. Closing is the in-app request
// (POST /users/me/deletion-request, 2026-11-27 §1) for every role, including
// a professional still awaiting verification: the dialog shows the deletion
// notice and asks for an explicit confirmation first.
export default function AccountDataCard({ supportHref }: { supportHref: string }): ReactElement {
  const t = useTranslations("accountData");
  const tc = useTranslations("accountClosure");
  const [closing, setClosing] = useState(false);
  return (
    <section className="ppanel accdata" aria-labelledby="accdata-t" data-ai-id="profile.account-data" data-ai-type="section">
      <div className="ppanel__h">
        <b className="ppanel__t" id="accdata-t">
          <span className="pico">
            <IconFolder />
          </span>
          {t("title")}
        </b>
      </div>
      <p className="accdata__lead">{t("lead")}</p>
      <div className="accdata__grid">
        <div className="accdata__i">
          <span className="accdata__ic" aria-hidden>
            <IconDownload />
          </span>
          <b>
            {t("download.title")}
            <span className="accdata__soon">{t("soon")}</span>
          </b>
          <p>{t("download.text")}</p>
          <div className="accdata__acts">
            <button type="button" className="btn btn--soft btn--sm" disabled aria-describedby="accdata-dl-why">
              <IconDownload />
              {t("download.button")}
            </button>
            <Link href={supportHref} className="btn btn--line btn--sm" data-ai-id="profile.account-data.ask-copy">
              {t("download.ask")}
            </Link>
          </div>
          <span id="accdata-dl-why" className="sr-only">
            {t("download.why")}
          </span>
        </div>
        <div className="accdata__i accdata__i--del">
          <span className="accdata__ic" aria-hidden>
            <IconTrash />
          </span>
          <b>{tc("card.title")}</b>
          <p>{tc("card.text")}</p>
          <div className="accdata__acts">
            <button type="button" className="btn btn--line btn--sm accdata__del" onClick={() => setClosing(true)} data-ai-id="profile.account-data.delete">
              <IconTrash />
              {tc("card.button")}
            </button>
            <Link href="/legal/account-deletion" className="btn btn--soft btn--sm" target="_blank" rel="noopener noreferrer">
              {tc("card.more")}
            </Link>
          </div>
        </div>
      </div>
      <AccountClosureDialog open={closing} onClose={() => setClosing(false)} />
    </section>
  );
}
