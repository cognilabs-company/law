// Written by scripts/gen-apps.mjs. Change the page it points at.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export { GET, POST, PUT, PATCH, DELETE, OPTIONS } from "@/app/api/backend/[...path]/route";
