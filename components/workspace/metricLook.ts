import type { ComponentType, SVGProps } from "react";
import { Ban, Banknote, Clock3, CreditCard, Eye, FileText, Filter, Hourglass, MapPin, MessageSquareText, PhoneCall, ReceiptText, RotateCcw, Share2, ShoppingBag, Siren, Smartphone, TrendingUp, UserPlus, UsersRound } from "lucide-react";
import type { Tone } from "@/components/ui/fresh";
import type { Metric } from "@/lib/services/workspaceReports";

type Look = { Icon: ComponentType<SVGProps<SVGSVGElement>>; tone: Tone };
// What a figure is about, by its key: the first match wins, so the narrower
// names stand before the general ones.
const LOOKS: [RegExp, Look][] = [
  [/geography/, { Icon: MapPin, tone: "teal" }],
  [/refund/, { Icon: RotateCcw, tone: "rose" }],
  [/cancel|loss|uninstall|abandoned/, { Icon: Ban, tone: "rose" }],
  [/unpaid|pending/, { Icon: Hourglass, tone: "amber" }],
  [/order_source/, { Icon: Share2, tone: "violet" }],
  [/^order/, { Icon: ShoppingBag, tone: "blue" }],
  [/paid|payment|average/, { Icon: Banknote, tone: "green" }],
  [/salary|expense/, { Icon: ReceiptText, tone: "amber" }],
  [/registered|accounts|employees/, { Icon: UserPlus, tone: "blue" }],
  [/dau|wau|mau|returning|stickiness|retention/, { Icon: UsersRound, tone: "violet" }],
  [/funnel|conversion|leads/, { Icon: Filter, tone: "teal" }],
  [/view|opens/, { Icon: Eye, tone: "teal" }],
  [/call/, { Icon: PhoneCall, tone: "green" }],
  [/duration/, { Icon: Clock3, tone: "slate" }],
  [/install/, { Icon: Smartphone, tone: "violet" }],
  [/myid/, { Icon: CreditCard, tone: "blue" }],
  [/sos/, { Icon: Siren, tone: "rose" }],
  [/document|edition/, { Icon: FileText, tone: "blue" }],
  [/suggestion/, { Icon: MessageSquareText, tone: "violet" }],
];
const PLAIN: Look = { Icon: TrendingUp, tone: "blue" };

export const lookOf = (m: Pick<Metric, "key">): Look => LOOKS.find(([re]) => re.test(m.key))?.[1] ?? PLAIN;
