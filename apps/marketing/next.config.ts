// Written by scripts/gen-apps.mjs. Change the page it points at.
import createNextIntlPlugin from "next-intl/plugin";
import { sectionConfig } from "../../next.shared";

export default createNextIntlPlugin("../../i18n/request.ts")(sectionConfig("marketing"));
