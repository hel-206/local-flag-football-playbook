import crypto from "node:crypto";
import express, { type Response } from "express";
import { z } from "zod";
import { type AuthenticatedRequest, type SessionUser } from "./auth/session.js";
import type { Database } from "./db.js";
import { normalizeEmail, respondForbidden, respondNotFound } from "./sharing.js";
import { validatePlayData } from "./plays/schema.js";
import { validatePlaybookData } from "./playbooks/schema.js";
import { createStableId } from "./importExport.js";

type OrganizationRole = "owner" | "admin" | "member";
type TeamRole = "admin" | "playmaker" | "viewer";
const organizationRoleSchema = z.enum(["admin", "member"]);
const teamRoleSchema = z.enum(["admin", "playmaker", "viewer"]);
const idSchema = z.coerce.number().int().positive();

export interface OrganizationCapability {
  organizationId: number;
  organizationRole: OrganizationRole;
  teamRole: TeamRole | null;
  isOrgAdmin: boolean;
  canManageOrganization: boolean;
  canManageTeam: boolean;
  canCreatePlay: boolean;
}

function token(): string { return crypto.randomBytes(32).toString("base64url"); }
function hash(value: string): string { return crypto.createHash("sha256").update(value).digest("hex"); }
function requireUser(req: AuthenticatedRequest, res: Response): SessionUser | null {
  if (!req.user) { res.status(401).json({ ok: false, error: "Sign in required", code: "UNAUTHORIZED" }); return null; }
  return req.user;
}

export async function organizationCapability(db: Database, organizationId: number, user: SessionUser, teamId?: number | null): Promise<OrganizationCapability | null> {
  const membership = await db.prepare("SELECT role FROM organization_memberships WHERE organization_id = ? AND user_id = ?")
    .get(organizationId, user.id) as { role: OrganizationRole } | undefined;
  if (!membership) return null;
  const teamMembership = teamId ? await db.prepare("SELECT role FROM team_memberships WHERE team_id = ? AND user_id = ?")
    .get(teamId, user.id) as { role: TeamRole } | undefined : undefined;
  const isOrgAdmin = membership.role === "owner" || membership.role === "admin";
  return { organizationId, organizationRole: membership.role, teamRole: teamMembership?.role ?? null, isOrgAdmin, canManageOrganization: isOrgAdmin, canManageTeam: isOrgAdmin || teamMembership?.role === "admin", canCreatePlay: isOrgAdmin || teamMembership?.role === "admin" || teamMembership?.role === "playmaker" };
}

async function teamInOrganization(db: Database, teamId: number, organizationId: number): Promise<boolean> {
  return Boolean(await db.prepare("SELECT id FROM teams WHERE id = ? AND organization_id = ? AND archived_at IS NULL").get(teamId, organizationId));
}

