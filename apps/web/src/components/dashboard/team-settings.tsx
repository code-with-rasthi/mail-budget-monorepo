"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useAccount } from "@/dashboard/account";
import { initials } from "@/dashboard/model";
import { useDashboard } from "@/dashboard/store";
import { api, type ApiError } from "@/lib/api";
import { Badge, Button, Field, Modal, Panel } from "./ui";
import s from "./dashboard.module.css";

const roles = { OWNER: "Owner", ADMIN: "Admin", EDITOR: "Editor", WRITER: "Writer" } as const;
type Role = keyof typeof roles;
type TeamMember = {
  userId: string;
  name: string | null;
  email: string;
  avatarUrl: string | null;
  role: Role;
  status: "ACTIVE" | "SUSPENDED";
  joinedAt: string;
};
type Invitation = { id: string; email: string; role: Role; expiresAt: string };
type Team = { members: TeamMember[]; invitations: Invitation[]; emailDeliveryAvailable: boolean };
type Confirmation = { kind: "member"; member: TeamMember } | { kind: "invitation"; invitation: Invitation };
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

export function TeamSettings() {
  const { publication, notify } = useDashboard();
  const { me } = useAccount();
  const canManage = publication.permissions?.includes("members.manage")
    ?? (publication.role === "Owner" || publication.role === "Admin");
  const assignable = (Object.keys(roles) as Role[]).filter((role) =>
    role !== "OWNER" || publication.role === "Owner",
  );
  const path = "/publications/" + encodeURIComponent(publication.id);
  const [team, setTeam] = useState<Team>();
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [changeError, setChangeError] = useState("");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ email: string; url: string }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();

  useEffect(() => {
    let active = true;
    Promise.all([
      listMembers(path + "/members"),
      canManage ? api<{ items: Invitation[]; emailDeliveryAvailable: boolean }>(path + "/invitations")
        : { items: [], emailDeliveryAvailable: false },
    ]).then(([members, { items, emailDeliveryAvailable }]) => {
      if (active) setTeam({ members, invitations: items, emailDeliveryAvailable });
    }).catch((error: ApiError) => {
      if (active) setLoadError(error.message);
    });
    return () => { active = false; };
  }, [attempt, canManage, path]);

  async function invite(email: string, role: Role, form?: HTMLFormElement, sendEmail = false) {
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
    void invite(String(form.get("email")), form.get("role") as Role, event.currentTarget, sendEmail);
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
    if (!confirmation || busy) return;
    setBusy(true);
    setChangeError("");
    try {
      if (confirmation.kind === "member") {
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

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      notify("Invitation link copied.");
    } catch {
      notify("Select the invitation link to copy it.");
    }
  }

  return (
    <div className={s.settingsStack}>
      {canManage && (
        <Panel className={s.settingsPanel}>
          <h2>Invite a team member</h2>
          <p>Invitees must verify that they own the email address you enter.</p>
          <form onSubmit={submitInvitation}>
            <fieldset className={s.plainFieldset + " " + s.settingsInvite} disabled={busy || !team}>
              <Field label="Email address">
                <input type="email" name="email" required maxLength={254} placeholder="name@example.com" />
              </Field>
              <Field label="Role">
                <span className={s.settingsRoleSelect}>
                  <select name="role" defaultValue="WRITER">
                    {assignable.map((role) => <option key={role} value={role}>{roles[role]}</option>)}
                  </select>
                </span>
              </Field>
              <div className={s.actions}>
                <Button variant="primary" type="submit">Create invite link</Button>
                {team?.emailDeliveryAvailable && <Button type="submit" value="email">Send invitation email</Button>}
              </div>
            </fieldset>
          </form>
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
      )}
      <Panel className={s.settingsPanel}>
        <h2>Members</h2>
        {loadError ? (
          <>
            <p className={s.settingsError} role="alert">{loadError}</p>
            <Button onClick={() => { setLoadError(""); setAttempt((value) => value + 1); }}>Try again</Button>
          </>
        ) : !team ? <p role="status">Loading team members…</p> : (
          <>
            <p>{team.members.filter(({ status }) => status === "ACTIVE").length} active
              {canManage && ` · ${team.invitations.length} pending invitations`}
            </p>
            {!team.members.length && !team.invitations.length ? (
              <div className={s.settingsEmpty}><h3>No team members yet</h3><p>Invitations and members will appear here.</p></div>
            ) : (
              <div className={s.tableScroll} role="region" aria-label="Team member list" tabIndex={0}>
                <table className={s.table + " " + s.settingsTeamTable}>
                  <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Joined</th>{canManage && <th scope="col">Actions</th>}</tr></thead>
                  <tbody>
                    {team.members.map((member) => {
                      const name = member.name || member.email;
                      const canChange = canManage && me.id !== member.userId && (member.role !== "OWNER" || publication.role === "Owner");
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
                              <span className={s.settingsRoleSelect}>
                                <select className={s.select} aria-label={"Role for " + name} value={member.role} disabled={busy}
                                  onChange={(event) => void updateMember(member, { role: event.target.value as Role })}>
                                  {assignable.map((role) => <option key={role} value={role}>{roles[role]}</option>)}
                                </select>
                              </span>
                            ) : roles[member.role]}
                          </td>
                          <td><Badge status={member.status === "ACTIVE" ? "Active" : "Suspended"} /></td>
                          <td>{date.format(new Date(member.joinedAt))}</td>
                          {canManage && <td>{canChange ? (
                            <div className={s.actions}>
                              <Button disabled={busy} onClick={() => void updateMember(member, { status: member.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })}>
                                {member.status === "ACTIVE" ? "Suspend" : "Reactivate"}
                              </Button>
                              <Button disabled={busy} onClick={() => { setChangeError(""); setConfirmation({ kind: "member", member }); }}>
                                Remove
                              </Button>
                            </div>
                          ) : "—"}</td>}
                        </tr>
                      );
                    })}
                    {team.invitations.map((invitation) => (
                      <tr key={invitation.id}>
                        <th scope="row">{invitation.email}</th>
                        <td>{roles[invitation.role]}</td>
                        <td><Badge status="Invited" /></td>
                        <td>Expires {date.format(new Date(invitation.expiresAt))}</td>
                        <td>
                          {(invitation.role !== "OWNER" || publication.role === "Owner") && (
                            <div className={s.actions}>
                              <Button disabled={busy} onClick={() => void invite(invitation.email, invitation.role)}>New link</Button>
                              <Button disabled={busy} onClick={() => { setChangeError(""); setConfirmation({ kind: "invitation", invitation }); }}>Revoke</Button>
                            </div>
                          )}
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
      {confirmation && (
        <Modal title={confirmation.kind === "member" ? "Remove team member?" : "Revoke invitation?"}
          onClose={() => { if (!busy) setConfirmation(undefined); }}>
          <p className={s.settingsDialogText}>{confirmation.kind === "member"
            ? (confirmation.member.name || confirmation.member.email) + " will lose access to this publication."
            : "The invitation for " + confirmation.invitation.email + " will stop working."}</p>
          {changeError && <p className={s.settingsError} role="alert">{changeError}</p>}
          <div className={s.formActions}>
            <Button disabled={busy} onClick={() => setConfirmation(undefined)}>Cancel</Button>
            <Button disabled={busy} variant="danger" onClick={remove}>{confirmation.kind === "member" ? "Remove member" : "Revoke invitation"}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
