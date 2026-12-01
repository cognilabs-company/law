"use client";

import "./profile1920.css";
import ActiveDevices from "./ActiveDevices";
import LoginHistory from "./LoginHistory";
import ActivityJournal from "./ActivityJournal";

export { DeviceIcon } from "./ActiveDevices";

// The account's own records on a profile's security tab (2026-11-28 §2–4):
// active devices, login history (in place of the old "security events") and
// the personal activity journal. Shared by the client, seller, staff and
// call-centre profiles; the client profile shows its devices higher up and
// passes withSessions={false}.
export default function AccountAudit({ withSessions = true }: { withSessions?: boolean }) {
  return (
    <>
      {withSessions ? <ActiveDevices /> : null}
      <LoginHistory />
      <ActivityJournal />
    </>
  );
}
