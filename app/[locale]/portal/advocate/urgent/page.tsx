import UrgentAssignedPanel from "@/components/portal/UrgentAssignedPanel";
import SosWorkPanel from "@/components/sos/SosWorkPanel";

// "Mening Tezkor ishlarim" — the Tezkor Advokat requests this advocate is a
// participant in (GET /urgent-advokat/requests/assigned). The invite itself
// arrives as the ring card; this is the work behind it. Above it, the SOS
// work of the 2026-12-21 contract: offers, urgent documents and
// consultation visits (SosWorkPanel), apart from Quick Advocate.
export default function Page() {
  return (
    <div className="wsx-urgentpage">
      <SosWorkPanel />
      <UrgentAssignedPanel page />
    </div>
  );
}
