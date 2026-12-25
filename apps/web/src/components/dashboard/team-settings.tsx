"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ASSIGNABLE_ROLES, can, ROLE_LABELS, type ApiRole } from "@/dashboard/access";
import { useAccount } from "@/dashboard/account";
import { useApplyPublication } from "@/dashboard/apply-publication";
import { initials } from "@/dashboard/model";
import { useDashboard } from "@/dashboard/store";
import { api, type ApiError } from "@/lib/api";
import type { ApiPublication } from "@/lib/publication";
import { Badge, Button, Field, Modal, Panel } from "./ui";
import s from "./dashboard.module.css";

type TeamMember = {
  userId: string;
  name: string | null;
  email: string;
  avatarUrl: string | null;
  role: ApiRole;
  status: "ACTIVE" | "SUSPENDED";
  joinedAt: string;
};
type Invitation = { id: string; email: string; role: ApiRole; expiresAt: string };
type Team = { members: TeamMember[]; invitations: Invitation[]; emailDeliveryAvailable: boolean };
type Confirmation = { kind: "member" | "transfer"; member: TeamMember } | { kind: "invitation"; invitation: Invitation };
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

async function listMembers(path: string) {
  const members: TeamMember[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: TeamMember[]; nextCursor: string | null } = await api(
      path + "?limit=100" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
    );
    members.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return members;
}

const displayName = (member: TeamMember) => member.name || member.email;

/** The words of the confirmation dialog. */
function describe(confirmation: Confirmation, publicationName: string, plansOn?: boolean) {
  if (confirmation.kind === "invitation")
    return {
      title: "Revoke invitation?",
      text: "The invitation for " + confirmation.invitation.email + " will stop working.",
      action: "Revoke invitation",
    };
  const name = displayName(confirmation.member);
  return confirmation.kind === "transfer"
    ? {
        title: "Transfer ownership?",
        text: `${name} becomes the Owner of ${publicationName}, and you become an Admin. You can’t undo this yourself: only ${name} can transfer it back.${plansOn ? ` The publication then follows ${name}’s Publinn plan, and its subscribers count there. Nothing is removed, but emails pause if they don’t fit.` : ""}`,
        action: "Transfer ownership",
      }
    : { title: "Remove team member?", text: name + " will lose access to this publication.", action: "Remove member" };
}