export function createOrganizationsRouter(db: Database) {
  const router = express.Router();
  router.get("/", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return;
    const organizations = await db.prepare(`SELECT o.id, o.name, m.role, o.created_at, o.updated_at FROM organizations o JOIN organization_memberships m ON m.organization_id = o.id WHERE m.user_id = ? ORDER BY o.name`).all(user.id);
    return res.json({ ok: true, organizations });
  });
  router.post("/", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return;
    const parsed = z.object({ name: z.string().trim().min(1).max(255) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ ok: false, error: "Invalid organization name", code: "INVALID_INPUT" });
    const now = new Date().toISOString();
    const create = db.transaction(async () => {
      const result = await db.prepare("INSERT INTO organizations (name, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, ?)").run(parsed.data.name, user.id, now, now);
      const id = Number(result.lastInsertRowid);
      await db.prepare("INSERT INTO organization_memberships (organization_id, user_id, role, created_at, updated_at) VALUES (?, ?, 'owner', ?, ?)").run(id, user.id, now, now);
      return id;
    });
    const id = await create(); return res.status(201).json({ ok: true, organization: { id, name: parsed.data.name, role: "owner" } });
  });
  router.get("/:organizationId", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return; const organizationId = Number(req.params.organizationId);
    const capability = await organizationCapability(db, organizationId, user); if (!capability) return respondNotFound(res);
    const [organization, teams, members, invitations] = await Promise.all([
      db.prepare("SELECT id, name, created_at, updated_at FROM organizations WHERE id = ?").get(organizationId),
      db.prepare(
        `SELECT t.id, t.name, t.archived_at, t.created_at, t.updated_at,
                tm.role AS current_user_role
         FROM teams t
         LEFT JOIN team_memberships tm ON tm.team_id = t.id AND tm.user_id = ?
         WHERE t.organization_id = ?
         ORDER BY t.archived_at NULLS FIRST, t.name`,
      ).all(user.id, organizationId),
      capability.canManageOrganization ? db.prepare("SELECT u.id, u.email, u.first_name, m.role FROM organization_memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=? ORDER BY u.email").all(organizationId) : Promise.resolve([]),
      capability.canManageOrganization ? db.prepare(
        `SELECT i.id, i.invited_email, i.organization_role, i.expires_at, i.revoked_at, i.accepted_at,
                COALESCE((
                  SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'role', it.role) ORDER BY t.name)
                  FROM organization_invitation_teams it
                  JOIN teams t ON t.id=it.team_id
                  WHERE it.invitation_id=i.id
                ), '[]'::json) AS teams
         FROM organization_invitations i
         WHERE i.organization_id=?
         ORDER BY i.created_at DESC`,
      ).all(organizationId) : Promise.resolve([]),
    ]);
    const invitationDetails = (invitations as Array<Record<string, unknown>>).map((invitation) => ({
      ...invitation,
      teams: typeof invitation.teams === "string" ? JSON.parse(invitation.teams) : invitation.teams ?? [],
    }));
    return res.json({ ok: true, organization, capability, teams, members, invitations: invitationDetails });
  });
  router.post("/:organizationId/teams", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return; const organizationId = Number(req.params.organizationId);
    const cap = await organizationCapability(db, organizationId, user); if (!cap?.canManageOrganization) return respondForbidden(res);
    const parsed = z.object({ name: z.string().trim().min(1).max(255) }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ ok:false, error:"Invalid team", code:"INVALID_INPUT" });
    const result = await db.prepare("INSERT INTO teams (organization_id, name) VALUES (?, ?)").run(organizationId, parsed.data.name);
    return res.status(201).json({ ok:true, team:{ id:Number(result.lastInsertRowid), name:parsed.data.name } });
  });
  router.get("/:organizationId/teams/:teamId/members", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return;
    const organizationId = Number(req.params.organizationId), teamId = Number(req.params.teamId);
    if (!Number.isInteger(organizationId) || !Number.isInteger(teamId) || !await teamInOrganization(db, teamId, organizationId)) return respondNotFound(res);
    const cap = await organizationCapability(db, organizationId, user, teamId); if (!cap?.canManageTeam) return respondForbidden(res);
    const members = await db.prepare(`SELECT u.id,u.email,u.first_name,tm.role FROM team_memberships tm JOIN users u ON u.id=tm.user_id WHERE tm.team_id=? ORDER BY u.email`).all(teamId);
    return res.json({ ok: true, members });
  });
  router.patch("/:organizationId/teams/:teamId", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req,res); if (!user) return; const organizationId=Number(req.params.organizationId), teamId=Number(req.params.teamId);
    const cap=await organizationCapability(db, organizationId,user,teamId); if (!cap?.canManageTeam || !await teamInOrganization(db,teamId,organizationId)) return respondForbidden(res);
    const parsed=z.object({ userId:idSchema, role:teamRoleSchema }).safeParse(req.body); if(!parsed.success) return res.status(400).json({ok:false,error:"Invalid membership",code:"INVALID_INPUT"});
    let membershipExists = false;
    const upsert = db.transaction(async () => {
      const member = await db.prepare("SELECT user_id FROM organization_memberships WHERE organization_id=? AND user_id=? FOR KEY SHARE").get(organizationId, parsed.data.userId);
      if (!member) return;
      membershipExists = true;
      await db.prepare(`INSERT INTO team_memberships (team_id,user_id,role) VALUES (?,?,?) ON CONFLICT (team_id,user_id) DO UPDATE SET role=EXCLUDED.role, updated_at=now()`).run(teamId,parsed.data.userId,parsed.data.role);
    });
    await upsert();
    if (!membershipExists) return res.status(409).json({ok:false,error:"User is no longer an organization member",code:"MEMBERSHIP_CONFLICT"});
    return res.json({ok:true});
  });
  router.delete("/:organizationId/teams/:teamId/members/:userId", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return;
    const organizationId = Number(req.params.organizationId), teamId = Number(req.params.teamId), memberId = Number(req.params.userId);
    if (!Number.isInteger(organizationId) || !Number.isInteger(teamId) || !Number.isInteger(memberId) || !await teamInOrganization(db, teamId, organizationId)) return respondNotFound(res);
    const cap = await organizationCapability(db, organizationId, user, teamId); if (!cap?.canManageTeam) return respondForbidden(res);
    await db.prepare("DELETE FROM team_memberships WHERE team_id=? AND user_id=?").run(teamId, memberId);
    return res.json({ ok: true });
  });
  router.patch("/:organizationId/members/:userId", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return;
    const organizationId = Number(req.params.organizationId), memberId = Number(req.params.userId);
    if (!Number.isInteger(organizationId) || !Number.isInteger(memberId)) return respondNotFound(res);
    const parsed = z.object({ role: organizationRoleSchema }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ ok:false,error:"Invalid organization role",code:"INVALID_INPUT" });
    let outcome: string = "missing";
    const update = db.transaction(async () => {
      const rows = await db.prepare("SELECT user_id,role FROM organization_memberships WHERE organization_id=? AND user_id IN (?,?) FOR UPDATE").all(organizationId,user.id,memberId) as Array<{user_id:number;role:OrganizationRole}>;
      const actor = rows.find((row) => row.user_id === user.id);
      const target = rows.find((row) => row.user_id === memberId);
      if (actor?.role !== "owner" && actor?.role !== "admin") { outcome="forbidden"; return; }
      if (!target) { outcome="missing"; return; }
      if (target.role === "owner") { outcome="owner"; return; }
      const result = await db.prepare("UPDATE organization_memberships SET role=?,updated_at=now() WHERE organization_id=? AND user_id=? AND role <> 'owner'").run(parsed.data.role,organizationId,memberId);
      outcome = result.changes === 1 ? "ok" : "owner";
    });
    await update();
    if (outcome === "forbidden") return respondForbidden(res);
    if (outcome === "missing") return respondNotFound(res);
    if (outcome === "owner") return res.status(409).json({ok:false,error:"Transfer ownership instead of changing the owner role",code:"OWNER_PROTECTED"});
    return res.json({ok:true});
  });
  router.delete("/:organizationId/members/:userId", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req,res); if (!user) return; const organizationId=Number(req.params.organizationId), memberId=Number(req.params.userId);
    if (!Number.isInteger(organizationId) || !Number.isInteger(memberId)) return respondNotFound(res);
    let outcome: string = "missing";
    const remove=db.transaction(async()=>{const rows=await db.prepare("SELECT user_id,role FROM organization_memberships WHERE organization_id=? AND user_id IN (?,?) FOR UPDATE").all(organizationId,user.id,memberId) as Array<{user_id:number;role:OrganizationRole}>;const actor=rows.find((row)=>row.user_id===user.id);const target=rows.find((row)=>row.user_id===memberId);if(actor?.role!=="owner"&&actor?.role!=="admin"){outcome="forbidden";return;}if(!target){outcome="missing";return;}if(target.role==="owner"){outcome="owner";return;}const removed=await db.prepare("DELETE FROM organization_memberships WHERE organization_id=? AND user_id=? AND role <> 'owner'").run(organizationId,memberId);outcome=removed.changes===1?"ok":"owner";});await remove();if(outcome==="forbidden")return respondForbidden(res);if(outcome==="missing")return respondNotFound(res);if(outcome==="owner")return res.status(409).json({ok:false,error:"Transfer ownership before removing the owner",code:"OWNER_PROTECTED"});return res.json({ok:true});
  });
  router.post("/:organizationId/invitations", async (req: AuthenticatedRequest,res) => {
    const user=requireUser(req,res); if(!user)return; const organizationId=Number(req.params.organizationId);
    const parsed=z.object({email:z.string().email(),organizationRole:organizationRoleSchema.optional(),teams:z.array(z.object({teamId:idSchema,role:teamRoleSchema})).default([])}).safeParse(req.body); if(!parsed.success)return res.status(400).json({ok:false,error:"Invalid invitation",code:"INVALID_INPUT"});
    const teamIds=parsed.data.teams.map(({teamId})=>teamId); const cap=await organizationCapability(db,organizationId,user,teamIds[0]);
    const orgInvite=(parsed.data.organizationRole ?? "member") === "admin";
    if (!(cap?.canManageOrganization || (!orgInvite && teamIds.length>0 && teamIds.every((teamId)=>cap?.canManageTeam && teamId===teamIds[0])))) return respondForbidden(res);
    if (!cap?.canManageOrganization && teamIds.some((teamId)=>teamId!==teamIds[0])) return respondForbidden(res);
    if (!(await Promise.all(teamIds.map((id)=>teamInOrganization(db,id,organizationId)))).every(Boolean)) return res.status(400).json({ok:false,error:"Invalid team",code:"INVALID_INPUT"});
    const raw=token(), now=new Date(), expiresAt=new Date(now.getTime()+14*24*60*60*1000).toISOString();
    const create=db.transaction(async()=>{ const result=await db.prepare("INSERT INTO organization_invitations (organization_id,invited_by_user_id,invited_email,invited_email_normalized,organization_role,token_hash,expires_at) VALUES (?,?,?,?,?,?,?)").run(organizationId,user.id,parsed.data.email.trim(),normalizeEmail(parsed.data.email),parsed.data.organizationRole ?? "member",hash(raw),expiresAt); const id=Number(result.lastInsertRowid); for(const team of parsed.data.teams) await db.prepare("INSERT INTO organization_invitation_teams (invitation_id,team_id,role) VALUES (?,?,?)").run(id,team.teamId,team.role); return id; });
    const id=await create(); const origin=req.get("origin") ?? `${req.protocol}://${req.get("host")}`; return res.status(201).json({ok:true,invitation:{id,email:parsed.data.email,expiresAt,link:`${origin}/organization-invite/${raw}`}});
  });
  const canManageInvitation = async (organizationId: number, invitationId: number, user: SessionUser) => {
    const cap = await organizationCapability(db, organizationId, user); if (cap?.canManageOrganization) return true;
    const invitation = await db.prepare(
      `SELECT i.organization_role, it.team_id, t.archived_at
       FROM organization_invitations i
       JOIN organization_invitation_teams it ON it.invitation_id=i.id
       JOIN teams t ON t.id=it.team_id
       WHERE i.id=? AND i.organization_id=?`,
    ).all(invitationId, organizationId) as Array<{
      organization_role: Exclude<OrganizationRole, "owner">;
      team_id: number;
      archived_at: string | null;
    }>;
    if (invitation.length !== 1 || invitation[0].organization_role !== "member" || invitation[0].archived_at) return false;
    const teamCap = await organizationCapability(db, organizationId, user, invitation[0].team_id);
    return teamCap?.teamRole === "admin";
  };
  router.get("/:organizationId/teams/:teamId/invitations", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const organizationId = Number(req.params.organizationId);
    const teamId = Number(req.params.teamId);
    if (!Number.isInteger(organizationId) || !Number.isInteger(teamId) || !await teamInOrganization(db, teamId, organizationId)) {
      return respondNotFound(res);
    }
    const cap = await organizationCapability(db, organizationId, user, teamId);
    if (!cap?.canManageTeam) return respondForbidden(res);
    const invitations = await db.prepare(
      `SELECT i.id, i.invited_email, i.organization_role, i.expires_at, i.revoked_at, i.accepted_at,
              it.role AS team_role
       FROM organization_invitations i
       JOIN organization_invitation_teams it ON it.invitation_id = i.id
       WHERE i.organization_id = ? AND it.team_id = ?
       ORDER BY i.created_at DESC`,
    ).all(organizationId, teamId);
    return res.json({ ok: true, invitations });
  });
  router.post("/:organizationId/invitations/:invitationId/revoke", async(req:AuthenticatedRequest,res)=>{const user=requireUser(req,res);if(!user)return;const organizationId=Number(req.params.organizationId),invitationId=Number(req.params.invitationId);if(!Number.isInteger(organizationId)||!Number.isInteger(invitationId))return respondNotFound(res);if(!await canManageInvitation(organizationId,invitationId,user))return respondForbidden(res);const result=await db.prepare("UPDATE organization_invitations SET revoked_at=now(),updated_at=now() WHERE id=? AND organization_id=? AND accepted_at IS NULL AND revoked_at IS NULL").run(invitationId,organizationId);if(!result.changes)return respondNotFound(res);return res.json({ok:true});});
  router.post("/:organizationId/invitations/:invitationId/regenerate", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const organizationId = Number(req.params.organizationId);
    const invitationId = Number(req.params.invitationId);
    if (!Number.isInteger(organizationId) || !Number.isInteger(invitationId)) return respondNotFound(res);
    if (!await canManageInvitation(organizationId, invitationId, user)) return respondForbidden(res);
    const raw = token();
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const result = await db.prepare(
      `UPDATE organization_invitations
       SET token_hash=?, expires_at=?, revoked_at=NULL, updated_at=now()
       WHERE id=? AND organization_id=? AND accepted_at IS NULL`,
    ).run(hash(raw), expiresAt, invitationId, organizationId);
    if (!result.changes) return respondNotFound(res);
    const origin = req.get("origin") ?? `${req.protocol}://${req.get("host")}`;
    return res.json({ ok: true, invitation: { id: invitationId, expiresAt, link: `${origin}/organization-invite/${raw}` } });
  });
  router.post("/:organizationId/transfer-ownership", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const organizationId = Number(req.params.organizationId);
    const parsed = z.object({ userId:idSchema }).safeParse(req.body);
    if (!Number.isInteger(organizationId) || !parsed.success) return res.status(400).json({ok:false,error:"Invalid ownership transfer",code:"INVALID_INPUT"});
    if (parsed.data.userId === user.id) return res.status(400).json({ok:false,error:"Choose another organization member",code:"INVALID_INPUT"});
    const transfer = db.transaction(async () => {
      const memberships = await db.prepare(
        `SELECT user_id,role FROM organization_memberships
         WHERE organization_id=? AND user_id IN (?,?) FOR UPDATE`,
      ).all(organizationId, user.id, parsed.data.userId) as Array<{user_id:number;role:OrganizationRole}>;
      const current = memberships.find((membership) => membership.user_id === user.id);
      const target = memberships.find((membership) => membership.user_id === parsed.data.userId);
      if (current?.role !== "owner" || !target) throw new Error("Ownership changed or target is no longer a member");
      const demoted = await db.prepare("UPDATE organization_memberships SET role='admin',updated_at=now() WHERE organization_id=? AND user_id=? AND role='owner'").run(organizationId, user.id);
      if (demoted.changes !== 1) throw new Error("Ownership changed");
      const promoted = await db.prepare("UPDATE organization_memberships SET role='owner',updated_at=now() WHERE organization_id=? AND user_id=?").run(organizationId, parsed.data.userId);
      if (promoted.changes !== 1) throw new Error("Target is no longer a member");
      const ownerCount = await db.prepare("SELECT count(*)::integer AS count FROM organization_memberships WHERE organization_id=? AND role='owner'").get(organizationId) as {count:number};
      if (ownerCount.count !== 1) throw new Error("Organization must have exactly one owner");
    });
    try { await transfer(); return res.json({ok:true}); }
    catch { return res.status(409).json({ok:false,error:"Ownership transfer could not be completed",code:"OWNERSHIP_CONFLICT"}); }
  });
  router.post("/:organizationId/leave", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const organizationId = Number(req.params.organizationId);
    if (!Number.isInteger(organizationId)) return respondNotFound(res);
    let outcome: "ok" | "missing" | "owner" = "missing";
    const leave = db.transaction(async () => {
      const membership = await db.prepare("SELECT role FROM organization_memberships WHERE organization_id=? AND user_id=? FOR UPDATE").get(organizationId,user.id) as {role:OrganizationRole}|undefined;
      if (!membership) return;
      if (membership.role === "owner") { outcome="owner"; return; }
      const removed = await db.prepare("DELETE FROM organization_memberships WHERE organization_id=? AND user_id=? AND role <> 'owner'").run(organizationId,user.id);
      outcome = removed.changes === 1 ? "ok" : "owner";
    });
    await leave();
    if (outcome === "missing") return respondNotFound(res);
    if (outcome === "owner") return res.status(409).json({ok:false,error:"Transfer ownership before leaving",code:"OWNER_MUST_TRANSFER"});
    return res.json({ok:true});
  });
  router.post("/:organizationId/teams/:teamId/archive", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const organizationId = Number(req.params.organizationId);
    const teamId = Number(req.params.teamId);
    const cap = await organizationCapability(db, organizationId, user);
    if (!cap?.canManageOrganization) return respondForbidden(res);
    const archive = db.transaction(async () => {
      if (!await teamInOrganization(db, teamId, organizationId)) throw new Error("Not found");
      await db.prepare("DELETE FROM play_team_access WHERE team_id=? OR play_id IN (SELECT id FROM plays WHERE organization_id=? AND owning_team_id=?)").run(teamId, organizationId, teamId);
      await db.prepare("DELETE FROM playbook_team_access WHERE team_id=? OR playbook_id IN (SELECT id FROM playbooks WHERE organization_id=? AND owning_team_id=?)").run(teamId, organizationId, teamId);
      await db.prepare("UPDATE plays SET owning_team_id=NULL,updated_at=now() WHERE organization_id=? AND owning_team_id=?").run(organizationId, teamId);
      await db.prepare("UPDATE playbooks SET owning_team_id=NULL,updated_at=now() WHERE organization_id=? AND owning_team_id=?").run(organizationId, teamId);
      await db.prepare("UPDATE teams SET archived_at=now(),updated_at=now() WHERE id=?").run(teamId);
    });
    try { await archive(); return res.json({ ok: true }); } catch { return respondNotFound(res); }
  });
  router.post("/:organizationId/content/:type/:contentId/reassign", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return;
    const organizationId=Number(req.params.organizationId), contentId=Number(req.params.contentId), type=req.params.type;
    if(!Number.isInteger(organizationId)||!Number.isInteger(contentId)||(type!=="plays"&&type!=="playbooks"))return respondNotFound(res);
    const cap=await organizationCapability(db,organizationId,user);if(!cap?.canManageOrganization)return respondForbidden(res);
    const parsed=z.object({owningTeamId:idSchema}).safeParse(req.body);if(!parsed.success)return res.status(400).json({ok:false,error:"Invalid team",code:"INVALID_INPUT"});
    if(!await teamInOrganization(db,parsed.data.owningTeamId,organizationId))return res.status(400).json({ok:false,error:"Team must be active in this organization",code:"INVALID_INPUT"});
    const table=type;const result=await db.prepare(`UPDATE ${table} SET owning_team_id=?,updated_at=now() WHERE id=? AND organization_id=? AND owning_team_id IS NULL`).run(parsed.data.owningTeamId,contentId,organizationId);
    if(result.changes===0)return respondNotFound(res);return res.json({ok:true});
  });
  router.get("/:organizationId/content", async (req: AuthenticatedRequest, res) => {
    const user = requireUser(req, res); if (!user) return; const organizationId = Number(req.params.organizationId);
    const cap = await organizationCapability(db, organizationId, user); if (!cap) return respondNotFound(res);
    const visible = cap.isOrgAdmin
      ? "TRUE"
      : "(p.owning_team_id IN (SELECT tm.team_id FROM team_memberships tm JOIN teams member_team ON member_team.id=tm.team_id WHERE tm.user_id=? AND member_team.archived_at IS NULL) OR EXISTS (SELECT 1 FROM play_team_access a JOIN team_memberships tm ON tm.team_id=a.team_id JOIN teams viewer_team ON viewer_team.id=a.team_id WHERE a.play_id=p.id AND tm.user_id=? AND viewer_team.archived_at IS NULL))";
    const params = cap.isOrgAdmin ? [organizationId] : [organizationId, user.id, user.id];
    const plays = await db.prepare(`SELECT p.id,p.stable_id,p.name,p.description,p.schema_version,p.play_data_json,p.is_starred,p.created_at,p.updated_at,p.owning_team_id,t.name AS owning_team_name,ARRAY(SELECT team_id FROM play_team_access WHERE play_id=p.id ORDER BY team_id) AS viewer_team_ids FROM plays p LEFT JOIN teams t ON t.id=p.owning_team_id WHERE p.organization_id=? AND p.deleted_at IS NULL AND ${visible} ORDER BY p.updated_at DESC`).all(...params);
    const booksVisible = cap.isOrgAdmin
      ? "TRUE"
      : "(b.owning_team_id IN (SELECT tm.team_id FROM team_memberships tm JOIN teams member_team ON member_team.id=tm.team_id WHERE tm.user_id=? AND member_team.archived_at IS NULL) OR EXISTS (SELECT 1 FROM playbook_team_access a JOIN team_memberships tm ON tm.team_id=a.team_id JOIN teams viewer_team ON viewer_team.id=a.team_id WHERE a.playbook_id=b.id AND tm.user_id=? AND viewer_team.archived_at IS NULL))";
    const playbooks = await db.prepare(`SELECT b.id,b.stable_id,b.name,b.schema_version,b.playbook_data_json,b.created_at,b.updated_at,b.owning_team_id,t.name AS owning_team_name,ARRAY(SELECT team_id FROM playbook_team_access WHERE playbook_id=b.id ORDER BY team_id) AS viewer_team_ids FROM playbooks b LEFT JOIN teams t ON t.id=b.owning_team_id WHERE b.organization_id=? AND b.deleted_at IS NULL AND ${booksVisible} ORDER BY b.updated_at DESC`).all(...(cap.isOrgAdmin ? [organizationId] : [organizationId,user.id,user.id]));
    return res.json({ ok:true, plays, playbooks, archive: cap.isOrgAdmin ? { plays: plays.filter((p: any) => p.owning_team_id === null), playbooks: playbooks.filter((p: any) => p.owning_team_id === null) } : null });
  });
  router.post("/:organizationId/content/:type", async(req: AuthenticatedRequest,res) => {
    const user=requireUser(req,res); if(!user)return; const org=Number(req.params.organizationId), type=req.params.type;
    if(type!=="plays"&&type!=="playbooks")return respondNotFound(res);
    const parsed=z.object({owningTeamId:idSchema,name:z.string().trim().min(1).max(255),description:z.string().trim().max(1000).optional(),data:z.unknown(),isStarred:z.boolean().optional()}).safeParse(req.body);
    if(!parsed.success)return res.status(400).json({ok:false,error:"Invalid content",code:"INVALID_INPUT"});
    const cap=await organizationCapability(db,org,user,parsed.data.owningTeamId); if(!cap?.canCreatePlay || !await teamInOrganization(db,parsed.data.owningTeamId,org))return respondForbidden(res);
    if(type==="playbooks"&&!cap.canManageTeam)return respondForbidden(res);
    try {
      const now=new Date().toISOString();
      if(type==="plays") { const data=validatePlayData(parsed.data.data); const result=await db.prepare("INSERT INTO plays (owner_user_id,organization_id,owning_team_id,creator_user_id,stable_id,name,description,play_data_json,schema_version,is_starred,created_at,updated_at) VALUES (NULL,?,?,?,?,?,?,?,?,?,?,?)").run(org,parsed.data.owningTeamId,user.id,createStableId(),parsed.data.name,parsed.data.description ?? null,JSON.stringify(data),data.schemaVersion,parsed.data.isStarred?1:0,now,now); return res.status(201).json({ok:true,id:Number(result.lastInsertRowid)}); }
      const data=validatePlaybookData(parsed.data.data); const result=await db.prepare("INSERT INTO playbooks (owner_user_id,organization_id,owning_team_id,creator_user_id,stable_id,name,playbook_data_json,schema_version,created_at,updated_at) VALUES (NULL,?,?,?,?,?,?,?,?,?)").run(org,parsed.data.owningTeamId,user.id,createStableId(),parsed.data.name,JSON.stringify(data),data.schemaVersion,now,now); return res.status(201).json({ok:true,id:Number(result.lastInsertRowid)});
    } catch(error) { return res.status(400).json({ok:false,error:error instanceof Error?error.message:"Invalid content",code:"INVALID_INPUT"}); }
  });
  router.put("/:organizationId/content/:type/:contentId/viewer-teams", async(req: AuthenticatedRequest,res) => {
    const user=requireUser(req,res); if(!user)return; const org=Number(req.params.organizationId), id=Number(req.params.contentId), type=req.params.type;
    if(type!=="plays"&&type!=="playbooks") return respondNotFound(res); const cap=await organizationCapability(db,org,user); if(!cap?.canManageOrganization)return respondForbidden(res);
    const parsed=z.object({teamIds:z.array(idSchema)}).safeParse(req.body); if(!parsed.success)return res.status(400).json({ok:false,error:"Invalid teams",code:"INVALID_INPUT"});
    if(!(await Promise.all(parsed.data.teamIds.map(teamId=>teamInOrganization(db,teamId,org)))).every(Boolean))return res.status(400).json({ok:false,error:"Invalid team",code:"INVALID_INPUT"});
    const table=type==="plays"?"plays":"playbooks", access=type==="plays"?"play_team_access":"playbook_team_access", column=type==="plays"?"play_id":"playbook_id";
    const item=await db.prepare(`SELECT owning_team_id FROM ${table} WHERE id=? AND organization_id=?`).get(id,org) as {owning_team_id:number|null}|undefined; if(!item)return respondNotFound(res);
    if(parsed.data.teamIds.includes(item.owning_team_id ?? -1)) return res.status(400).json({ok:false,error:"Owning team already has access",code:"INVALID_INPUT"});
    const replace=db.transaction(async()=>{await db.prepare(`DELETE FROM ${access} WHERE ${column}=?`).run(id);for(const teamId of parsed.data.teamIds)await db.prepare(`INSERT INTO ${access} (${column},team_id) VALUES (?,?)`).run(id,teamId);});await replace();return res.json({ok:true});
  });
  return router;
}

