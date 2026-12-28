"use client";

import AccountAudit from "./AccountAudit";
import AccountDataCard from "./AccountDataCard";
import NotificationPrefsCard from "./NotificationPrefsCard";
import OtpDeliveryCard from "./OtpDeliveryCard";
import SttPrefsCard from "./SttPrefsCard";
import TelegramLinkCard from "./TelegramLinkCard";
import TwoFactorCard from "./TwoFactorCard";

// The account's own settings in a seller's profile. They are not part of the
// professional setup: open before the MyID check as well.
export function SellerSecurity({ role }: { role: "advocate" | "lawyer" }) {
  return (
    <div className="cprofile__stack">
      <OtpDeliveryCard />
      <div className="pgrid2">
        <TwoFactorCard />
        <TelegramLinkCard />
      </div>
      <AccountAudit />
      <AccountDataCard supportHref={`/portal/${role}/support`} />
    </div>
  );
}

export function SellerNotifications() {
  return (
    <div className="cprofile__stack">
      <NotificationPrefsCard />
      <SttPrefsCard />
    </div>
  );
}