export function TeamSettings() {
  const { publication, notify } = useDashboard();
  const { me } = useAccount();
  const canTransfer = can(publication, "publication.transfer");
  const apply = useApplyPublication();
  const path = "/publications/" + encodeURIComponent(publication.id);
  const [team, setTeam] = useState<Team>();
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [changeError, setChangeError] = useState("");
  const [busy, setBusy] = useState(false);
  const [inviteRole, setInviteRole] = useState<ApiRole>("WRITER");
  const [link, setLink] = useState<{ email: string; url: string }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();

  useEffect(() => {
    let active = true;
    Promise.all([
      listMembers(path + "/members"),
      api<{ items: Invitation[]; emailDeliveryAvailable: boolean }>(path + "/invitations"),
    ]).then(([members, { items, emailDeliveryAvailable }]) => {
      if (active) setTeam({ members, invitations: items, emailDeliveryAvailable });
    }).catch((error: ApiError) => {
      if (active) setLoadError(error.message);
    });
    return () => { active = false; };
  }, [attempt, path]);

  async function invite(email: string, role: ApiRole, form?: HTMLFormElement, sendEmail = false) {
    if (busy) return;
    setBusy(true);
    setInviteError("");
    try {
      const { acceptUrl, emailSent, ...invitation } = await api<Invitation & { acceptUrl: string; emailSent: boolean }>(path + "/invitations", {
        method: "POST",
        body: { email, role, sendEmail },
      });
      setTeam((current) => current && ({
        ...current,
        invitations: [invitation, ...current.invitations.filter((entry) => entry.email !== invitation.email)],
      }));
      setLink({ email: invitation.email, url: acceptUrl });
      form?.reset();
      if (form) setInviteRole("WRITER");
      if (sendEmail && !emailSent) setInviteError("The email couldn’t be sent. You can share the invitation link below.");
      notify(emailSent ? "Invitation email sent." : "Invitation link created.");
    } catch (problem) {
      setInviteError((problem as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  function submitInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const sendEmail = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "email";
    void invite(String(form.get("email")), inviteRole, event.currentTarget, sendEmail);
  }

  async function updateMember(member: TeamMember, changes: Partial<Pick<TeamMember, "role" | "status">>) {
    if (busy) return;
    setBusy(true);
    setChangeError("");
    try {
      const updated = await api<TeamMember>(path + "/members/" + member.userId, { method: "PATCH", body: changes });
      setTeam((current) => current && ({
        ...current,
        members: current.members.map((entry) => entry.userId === updated.userId ? updated : entry),
      }));
      notify("Team member updated.");
    } catch (problem) {
      setChangeError((problem as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirmation || confirmation.kind === "transfer" || busy) return;
    setBusy(true);
    setChangeError("");
    try {
      if (confirmation.kind !== "invitation") {
        await api(path + "/members/" + confirmation.member.userId, { method: "DELETE" });
        setTeam((current) => current && ({
          ...current,
          members: current.members.filter((entry) => entry.userId !== confirmation.member.userId),
        }));
        notify("Team member removed.");
      } else {
        await api(path + "/invitations/" + confirmation.invitation.id, { method: "DELETE" });
        setTeam((current) => current && ({
          ...current,
          invitations: current.invitations.filter((entry) => entry.id !== confirmation.invitation.id),
        }));
        if (link?.email === confirmation.invitation.email) setLink(undefined);
        notify("Invitation revoked.");
      }
      setConfirmation(undefined);
    } catch (problem) {
      setChangeError((problem as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function transferOwnership() {
    if (confirmation?.kind !== "transfer" || busy) return;
    const { member } = confirmation;
    setBusy(true);
    setChangeError("");
    try {
      const { owner, previousOwner } = await api<{ owner: TeamMember; previousOwner: TeamMember }>(
        path + "/transfer-ownership",
        { method: "POST", body: { userId: member.userId } },
      );
      const changed = [owner, previousOwner];
      setTeam((current) => current && ({
        ...current,
        members: current.members.map((entry) => changed.find(({ userId }) => userId === entry.userId) ?? entry),
      }));
      setConfirmation(undefined);
      notify(displayName(member) + " is now the Owner. You are an Admin.");
      // This person can do less now, so the dashboard needs their new permissions.
      await api<ApiPublication>(path).then(apply, () => window.location.reload());
    } catch (problem) {
      setChangeError((problem as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      notify("Invitation link copied.");
    } catch {
      notify("Select the invitation link to copy it.");
    }
  }

  const dialog = confirmation && describe(confirmation, publication.name, publication.publinnPlansEnabled);
  const successors = team?.members.filter(({ role, status }) => role !== "OWNER" && status === "ACTIVE") ?? [];

  return (
    <div className={s.settingsStack}>
        <Panel className={s.settingsPanel}>
          <h2>Invite a team member</h2>
          <p>Invitees must verify that they own the email address you enter.</p>
          <form onSubmit={submitInvitation}>
            <fieldset className={s.plainFieldset + " " + s.settingsInvite} disabled={busy || !team}>
              <Field label="Email address">
                <input type="email" name="email" required maxLength={254} placeholder="name@example.com" />
              </Field>
              <Field label="Role">
                <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as ApiRole)}>
                  {ASSIGNABLE_ROLES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
              <div className={s.actions}>
                <Button variant="primary" type="submit">Create invite link</Button>
                {team?.emailDeliveryAvailable && <Button type="submit" value="email">Send invitation email</Button>}
              </div>
            </fieldset>
          </form>
          <ul className={s.settingsRoles} aria-label="What each role can do">
            {ASSIGNABLE_ROLES.map(({ value, label, summary }) => (
              <li key={value} data-selected={value === inviteRole}><strong>{label}</strong> {summary}</li>
            ))}
          </ul>
          {inviteError && <p className={s.settingsError} role="alert">{inviteError}</p>}
          {link && (
            <div className={s.settingsInviteLink}>
              <Field label={"Invitation link for " + link.email}>
                <input readOnly value={link.url} onFocus={(event) => event.target.select()} />
              </Field>
              <Button onClick={copyLink}>Copy link</Button>
            </div>
          )}
        </Panel>
      <Panel className={s.settingsPanel}>
        <h2>Team</h2>
        {loadError ? (
          <>
            <p className={s.settingsError} role="alert">{loadError}</p>
            <Button onClick={() => { setLoadError(""); setAttempt((value) => value + 1); }}>Try again</Button>
          </>
        ) : !team ? <p role="status">Loading team members…</p> : (
          <>
            <p>{team.members.filter(({ status }) => status === "ACTIVE").length} active · {team.invitations.length} pending invitations
            </p>
            {!team.members.length && !team.invitations.length ? (
              <div className={s.settingsEmpty}><h3>No team members yet</h3><p>Invitations and members will appear here.</p></div>
            ) : (
              <div className={s.tableScroll} role="region" aria-label="Team member list" tabIndex={0}>
                <table className={s.table + " " + s.settingsTeamTable}>
                  <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Joined</th><th scope="col">Actions</th></tr></thead>
                  <tbody>
                    {team.members.map((member) => {
                      const name = displayName(member);
                      const canChange = me.id !== member.userId && (member.role !== "OWNER" || canTransfer);
                      return (
                        <tr key={member.userId}>
                          <th scope="row">
                            <div className={s.settingsMember}>
                              <span className={s.avatar}>
                                {member.avatarUrl ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={member.avatarUrl} alt="" />
                                ) : initials(name)}
                              </span>
                              <span>{name}<small>{member.name ? member.email : ""}</small></span>
                            </div>
                          </th>
                          <td>
                            {canChange ? (
                              <select className={s.select} aria-label={"Role for " + name} value={member.role} disabled={busy}
                                onChange={(event) => void updateMember(member, { role: event.target.value as ApiRole })}>
                                {member.role === "OWNER" && <option value="OWNER">{ROLE_LABELS.OWNER}</option>}
                                {ASSIGNABLE_ROLES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                              </select>
                            ) : ROLE_LABELS[member.role]}
                          </td>
                          <td><Badge status={member.status === "ACTIVE" ? "Active" : "Suspended"} /></td>
                          <td>{date.format(new Date(member.joinedAt))}</td>
                          <td>{canChange ? (
                            <div className={s.actions}>
                              <Button disabled={busy} onClick={() => void updateMember(member, { status: member.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })}>
                                {member.status === "ACTIVE" ? "Suspend" : "Reactivate"}
                              </Button>
                              <Button disabled={busy} onClick={() => { setChangeError(""); setConfirmation({ kind: "member", member }); }}>
                                Remove
                              </Button>
                            </div>
                          ) : "—"}</td>
                        </tr>
                      );
                    })}
                    {team.invitations.map((invitation) => (
                      <tr key={invitation.id}>
                        <th scope="row">{invitation.email}</th>
                        <td>{ROLE_LABELS[invitation.role]}</td>
                        <td><Badge status="Invited" /></td>
                        <td>Expires {date.format(new Date(invitation.expiresAt))}</td>
                        <td>
                          <div className={s.actions}>
                            <Button disabled={busy} onClick={() => void invite(invitation.email, invitation.role)}>New link</Button>
                            <Button disabled={busy} onClick={() => { setChangeError(""); setConfirmation({ kind: "invitation", invitation }); }}>Revoke</Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {changeError && !confirmation && <p className={s.settingsError} role="alert">{changeError}</p>}
          </>
        )}
      </Panel>
      {canTransfer && team && (
        <Panel className={s.settingsPanel}>
          <h2>Transfer ownership</h2>
          <p>A publication has one Owner. The person you choose becomes the Owner, and you become an Admin.</p>
          {successors.length ? (
            <form onSubmit={(event) => {
              event.preventDefault();
              const userId = new FormData(event.currentTarget).get("owner");
              const member = successors.find((entry) => entry.userId === userId);
              if (!member) return;
              setChangeError("");
              setConfirmation({ kind: "transfer", member });
            }}>
              <fieldset className={s.plainFieldset + " " + s.settingsInvite} disabled={busy}>
                <Field label="New owner">
                  <select name="owner" required defaultValue="">
                    <option value="" disabled>Choose a team member</option>
                    {successors.map((member) => (
                      <option key={member.userId} value={member.userId}>
                        {displayName(member)} ({ROLE_LABELS[member.role]})
                      </option>
                    ))}
                  </select>
                </Field>
                <div className={s.actions}>
                  <Button type="submit">Transfer ownership</Button>
                </div>
              </fieldset>
            </form>
          ) : <p>Invite someone first. You can transfer ownership to anyone active on your team.</p>}
        </Panel>
      )}
      {confirmation && (
        <Modal title={dialog!.title} onClose={() => { if (!busy) setConfirmation(undefined); }}>
          <p className={s.settingsDialogText}>{dialog!.text}</p>
          {changeError && <p className={s.settingsError} role="alert">{changeError}</p>}
          <div className={s.formActions}>
            <Button disabled={busy} onClick={() => setConfirmation(undefined)}>Cancel</Button>
            <Button disabled={busy} variant="danger" onClick={confirmation.kind === "transfer" ? transferOwnership : remove}>{dialog!.action}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
