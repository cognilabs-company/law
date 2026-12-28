import createNextIntlPlugin from "next-intl/plugin";
import { siteConfig } from "./next.shared";

export default createNextIntlPlugin()(siteConfig);
