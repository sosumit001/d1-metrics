// Roles: who may do what.
//
//   viewer  sees dashboards, changes ranges and filters, presses Refresh
//   editor  also uses Explore (raw rows, run on your app's database) and builds
//   admin   also manages people and settings
//
// Cloudflare Access decides who gets in at all. Everyone it lets in starts as
// a viewer, recorded the first time they visit so an admin can promote them.
// Emails in the ADMIN_EMAILS setting are always admins. With no admin at all,
// the first person to sign in becomes one, so a fresh deploy is never locked.

export type Role = "viewer" | "editor" | "admin";
export const ROLES: Role[] = ["viewer", "editor", "admin"];

export type Action = "view" | "refresh" | "explore" | "manage_people";

const ALLOWED: Record<Action, Role[]> = {
  view: ["viewer", "editor", "admin"],
  refresh: ["viewer", "editor", "admin"],
  explore: ["editor", "admin"],
  manage_people: ["admin"],
};

export function can(role: Role, action: Action): boolean {
  return ALLOWED[action].includes(role);
}

export interface Person {
  email: string;
  role: Role;
  // settings: from ADMIN_EMAILS, can't be changed on the page.
  // first: became admin as the first person in.
  source: "settings" | "people" | "first";
}

// "a@x.com, B@Y.com" -> ["a@x.com", "b@y.com"]
export function parseEmails(value: string | undefined): string[] {
  return (value ?? "")
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^@\s]+@[^@\s]+$/.test(e));
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Works out the signed-in person's role, recording them if they're new.
export async function whoIs(store: D1Database, rawEmail: string, adminEmails: string[]): Promise<Person> {
  const email = normalizeEmail(rawEmail);
  const now = Date.now();

  if (adminEmails.includes(email)) {
    await store
      .prepare(
        `INSERT INTO people (email, role, added_at, last_seen_at) VALUES (?1, 'admin', ?2, ?2)
         ON CONFLICT (email) DO UPDATE SET last_seen_at = ?2`,
      )
      .bind(email, now)
      .run();
    return { email, role: "admin", source: "settings" };
  }

  const known = await store.prepare("SELECT role FROM people WHERE email = ?1").bind(email).first<{ role: Role }>();
  if (known) {
    await store.prepare("UPDATE people SET last_seen_at = ?2 WHERE email = ?1").bind(email, now).run();
    return { email, role: known.role, source: "people" };
  }

  // New here. Admin if nobody is an admin yet (and none is set in settings),
  // else a viewer. One statement, so two first visitors can't both be admin.
  const role = await store
    .prepare(
      `INSERT INTO people (email, role, added_at, last_seen_at)
       VALUES (?1, CASE WHEN ?3 = 0 AND NOT EXISTS (SELECT 1 FROM people WHERE role = 'admin') THEN 'admin' ELSE 'viewer' END, ?2, ?2)
       ON CONFLICT (email) DO UPDATE SET last_seen_at = ?2
       RETURNING role`,
    )
    .bind(email, now, adminEmails.length)
    .first<{ role: Role }>();
  const given = role?.role ?? "viewer";
  return { email, role: given, source: given === "admin" ? "first" : "people" };
}

export interface PersonRow {
  email: string;
  role: Role;
  added_at: number;
  added_by: string | null;
  changed_at: number | null;
  changed_by: string | null;
  last_seen_at: number | null;
}

export async function listPeople(store: D1Database): Promise<PersonRow[]> {
  const { results } = await store
    .prepare("SELECT * FROM people ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, email")
    .all<PersonRow>();
  return results;
}

// Changes made on the People page. Every rule is checked here, not only on
// the page: settings admins stay admins, and the last admin can't be removed.
export async function changePerson(
  store: D1Database,
  by: Person,
  adminEmails: string[],
  change: { email: string; role: Role | "remove" },
): Promise<string | null> {
  if (!can(by.role, "manage_people")) return "Only admins can change people.";
  const email = normalizeEmail(change.email);
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) return "That doesn't look like an email address.";
  if (change.role !== "remove" && !ROLES.includes(change.role)) return "Pick viewer, editor or admin.";
  if (adminEmails.includes(email)) return `${email} is an admin in the ADMIN_EMAILS setting; change it there.`;

  const current = await store.prepare("SELECT role FROM people WHERE email = ?1").bind(email).first<{ role: Role }>();
  if (current?.role === "admin" && change.role !== "admin") {
    const admins = await store.prepare("SELECT count(*) AS n FROM people WHERE role = 'admin'").first<{ n: number }>();
    if ((admins?.n ?? 0) <= 1 && adminEmails.length === 0) return "That's the last admin. Make someone else an admin first.";
  }

  const now = Date.now();
  if (change.role === "remove") {
    await store.prepare("DELETE FROM people WHERE email = ?1").bind(email).run();
  } else {
    await store
      .prepare(
        `INSERT INTO people (email, role, added_at, added_by, changed_at, changed_by) VALUES (?1, ?2, ?3, ?4, ?3, ?4)
         ON CONFLICT (email) DO UPDATE SET role = ?2, changed_at = ?3, changed_by = ?4`,
      )
      .bind(email, change.role, now, by.email)
      .run();
  }
  return null;
}
