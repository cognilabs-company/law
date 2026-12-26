"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { regionLabel, statusLabel } from "@/lib/labels";
import { useRegionOptions } from "@/lib/useRegions";
import {
  listOrganizations,
  createOrganization,
  listOrgMembers,
  addOrgMember,
  type Organization,
  type OrgMember,
} from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import { useAuth } from "@/lib/auth";
import { Link } from "@/i18n/navigation";
import { Skeleton, EmptyState, ErrorState } from "./DataState";
import { AdminForm, AdminItem, UserSelect, useReload } from "@/components/admin/AdminBits";
import { notify } from "@/lib/toast";
import { isForbidden } from "@/lib/http";
import Modal from "@/components/admin/Modal";
import { IconBriefcase, IconBuilding, IconChartBar, IconPlus, IconUsers } from "@/components/icons";
import { aiId } from "@/lib/ai/ids";
import { useAiModal } from "@/lib/ai/registry";
import OrgInvitations from "./OrgInvitations";

export default function OrganizationsPanel() {
  const t = useTranslations("portal.org");
  const ts = useTranslations("portal.org.statusMap");
  const te = useTranslations("enums");
  const tr = useTranslations("register.fields");
  const regionOpts = useRegionOptions();
  const tcm = useTranslations("portal.common");
  const [key, reload] = useReload();
  const orgs = useResource(listOrganizations, [key]);
  const { session } = useAuth();
  const me = session?.id ?? "";
  const mine = orgs.data.filter((o) => !o.ownerUserId || o.ownerUserId === me);
  const [createOpen, setCreateOpen] = useState(false);
  const [membersOrg, setMembersOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [mLoading, setMLoading] = useState(false);
  const [mErr, setMErr] = useState<unknown>(null);
  const [mTry, setMTry] = useState(0);
  const [uid, setUid] = useState("");
  const [title, setTitle] = useState("");
  const [mBusy, setMBusy] = useState(false);
  // A 403 answer means this account may not do that here: the action leaves
  // the screen (organization ids whose members it may not add; creating).
  const [addDenied, setAddDenied] = useState<Set<string>>(() => new Set());
  const [createDenied, setCreateDenied] = useState(false);
  const canAdd = !!membersOrg && !addDenied.has(membersOrg.id);
  useAiModal(createDenied ? "" : "organization.create-modal", () => setCreateOpen(true));

  // Reset the members form when another organization is opened (during render,
  // not in the effect).
  const [prevOrg, setPrevOrg] = useState(membersOrg);
  if (membersOrg !== prevOrg) {
    setPrevOrg(membersOrg);
    if (membersOrg) {
      setMLoading(true);
      setMErr(null);
      setUid("");
      setTitle("");
    }
  }

  useEffect(() => {
    if (!membersOrg) return;
    let alive = true;
    listOrgMembers(membersOrg.id)
      .then((rows) => { if (alive) setMembers(rows); })
      .catch((e) => { if (alive) { setMembers([]); setMErr(e); } })
      .finally(() => { if (alive) setMLoading(false); });
    return () => { alive = false; };
  }, [membersOrg, mTry]);

  function retryMembers() {
    setMLoading(true);
    setMErr(null);
    setMTry((n) => n + 1);
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    if (!membersOrg || !uid || mBusy) return;
    setMBusy(true);
    const org = membersOrg;
    const nid = `org-member-${org.id}`;
    let added: OrgMember | null = null;
    try {
      added = await addOrgMember(org.id, { user_id: uid, title: title.trim() });
    } catch (err) {
      if (isForbidden(err)) setAddDenied((s) => new Set(s).add(org.id));
      notify.error(t("memberAddFailed"), { id: nid, error: err });
      setMBusy(false);
      return;
    }
    setUid("");
    setTitle("");
    // Since backend dc210de another person is only invited until they accept.
    notify.success(added?.status === "invited" ? t("memberInvited") : t("memberAdded"), { id: nid, body: added?.status === "invited" ? t("memberInvitedBody") : org.name || undefined });
    try {
      setMembers(await listOrgMembers(org.id));
    } catch (err) {
      setMErr(err);
    } finally {
      setMBusy(false);
    }
  }

  return (
    <>
    <OrgInvitations onAccepted={reload} />
    <div
      className="pp"
      data-ai-target={mine.length ? undefined : "organization:list"}
      data-ai-id={mine.length ? undefined : "organization.list"}
      data-ai-type={mine.length ? undefined : "list"}
      data-ai-label={mine.length ? undefined : t("title")}
    >
      <div className="pp-bar">
        <p className="pp-note">{t("lead")}</p>
        <span className="pp-bar__sp" />
        {createDenied ? null : (
          <button className="btn btn--pri" type="button" onClick={() => setCreateOpen(true)} data-ai-target="button:create-organization" data-ai-id="organization.create">
            <IconPlus />
            {t("create")}
          </button>
        )}
      </div>

      {orgs.status === "loading" ? (
        <Skeleton rows={3} />
      ) : orgs.status === "error" ? (
        <ErrorState error={orgs.error} onRetry={() => orgs.refresh()} />
      ) : !mine.length ? (
        <EmptyState icon={<IconBuilding />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <div className="pl" data-ai-target="organization:list" data-ai-label={t("title")} data-ai-id="organization.list" data-ai-type="list">
          {mine.map((o) => (
            <div
              className="pl-row"
              key={o.id}
              data-ai-id={o.id ? aiId("organization.item", o.id) : undefined}
              data-ai-type="list_item"
              data-ai-entity-type="organization"
              data-ai-entity-id={o.id || undefined}
              data-ai-label={o.name || t("title")}
            >
              <div className="pl-m">
                <b className="pl-t">{o.name}</b>
                <span className="pl-s">{[regionLabel(te, o.region), o.inn].filter(Boolean).join(" · ")}</span>
              </div>
              <div className="pl-end">
                <span className="pl-st" data-tone={["verified", "approved"].includes(o.verificationStatus) ? "ok" : o.verificationStatus === "rejected" ? "bad" : "warn"}>
                  {o.verificationStatus ? (ts.has(o.verificationStatus) ? ts(o.verificationStatus) : statusLabel(tcm, o.verificationStatus)) : t("pending")}
                </span>
                <button className="btn btn--line btn--sm" type="button" onClick={() => setMembersOrg(o)} data-ai-id={o.id ? aiId("organization.item", o.id, "members") : undefined}>
                  <IconUsers />
                  {t("members")}
                </button>
                {o.ownerUserId === me ? (
                  <Link className="btn btn--pri btn--sm" href={`/portal/advocate/organization/${encodeURIComponent(o.id)}`} data-ai-id={o.id ? aiId("organization.item", o.id, "manage") : undefined}>
                    <IconChartBar />
                    {t("manage")}
                  </Link>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={createOpen && !createDenied} onClose={() => setCreateOpen(false)} title={t("create")}>
        <div data-ai-id="organization.create-modal" data-ai-type="modal" data-ai-label={t("create")} data-ai-private>
          <AdminForm
            fields={[
              { name: "name", label: t("name"), required: true },
              { name: "phone", label: t("phone"), placeholder: "+998 __ ___ __ __" },
              { name: "inn", label: t("inn") },
              { name: "region", label: t("region"), type: "select", options: regionOpts, placeholder: tr("regionPh") },
              { name: "address", label: t("address"), type: "textarea" },
            ]}
            onSubmit={async (v) => {
              try {
                await createOrganization({
                  name: String(v.name),
                  organization_type: "advokat_tashkiloti",
                  phone: String(v.phone),
                  inn: String(v.inn),
                  region: String(v.region),
                  address: String(v.address),
                });
              } catch (e) {
                if (isForbidden(e)) setCreateDenied(true);
                throw e;
              }
            }}
            submitLabel={t("save")}
            busyLabel={t("saving")}
            okMsg={t("created")}
            errMsg={t("createFailed")}
            onDone={() => {
              reload();
              setCreateOpen(false);
            }}
          />
        </div>
      </Modal>

      <Modal open={!!membersOrg} onClose={() => setMembersOrg(null)} title={membersOrg?.name || t("members")}>
        {mLoading ? (
          <Skeleton rows={2} />
        ) : mErr ? (
          <ErrorState error={mErr} onRetry={retryMembers} compact />
        ) : (
          <div data-ai-id="organization.members-modal" data-ai-type="modal" data-ai-label={t("members")}>
            {members.length ? (
              <div className="alist" style={{ marginBottom: 14 }}>
                {members.map((m, i) => (
                  <AdminItem
                    key={m.id}
                    index={i + 1}
                    title={m.title || t("member")}
                    meta={m.status && ts.has(m.status) ? ts(m.status) : m.status}
                    right={
                      membersOrg && membersOrg.ownerUserId === me && m.userId && m.status !== "invited" && m.status !== "declined" ? (
                        <Link
                          className="btn btn--soft btn--sm"
                          href={`/portal/advocate/organization/${encodeURIComponent(membersOrg.id)}/members/${encodeURIComponent(m.userId)}/services`}
                          onClick={() => setMembersOrg(null)}
                        >
                          <IconBriefcase />
                          {t("memberServices")}
                        </Link>
                      ) : undefined
                    }
                  />
                ))}
              </div>
            ) : (
              <EmptyState icon={<IconUsers />} title={t("noMembers")} />
            )}
            {canAdd ? <form className="cform" style={{ maxWidth: "none" }} onSubmit={addMember} data-ai-target="organization:add-member" data-ai-label={t("addMember")} data-ai-id="organization.add-member" data-ai-private>
              <UserSelect value={uid} onChange={setUid} label={t("member")} placeholder={t("selectMember")} />
              <div>
                <label>{t("memberTitle")}</label>
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("memberTitlePh")} />
              </div>
              <button className="btn btn--pri" type="submit" disabled={!uid || mBusy}>
                {mBusy ? t("saving") : t("addMember")}
              </button>
            </form> : null}
          </div>
        )}
      </Modal>
    </div>
    </>
  );
}
