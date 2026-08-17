import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import { openDatabase, closeDatabase, type Database } from "./db.js";
import { runMigrations } from "./migrate.js";
import { sessionMiddleware, type AuthenticatedRequest } from "./auth/session.js";
import { configuredAdminEmail, createAuthRouter, createAdminRouter, type MailDependencies } from "./auth/routes.js";
import { createPlaysRouter } from "./plays/routes.js";
import { createPlaybooksRouter } from "./playbooks/routes.js";
import { createSettingsRouter } from "./settings/routes.js";
import { createShareLinksRouter } from "./sharing.js";
import { createOrganizationInviteRouter, createOrganizationsRouter } from "./organizations.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type CreateAppOptions = {
  distPath?: string | null;
  mail?: MailDependencies;
  adminEmail?: string | null;
};

function resolveDistPath(): string | null {
  const candidates = [
    path.resolve(__dirname, "..", "dist"),
    path.resolve(__dirname, "..", "..", "dist"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.html"))) {
      return candidate;
    }
  }
  return null;
}

export function createApp(
  db?: Database,
  options: CreateAppOptions = {},
): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (process.env.COOKIE_SECURE === "true") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000");
    }
    next();
  });
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());

  const database = db ?? openDatabase();
  app.use(sessionMiddleware(database));

  const api = express.Router();

  api.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  api.use("/auth", createAuthRouter(database, options.mail, options.adminEmail));

  api.use("/plays", createPlaysRouter(database));

  api.use("/playbooks", createPlaybooksRouter(database));

  api.use("/settings", createSettingsRouter(database));

  api.use("/shares", createShareLinksRouter(database));
  api.use("/organizations", createOrganizationsRouter(database));
  api.use("/organization-invites", createOrganizationInviteRouter(database));

  api.use("/admin", createAdminRouter(database, options.mail));

  api.get("/me", (req: AuthenticatedRequest, res) => {
    res.status(200).json({ ok: true, user: req.user ?? null });
  });

  api.use((_req, res) => {
    res.status(404).json({ ok: false, error: "Not found" });
  });

  app.use("/api", api);

  const distPath =
    options.distPath === undefined ? resolveDistPath() : options.distPath;
  if (distPath) {
    const indexPath = path.join(distPath, "index.html");
    app.use((req, res, next) => {
      if (req.method !== "GET") {
        next();
        return;
      }

      const requestedPath = path.resolve(distPath, `.${req.path}`);
      if (
        requestedPath.startsWith(`${distPath}${path.sep}`) &&
        fs.existsSync(requestedPath) &&
        fs.statSync(requestedPath).isFile()
      ) {
        next();
        return;
      }

      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(indexPath);
    });
    app.use(
      express.static(distPath, {
        maxAge: "7d",
        setHeaders: (res, filePath) => {
          if (path.basename(filePath) === "index.html") {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
  } else {
    app.get("/", (_req, res) => {
      res.status(503).send("No built frontend available");
    });
  }

  return app;
}

async function main(): Promise<void> {
  const port = Number.parseInt(process.env.PORT ?? "80", 10);
  const adminEmail = configuredAdminEmail();
  if (!adminEmail) {
    throw new Error("PLAYBOOK_ADMIN_EMAIL must be set before starting the server");
  }

  const db = openDatabase();
  const pending = await runMigrations(db);
  // eslint-disable-next-line no-console
  console.log(
    `Applied ${pending.length} migration${pending.length === 1 ? "" : "s"}`,
  );

  const app = createApp(db, { adminEmail });
  const server = app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`Server listening on port ${port}`);
  });

  const shutdown = () => {
    server.close(async () => {
      await closeDatabase(db);
      process.exit(0);
    });
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

const isDirectRun =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isDirectRun) {
  main().catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error(error);
    process.exit(1);
  });
}
