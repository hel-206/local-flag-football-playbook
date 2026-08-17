import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPasswordResetUrl, getMailConfig } from "./mail.js";

const tempDirectories: string[] = [];

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("mail configuration", () => {
  it("loads an authenticated production SMTP password from a file", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "playbook-mail-test-"));
    tempDirectories.push(directory);
    const passwordFile = path.join(directory, "smtp-password");
    fs.writeFileSync(passwordFile, "provider-secret\n", { mode: 0o600 });

    const config = getMailConfig({
      NODE_ENV: "production",
      APP_BASE_URL: "https://playbook.example/",
      SMTP_HOST: "smtp.example",
      SMTP_PORT: "587",
      SMTP_SECURE: "false",
      SMTP_USER: "provider-user",
      SMTP_PASSWORD_FILE: passwordFile,
      MAIL_FROM: "Playbook <no-reply@example.com>",
    });

    expect(config).toMatchObject({
      baseUrl: "https://playbook.example",
      host: "smtp.example",
      port: 587,
      secure: false,
      user: "provider-user",
      password: "provider-secret",
    });
  });

  it("rejects unsafe production origins and incomplete authentication", () => {
    const base = {
      NODE_ENV: "production",
      SMTP_HOST: "smtp.example",
      SMTP_USER: "provider-user",
      SMTP_PASSWORD: "provider-secret",
      MAIL_FROM: "no-reply@example.com",
    };

    expect(getMailConfig({ ...base, APP_BASE_URL: "http://playbook.example" })).toBeNull();
    expect(getMailConfig({ ...base, APP_BASE_URL: "https://playbook.example/path" })).toBeNull();
    expect(getMailConfig({
      ...base,
      APP_BASE_URL: "https://playbook.example",
      SMTP_PASSWORD: undefined,
    })).toBeNull();
  });

  it("allows an unauthenticated local SMTP capture server", () => {
    expect(getMailConfig({
      NODE_ENV: "development",
      APP_BASE_URL: "http://localhost:4181",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "1025",
      MAIL_FROM: "no-reply@example.test",
    })).toMatchObject({
      baseUrl: "http://localhost:4181",
      host: "127.0.0.1",
      password: undefined,
    });
  });

  it("keeps reset tokens in the URL fragment", () => {
    const url = buildPasswordResetUrl({
      baseUrl: "https://playbook.example",
      host: "smtp.example",
      port: 587,
      secure: false,
      from: "no-reply@example.com",
    }, "token/value");

    expect(url).toBe("https://playbook.example/reset-password#token=token%2Fvalue");
    expect(url).not.toContain("?token=");
  });
});
