import { Suspense } from "react";
import ClientHelp from "@/components/support/ClientHelp";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ClientHelp />
    </Suspense>
  );
}