export function createOrganizationInviteRouter(db: Database) {
  const router=express.Router();
  router.get("/:token", async (req, res) => {
    const raw=String(req.params.token);
    const row=await db.prepare(`SELECT i.id,i.organization_id,i.invited_email,i.organization_role,i.expires_at,o.name AS organization_name FROM organization_invitations i JOIN organizations o ON o.id=i.organization_id WHERE i.token_hash=? AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>now()`).get(hash(raw)) as {id:number;organization_id:number;invited_email:string;organization_role:Exclude<OrganizationRole,"owner">;expires_at:string;organization_name:string}|undefined;
    if(!row)return respondNotFound(res);
    const teams=await db.prepare(`SELECT t.id,t.name,it.role FROM organization_invitation_teams it JOIN teams t ON t.id=it.team_id WHERE it.invitation_id=? AND t.archived_at IS NULL ORDER BY t.name`).all(row.id);
    return res.json({ok:true,invitation:{organizationId:row.organization_id,organizationName:row.organization_name,invitedEmail:row.invited_email,organizationRole:row.organization_role,expiresAt:row.expires_at,teams}});
  });
  router.post("/:token", async (req: AuthenticatedRequest, res) => {
    const raw = String(req.params.token);
    const tokenHash = hash(raw);
    const preview = await db.prepare(
      "SELECT invited_email, invited_email_normalized FROM organization_invitations WHERE token_hash=?",
    ).get(tokenHash) as { invited_email: string; invited_email_normalized: string } | undefined;
    if (!preview) return respondNotFound(res);
    const user = requireUser(req, res);
    if (!user) return res.status(401).json({ ok:false, error:`Sign in as ${preview.invited_email} to accept this invitation.`, code:"SIGN_IN_REQUIRED", invitedEmail:preview.invited_email });
    if (normalizeEmail(user.email) !== preview.invited_email_normalized) return res.status(403).json({ ok:false, error:`This invitation is for ${preview.invited_email}.`, code:"WRONG_ACCOUNT" });
    type Invitation = { id:number; organization_id:number; organization_role:Exclude<OrganizationRole,"owner">; organization_name:string };
    let accepted: Invitation | undefined;
    const accept = db.transaction(async () => {
      const invitation = await db.prepare(
        `SELECT i.id,i.organization_id,i.organization_role,o.name AS organization_name
         FROM organization_invitations i JOIN organizations o ON o.id=i.organization_id
         WHERE i.token_hash=? AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>now()
         FOR UPDATE`,
      ).get(tokenHash) as Invitation | undefined;
      if (!invitation) return;
      const current = await db.prepare("SELECT role FROM organization_memberships WHERE organization_id=? AND user_id=?").get(invitation.organization_id,user.id) as {role:OrganizationRole}|undefined;
      if (!current) await db.prepare("INSERT INTO organization_memberships (organization_id,user_id,role) VALUES (?,?,?)").run(invitation.organization_id,user.id,invitation.organization_role);
      else if (current.role === "member" && invitation.organization_role === "admin") await db.prepare("UPDATE organization_memberships SET role='admin',updated_at=now() WHERE organization_id=? AND user_id=?").run(invitation.organization_id,user.id);
      const teams = await db.prepare("SELECT team_id,role FROM organization_invitation_teams WHERE invitation_id=?").all(invitation.id) as {team_id:number;role:TeamRole}[];
      const rank: Record<TeamRole, number> = { viewer:0, playmaker:1, admin:2 };
      for (const team of teams) {
        const existing = await db.prepare("SELECT role FROM team_memberships WHERE team_id=? AND user_id=?").get(team.team_id,user.id) as {role:TeamRole}|undefined;
        if (!existing) await db.prepare("INSERT INTO team_memberships (team_id,user_id,role) VALUES (?,?,?)").run(team.team_id,user.id,team.role);
        else if (rank[team.role] > rank[existing.role]) await db.prepare("UPDATE team_memberships SET role=?,updated_at=now() WHERE team_id=? AND user_id=?").run(team.role,team.team_id,user.id);
      }
      const marked = await db.prepare("UPDATE organization_invitations SET accepted_user_id=?,accepted_at=now(),updated_at=now() WHERE id=? AND revoked_at IS NULL AND accepted_at IS NULL").run(user.id, invitation.id);
      if (marked.changes) accepted = invitation;
    });
    await accept();
    if (!accepted) return respondNotFound(res);
    const membership = await db.prepare("SELECT role FROM organization_memberships WHERE organization_id=? AND user_id=?").get(accepted.organization_id, user.id) as {role:OrganizationRole}|undefined;
    return res.json({ ok:true, organization:{ id:accepted.organization_id, name:accepted.organization_name, role:membership?.role } });
  });
  return router;
}
