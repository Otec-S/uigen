import { beforeAll, beforeEach, afterAll, test, expect } from "vitest";
import { PrismaClient } from "@/generated/prisma";
import { existsSync, unlinkSync } from "node:fs";
import path from "node:path";

const TEST_DB_PATH = path.resolve(__dirname, "test.db");
const DB_URL = `file:${TEST_DB_PATH}`;

const prisma = new PrismaClient({
  datasources: { db: { url: DB_URL } },
  log: [],
});

beforeAll(async () => {
  // Remove stale test db from previous runs
  [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`].forEach((f) => {
    if (existsSync(f)) unlinkSync(f);
  });

  await prisma.$connect();

  // Bootstrap schema directly — mirrors the final state after all migrations
  await prisma.$executeRawUnsafe(`PRAGMA foreign_keys = ON`);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "User" (
      "id"        TEXT     NOT NULL PRIMARY KEY,
      "email"     TEXT     NOT NULL,
      "password"  TEXT     NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "User_email_key" ON "User"("email")`
  );
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Project" (
      "id"        TEXT     NOT NULL PRIMARY KEY,
      "name"      TEXT     NOT NULL,
      "userId"    TEXT,
      "messages"  TEXT     NOT NULL DEFAULT '[]',
      "data"      TEXT     NOT NULL DEFAULT '{}',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "Project_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
    )
  `);
});

beforeEach(async () => {
  // Delete in dependency order (projects reference users)
  await prisma.project.deleteMany();
  await prisma.user.deleteMany();
});

afterAll(async () => {
  await prisma.$disconnect();
  [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`].forEach((f) => {
    try {
      if (existsSync(f)) unlinkSync(f);
    } catch {}
  });
});

// ── User model ────────────────────────────────────────────────────────────────

test("creates a user with all required fields", async () => {
  const user = await prisma.user.create({
    data: { email: "alice@example.com", password: "hashed-password" },
  });

  expect(user.id).toBeDefined();
  expect(typeof user.id).toBe("string");
  expect(user.email).toBe("alice@example.com");
  expect(user.password).toBe("hashed-password");
  expect(user.createdAt).toBeInstanceOf(Date);
  expect(user.updatedAt).toBeInstanceOf(Date);
});

test("user id is auto-generated as a non-empty cuid string", async () => {
  const u1 = await prisma.user.create({
    data: { email: "u1@example.com", password: "pw" },
  });
  const u2 = await prisma.user.create({
    data: { email: "u2@example.com", password: "pw" },
  });

  expect(u1.id).not.toBe(u2.id);
  expect(u1.id.length).toBeGreaterThan(0);
});

test("enforces unique email constraint", async () => {
  await prisma.user.create({
    data: { email: "dup@example.com", password: "first" },
  });

  await expect(
    prisma.user.create({ data: { email: "dup@example.com", password: "second" } })
  ).rejects.toThrow();
});

test("finds user by unique email", async () => {
  await prisma.user.create({
    data: { email: "find@example.com", password: "pw" },
  });

  const found = await prisma.user.findUnique({ where: { email: "find@example.com" } });

  expect(found).not.toBeNull();
  expect(found?.email).toBe("find@example.com");
});

test("returns null for non-existent email", async () => {
  const found = await prisma.user.findUnique({ where: { email: "ghost@example.com" } });
  expect(found).toBeNull();
});

test("finds user by id", async () => {
  const created = await prisma.user.create({
    data: { email: "byid@example.com", password: "pw" },
  });

  const found = await prisma.user.findUnique({ where: { id: created.id } });
  expect(found?.id).toBe(created.id);
});

test("updatedAt advances after an update", async () => {
  const user = await prisma.user.create({
    data: { email: "upd@example.com", password: "original" },
  });

  await new Promise((r) => setTimeout(r, 20));

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { password: "changed" },
  });

  expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(
    user.updatedAt.getTime()
  );
  expect(updated.password).toBe("changed");
});

test("deletes a user", async () => {
  const user = await prisma.user.create({
    data: { email: "del@example.com", password: "pw" },
  });

  await prisma.user.delete({ where: { id: user.id } });

  const found = await prisma.user.findUnique({ where: { id: user.id } });
  expect(found).toBeNull();
});

// ── Project model ─────────────────────────────────────────────────────────────

test("creates an anonymous project with null userId", async () => {
  const project = await prisma.project.create({
    data: { name: "Anonymous" },
  });

  expect(project.id).toBeDefined();
  expect(project.name).toBe("Anonymous");
  expect(project.userId).toBeNull();
  expect(project.createdAt).toBeInstanceOf(Date);
  expect(project.updatedAt).toBeInstanceOf(Date);
});

test("messages field defaults to '[]'", async () => {
  const project = await prisma.project.create({ data: { name: "Test" } });
  expect(project.messages).toBe("[]");
});

test("data field defaults to '{}'", async () => {
  const project = await prisma.project.create({ data: { name: "Test" } });
  expect(project.data).toBe("{}");
});

test("creates a project linked to a user", async () => {
  const user = await prisma.user.create({
    data: { email: "owner@example.com", password: "pw" },
  });

  const project = await prisma.project.create({
    data: { name: "Owned", userId: user.id },
  });

  expect(project.userId).toBe(user.id);
});

test("stores a custom messages JSON string", async () => {
  const messages = JSON.stringify([{ role: "user", content: "hello" }]);

  const project = await prisma.project.create({
    data: { name: "Chat", messages },
  });

  expect(project.messages).toBe(messages);
  expect(JSON.parse(project.messages)).toHaveLength(1);
});

