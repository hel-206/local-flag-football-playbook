import fs from "node:fs";
import nodemailer from "nodemailer";

export interface MailConfig {
  baseUrl: string;
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
}

function createTransport(config: MailConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: process.env.NODE_ENV === "production",
    auth: config.user && config.password
      ? { user: config.user, pass: config.password }
      : undefined,
  });
}

export function getMailConfig(env = process.env): MailConfig | null {
  const host = env.SMTP_HOST;
  const from = env.MAIL_FROM;
  const user = env.SMTP_USER?.trim() || undefined;
  let baseUrl = env.APP_BASE_URL;
  if (!host || !from || !baseUrl) return null;

  let password: string | undefined;
  try {
    password = env.SMTP_PASSWORD_FILE
      ? fs.readFileSync(env.SMTP_PASSWORD_FILE, "utf8").trim()
      : env.SMTP_PASSWORD;
  } catch {
    return null;
  }
  if (Boolean(user) !== Boolean(password)) return null;
  if (env.NODE_ENV === "production" && (!user || !password)) return null;

  const port = Number.parseInt(env.SMTP_PORT ?? "587", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const secureValue = env.SMTP_SECURE ?? "false";
  if (secureValue !== "true" && secureValue !== "false") return null;
  try {
    const url = new URL(baseUrl);
    if (
      url.username
      || url.password
      || url.search
      || url.hash
      || url.pathname !== "/"
    ) return null;
    if (url.protocol !== "https:" && env.NODE_ENV === "production") return null;
    baseUrl = url.origin;
  } catch {
    return null;
  }
  return {
    baseUrl,
    host,
    port,
    secure: secureValue === "true",
    user,
    password,
    from,
  };
}

export function buildPasswordResetUrl(config: MailConfig, token: string): string {
  return `${config.baseUrl}/reset-password#token=${encodeURIComponent(token)}`;
}

export async function sendPasswordResetEmail(
  config: MailConfig,
  to: string,
  token: string,
): Promise<void> {
  const resetUrl = buildPasswordResetUrl(config, token);
  const transporter = createTransport(config);
  await transporter.sendMail({
    from: config.from,
    to,
    subject: "Reset your Local Flag Football Playbook password",
    text: `Use this link to reset your password within 30 minutes: ${resetUrl}`,
    html: `<p>Use this link to reset your password within 30 minutes:</p><p><a href="${resetUrl}">Reset password</a></p>`,
  });
}

export async function sendTestEmail(config: MailConfig, to: string): Promise<void> {
  const transporter = createTransport(config);
  await transporter.sendMail({
    from: config.from,
    to,
    subject: "Local Flag Football Playbook email test",
    text: "Email delivery is configured.",
  });
}
