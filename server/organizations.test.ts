import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Express } from "express";
import { createApp } from "./index.js";
import type { Database } from "./db.js";
import { cleanupTestDb, createTestDb, type TestDatabase } from "./test/db.js";

async function signup(app: Express, email: string, firstName: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/signup").send({ email, firstName, password: "password123" }).expect(201);
  return agent;
}

describe("organization API", () => {
  let testDb: TestDatabase;
  let db: Database;
  beforeEach(async () => { testDb = await createTestDb(); db = testDb.db; });
  afterEach(async () => { await cleanupTestDb(testDb); });

  it("locks the organization membership parent before writing a team membership", async () => {
    const functionRow = await db.prepare(
      "SELECT pg_get_functiondef('enforce_organization_membership_relationships'::regproc) AS definition",
    ).get() as { definition: string };
    expect(functionRow.definition).toContain("FOR KEY SHARE");
  });

  it("requires acceptance, preserves roles, and isolates organizations", async () => {
    const app = createApp(db);
    const owner = await signup(app, "owner@example.com", "Owner");
    const member = await signup(app, "member@example.com", "Member");
    const created = await owner.post("/api/organizations").send({ name: "Munich Random Team" }).expect(201);
    const organizationId = created.body.organization.id;
    const team = await owner.post(`/api/organizations/${organizationId}/teams`).send({ name: "Women" }).expect(201);
    const invitation = await owner.post(`/api/organizations/${organizationId}/invitations`).send({ email: "member@example.com", teams: [{ teamId: team.body.team.id, role: "viewer" }] }).expect(201);
    const token = String(invitation.body.invitation.link).split("/").pop();
    await member.get("/api/organizations").expect(200).expect((response) => expect(response.body.organizations).toHaveLength(0));
    await request(app).get(`/api/organization-invites/${token}`).expect(200).expect((response) => {
      expect(response.body.invitation).toMatchObject({ organizationName: "Munich Random Team", organizationRole: "member" });
      expect(response.body.invitation.teams).toEqual([{ id: team.body.team.id, name: "Women", role: "viewer" }]);
    });
    await member.post(`/api/organization-invites/${token}`).expect(200).expect((response) => expect(response.body.organization.role).toBe("member"));
    await member.post(`/api/organization-invites/${token}`).expect(404);
    const ownerDetail = await owner.get(`/api/organizations/${organizationId}`).expect(200);
    expect(ownerDetail.body.invitations[0].teams).toEqual([{ id: team.body.team.id, name: "Women", role: "viewer" }]);
    const memberId = ownerDetail.body.members.find((item: { email: string }) => item.email === "member@example.com").id;
    await owner.patch(`/api/organizations/${organizationId}/teams/${team.body.team.id}`).send({ userId: memberId, role: "admin" }).expect(200);
    const memberDetail = await member.get(`/api/organizations/${organizationId}`).expect(200);
    expect(memberDetail.body.teams.find((item: { id: number }) => item.id === team.body.team.id).current_user_role).toBe("admin");
    await member.get(`/api/organizations/${organizationId}/teams/${team.body.team.id}/invitations`).expect(200).expect((response) => {
      expect(response.body.invitations).toHaveLength(1);
    });
    await owner.post(`/api/organizations/${organizationId}/invitations/${invitation.body.invitation.id}/regenerate`).expect(404);
    const orgAdminInvite = await owner.post(`/api/organizations/${organizationId}/invitations`).send({ email: "admin-candidate@example.com", organizationRole: "admin", teams: [{ teamId: team.body.team.id, role: "viewer" }] }).expect(201);
    await member.post(`/api/organizations/${organizationId}/invitations/${orgAdminInvite.body.invitation.id}/revoke`).expect(403);
    await owner.patch(`/api/organizations/${organizationId}/members/${memberId}`).send({ role: "admin" }).expect(200);
    await member.post(`/api/organizations/${organizationId}/leave`).expect(200);
    await member.get(`/api/organizations/${organizationId}`).expect(404);
    const reinvite = await owner.post(`/api/organizations/${organizationId}/invitations`).send({ email: "member@example.com", teams: [{ teamId: team.body.team.id, role: "viewer" }] }).expect(201);
    await member.post(`/api/organization-invites/${String(reinvite.body.invitation.link).split("/").pop()}`).expect(200);
    await member.get(`/api/organizations/${organizationId}`).expect(200).expect((response) => {
      expect(response.body.capability.organizationRole).toBe("member");
      expect(response.body.teams.find((item:{id:number}) => item.id === team.body.team.id).current_user_role).toBe("viewer");
    });
  });

  it("protects the single owner and supports ownership transfer", async () => {
    const app = createApp(db); const owner=await signup(app,"owner2@example.com","Owner"); const admin=await signup(app,"admin2@example.com","Admin");
    const created=await owner.post("/api/organizations").send({name:"Tier One"}).expect(201); const id=created.body.organization.id;
    const invite=await owner.post(`/api/organizations/${id}/invitations`).send({email:"admin2@example.com",organizationRole:"admin"}).expect(201);
    await admin.post(`/api/organization-invites/${String(invite.body.invitation.link).split("/").pop()}`).expect(200);
    const detail=await owner.get(`/api/organizations/${id}`).expect(200); const adminId=detail.body.members.find((item:{email:string})=>item.email==="admin2@example.com").id;
    await owner.post(`/api/organizations/${id}/leave`).expect(409);
    await owner.patch(`/api/organizations/${id}/members/${(await owner.get(`/api/organizations/${id}`).expect(200)).body.members.find((item:{email:string})=>item.email==="owner2@example.com").id}`).send({role:"admin"}).expect(409);
    await admin.delete(`/api/organizations/${id}/members/${(await owner.get(`/api/organizations/${id}`).expect(200)).body.members.find((item:{email:string})=>item.email==="owner2@example.com").id}`).expect(409);
    await owner.post(`/api/organizations/${id}/transfer-ownership`).send({userId:adminId}).expect(200);
    await owner.post(`/api/organizations/${id}/leave`).expect(200);
  });

  it("allows organization admins to delete organization content but never duplicate it", async () => {
    const app = createApp(db);
    const owner = await signup(app, "content-owner@example.com", "Owner");
    const viewer = await signup(app, "content-viewer@example.com", "Viewer");
    const ownerRow = await db.prepare("SELECT id FROM users WHERE email_normalized=?").get("content-owner@example.com") as {id:number};
    const organization = await owner.post("/api/organizations").send({ name: "Content Club" }).expect(201);
    const organizationId = organization.body.organization.id;
    const team = await owner.post(`/api/organizations/${organizationId}/teams`).send({ name: "Mixed" }).expect(201);
    const teamId = team.body.team.id;
    const viewerTeam = await owner.post(`/api/organizations/${organizationId}/teams`).send({ name: "Youth" }).expect(201);
    const play = await db.prepare(`INSERT INTO plays (organization_id,owning_team_id,creator_user_id,stable_id,name,play_data_json,schema_version,is_starred) VALUES (?,?,?,?,?,'{}',1,0)`).run(organizationId, teamId, ownerRow.id, "org-play", "Organization Play");
    const playbook = await db.prepare(`INSERT INTO playbooks (organization_id,owning_team_id,creator_user_id,stable_id,name,playbook_data_json,schema_version) VALUES (?,?,?,?,?,'{}',1)`).run(organizationId, teamId, ownerRow.id, "org-book", "Organization Book");
    await owner.post(`/api/plays/${play.lastInsertRowid}/duplicate`).send({ name: "Copy" }).expect(403);
    await owner.post(`/api/playbooks/${playbook.lastInsertRowid}/duplicate`).send({ name: "Copy" }).expect(403);
    await owner.put(`/api/organizations/${organizationId}/content/plays/${play.lastInsertRowid}/viewer-teams`).send({ teamIds: [viewerTeam.body.team.id] }).expect(200);
    await owner.put(`/api/organizations/${organizationId}/content/playbooks/${playbook.lastInsertRowid}/viewer-teams`).send({ teamIds: [viewerTeam.body.team.id] }).expect(200);
    const viewerInvite = await owner.post(`/api/organizations/${organizationId}/invitations`).send({ email: "content-viewer@example.com", teams: [{ teamId: viewerTeam.body.team.id, role: "viewer" }] }).expect(201);
    await viewer.post(`/api/organization-invites/${String(viewerInvite.body.invitation.link).split("/").pop()}`).expect(200);
    await viewer.get(`/api/plays?organizationId=${organizationId}&teamId=${viewerTeam.body.team.id}`).expect(200).expect((response) => {
      expect(response.body.plays.map((item: { id: number }) => item.id)).toEqual([Number(play.lastInsertRowid)]);
    });
    await viewer.get(`/api/playbooks?organizationId=${organizationId}&teamId=${viewerTeam.body.team.id}`).expect(200).expect((response) => {
      expect(response.body.playbooks.map((item: { id: number }) => item.id)).toEqual([Number(playbook.lastInsertRowid)]);
    });
    await viewer.get(`/api/organizations/${organizationId}/content`).expect(200).expect((response) => {
      expect(response.body.plays).toHaveLength(1);
      expect(response.body.playbooks).toHaveLength(1);
    });
    const content = await owner.get(`/api/organizations/${organizationId}/content`).expect(200);
    expect(content.body.plays[0].viewer_team_ids).toEqual([viewerTeam.body.team.id]);
    expect(content.body.playbooks[0].viewer_team_ids).toEqual([viewerTeam.body.team.id]);
    await owner.post(`/api/organizations/${organizationId}/teams/${viewerTeam.body.team.id}/archive`).expect(200);
    await viewer.get(`/api/organizations/${organizationId}/content`).expect(200).expect((response) => {
      expect(response.body.plays).toHaveLength(0);
      expect(response.body.playbooks).toHaveLength(0);
    });
    await owner.delete(`/api/plays/${play.lastInsertRowid}`).expect(200);
    await owner.delete(`/api/playbooks/${playbook.lastInsertRowid}`).expect(200);
  });

  it("rejects wrong-account, revoked, and expired invitation acceptance", async () => {
    const app = createApp(db);
    const owner = await signup(app, "invite-owner@example.com", "Owner");
    const invitee = await signup(app, "invitee@example.com", "Invitee");
    const wrong = await signup(app, "wrong@example.com", "Wrong");
    const organization = await owner.post("/api/organizations").send({ name: "Invite Club" }).expect(201);
    const organizationId = organization.body.organization.id;
    const created = await owner.post(`/api/organizations/${organizationId}/invitations`).send({ email: "invitee@example.com" }).expect(201);
    const token = String(created.body.invitation.link).split("/").pop();
    await wrong.post(`/api/organization-invites/${token}`).expect(403);
    await owner.post(`/api/organizations/${organizationId}/invitations/${created.body.invitation.id}/revoke`).expect(200);
    await invitee.post(`/api/organization-invites/${token}`).expect(404);
    const expired = await owner.post(`/api/organizations/${organizationId}/invitations`).send({ email: "invitee@example.com" }).expect(201);
    await db.prepare("UPDATE organization_invitations SET expires_at=now() - interval '1 second' WHERE id=?").run(expired.body.invitation.id);
    await invitee.post(`/api/organization-invites/${String(expired.body.invitation.link).split("/").pop()}`).expect(404);
  });

  it("does not grant content access from a stale team membership without organization membership", async () => {
    const app = createApp(db);
    const owner = await signup(app, "stale-owner@example.com", "Owner");
    const member = await signup(app, "stale-member@example.com", "Member");
    const ownerRow = await db.prepare("SELECT id FROM users WHERE email_normalized=?").get("stale-owner@example.com") as {id:number};
    const memberRow = await db.prepare("SELECT id FROM users WHERE email_normalized=?").get("stale-member@example.com") as {id:number};
    const organization = await owner.post("/api/organizations").send({name:"Stale Club"}).expect(201);
    const organizationId = organization.body.organization.id;
    const team = await owner.post(`/api/organizations/${organizationId}/teams`).send({name:"Active Team"}).expect(201);
    const teamId = team.body.team.id;
    const play = await db.prepare("INSERT INTO plays (organization_id,owning_team_id,creator_user_id,stable_id,name,play_data_json,schema_version,is_starred) VALUES (?,?,?,?,?,'{}',1,0)").run(organizationId,teamId,ownerRow.id,"stale-play","Stale Play");
    const playbook = await db.prepare("INSERT INTO playbooks (organization_id,owning_team_id,creator_user_id,stable_id,name,playbook_data_json,schema_version) VALUES (?,?,?,?,?,'{}',1)").run(organizationId,teamId,ownerRow.id,"stale-book","Stale Book");
    const invite = await owner.post(`/api/organizations/${organizationId}/invitations`).send({email:"stale-member@example.com",teams:[{teamId,role:"viewer"}]}).expect(201);
    await member.post(`/api/organization-invites/${String(invite.body.invitation.link).split("/").pop()}`).expect(200);
    await db.prepare("DELETE FROM organization_memberships WHERE organization_id=? AND user_id=?").run(organizationId,memberRow.id);
    await db.exec("ALTER TABLE team_memberships DISABLE TRIGGER team_memberships_organization_match");
    await db.prepare("INSERT INTO team_memberships (team_id,user_id,role) VALUES (?,?, 'viewer')").run(teamId,memberRow.id);
    await db.exec("ALTER TABLE team_memberships ENABLE TRIGGER team_memberships_organization_match");
    await member.get(`/api/plays/${play.lastInsertRowid}`).expect(404);
    await member.get(`/api/playbooks/${playbook.lastInsertRowid}`).expect(404);
  });
});