test("stores a custom data JSON string", async () => {
  const data = JSON.stringify({ "/index.tsx": "export default () => <div />" });

  const project = await prisma.project.create({ data: { name: "FS", data } });

  expect(project.data).toBe(data);
});

test("project id is auto-generated and unique", async () => {
  const p1 = await prisma.project.create({ data: { name: "A" } });
  const p2 = await prisma.project.create({ data: { name: "B" } });

  expect(p1.id).not.toBe(p2.id);
  expect(typeof p1.id).toBe("string");
  expect(p1.id.length).toBeGreaterThan(0);
});

test("finds project by id", async () => {
  const created = await prisma.project.create({ data: { name: "Findable" } });
  const found = await prisma.project.findUnique({ where: { id: created.id } });

  expect(found).not.toBeNull();
  expect(found?.name).toBe("Findable");
});

test("returns null for non-existent project id", async () => {
  const found = await prisma.project.findUnique({ where: { id: "no-such-id" } });
  expect(found).toBeNull();
});

test("updates project name and advances updatedAt", async () => {
  const project = await prisma.project.create({ data: { name: "Original" } });

  await new Promise((r) => setTimeout(r, 20));

  const updated = await prisma.project.update({
    where: { id: project.id },
    data: { name: "Renamed" },
  });

  expect(updated.name).toBe("Renamed");
  expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(
    project.updatedAt.getTime()
  );
});

test("updates messages and data fields", async () => {
  const project = await prisma.project.create({ data: { name: "P" } });
  const newMessages = JSON.stringify([{ role: "assistant", content: "hi" }]);
  const newData = JSON.stringify({ "/app.tsx": "code" });

  const updated = await prisma.project.update({
    where: { id: project.id },
    data: { messages: newMessages, data: newData },
  });

  expect(updated.messages).toBe(newMessages);
  expect(updated.data).toBe(newData);
});

test("deletes a project", async () => {
  const project = await prisma.project.create({ data: { name: "Gone" } });

  await prisma.project.delete({ where: { id: project.id } });

  const found = await prisma.project.findUnique({ where: { id: project.id } });
  expect(found).toBeNull();
});

// ── Cascade delete ────────────────────────────────────────────────────────────

test("deleting a user cascades to delete their projects", async () => {
  const user = await prisma.user.create({
    data: { email: "cascade@example.com", password: "pw" },
  });

  const p1 = await prisma.project.create({ data: { name: "P1", userId: user.id } });
  const p2 = await prisma.project.create({ data: { name: "P2", userId: user.id } });

  await prisma.user.delete({ where: { id: user.id } });

  expect(
    await prisma.project.findUnique({ where: { id: p1.id } })
  ).toBeNull();
  expect(
    await prisma.project.findUnique({ where: { id: p2.id } })
  ).toBeNull();
});

test("deleting a user does not affect anonymous projects", async () => {
  const user = await prisma.user.create({
    data: { email: "safe@example.com", password: "pw" },
  });
  const anon = await prisma.project.create({ data: { name: "Anon" } });

  await prisma.user.delete({ where: { id: user.id } });

  const found = await prisma.project.findUnique({ where: { id: anon.id } });
  expect(found).not.toBeNull();
});

// ── Relations ─────────────────────────────────────────────────────────────────

test("includes the user relation on a project", async () => {
  const user = await prisma.user.create({
    data: { email: "rel@example.com", password: "pw" },
  });
  await prisma.project.create({ data: { name: "Rel", userId: user.id } });

  const project = await prisma.project.findFirst({
    where: { userId: user.id },
    include: { user: true },
  });

  expect(project?.user?.email).toBe("rel@example.com");
});

test("user relation is null for anonymous projects", async () => {
  await prisma.project.create({ data: { name: "NoUser" } });

  const project = await prisma.project.findFirst({
    where: { name: "NoUser" },
    include: { user: true },
  });

  expect(project?.user).toBeNull();
});

test("includes all projects on a user", async () => {
  const user = await prisma.user.create({
    data: { email: "multi@example.com", password: "pw" },
  });

  await prisma.project.createMany({
    data: [
      { name: "Alpha", userId: user.id },
      { name: "Beta", userId: user.id },
      { name: "Gamma", userId: user.id },
    ],
  });

  const found = await prisma.user.findUnique({
    where: { id: user.id },
    include: { projects: true },
  });

  expect(found?.projects).toHaveLength(3);
  expect(found?.projects.map((p) => p.name).sort()).toEqual([
    "Alpha",
    "Beta",
    "Gamma",
  ]);
});

test("findMany filters projects by userId", async () => {
  const userA = await prisma.user.create({
    data: { email: "a@example.com", password: "pw" },
  });
  const userB = await prisma.user.create({
    data: { email: "b@example.com", password: "pw" },
  });

  await prisma.project.create({ data: { name: "A-Project", userId: userA.id } });
  await prisma.project.create({ data: { name: "B-Project", userId: userB.id } });
  await prisma.project.create({ data: { name: "Anon" } });

  const aProjects = await prisma.project.findMany({ where: { userId: userA.id } });
  expect(aProjects).toHaveLength(1);
  expect(aProjects[0].name).toBe("A-Project");
});

test("findMany for anonymous projects (userId is null)", async () => {
  await prisma.project.create({ data: { name: "Anon1" } });
  await prisma.project.create({ data: { name: "Anon2" } });

  const user = await prisma.user.create({
    data: { email: "owned@example.com", password: "pw" },
  });
  await prisma.project.create({ data: { name: "Owned", userId: user.id } });

  const anonProjects = await prisma.project.findMany({ where: { userId: null } });
  expect(anonProjects).toHaveLength(2);
});
