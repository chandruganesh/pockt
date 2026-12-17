// Sets up a Supabase project for Pockt, using only an access token and the project's reference id.
// Run by the GitHub "Deploy Pockt" workflow; safe to run again on every deploy.
//
//   SUPABASE_ACCESS_TOKEN  from supabase.com/dashboard/account/tokens
//   SUPABASE_PROJECT_REF   the id in your project's address: supabase.com/dashboard/project/<this part>
//   GEMINI_API_KEY         from aistudio.google.com
//   SITE_URL               where the app lives, e.g. https://name.github.io/pockt
//
// Writes supabase_url, anon_key and ready=true|false to $GITHUB_OUTPUT.
// Without the first three values it does nothing and the app is built in demo mode.

import { randomBytes } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";

const API = process.env.SUPABASE_API_BASE || "https://api.supabase.com";
const token = (process.env.SUPABASE_ACCESS_TOKEN || "").trim();
const ref = (process.env.SUPABASE_PROJECT_REF || "").trim().replace(/^https:\/\/([a-z0-9]+)\.supabase\.co.*$/, "$1");
const gemini = (process.env.GEMINI_API_KEY || "").trim();
const site = (process.env.SITE_URL || "").replace(/\/$/, "");
const migrationsDir = new URL("../supabase/migrations/", import.meta.url);

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}
function summary(text) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
  console.log(text);
}
function fail(text) {
  summary(`### ❌ ${text}`);
  process.exit(1);
}
const mask = (v) => { if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${v}`); };
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`; // SQL string literal

async function call(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (res.status === 401) fail("Supabase didn't accept SUPABASE_ACCESS_TOKEN. Create a new token and paste it into the GitHub secret again.");
  if (res.status === 404 && path === `/v1/projects/${ref}`) fail(`No Supabase project with the id "${ref}". Check SUPABASE_PROJECT_REF.`);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`);
  return data;
}
const sql = (query) => call("POST", `/v1/projects/${ref}/database/query`, { query });

async function main() {
  if (!token || !ref || !gemini) {
    const missing = [!token && "SUPABASE_ACCESS_TOKEN", !ref && "SUPABASE_PROJECT_REF", !gemini && "GEMINI_API_KEY"].filter(Boolean);
    summary(`### Demo mode\nThe app was published with sample posts. To use your own saves, add these repository secrets and run the workflow again: ${missing.join(", ")}.`);
    output("ready", "false");
    return;
  }
  mask(token); mask(gemini);

  // 1. The project exists and is running.
  const project = await call("GET", `/v1/projects/${ref}`);
  if (project?.status && !/^ACTIVE/.test(project.status)) {
    fail(`Your Supabase project is ${project.status}. If it says paused, open it on supabase.com and tap "Restore", then run this again.`);
  }
  const supabaseUrl = `https://${ref}.supabase.co`;

  // 2. The public (anon / publishable) key the app uses. It is safe to publish; row-level security protects the data.
  const keys = await call("GET", `/v1/projects/${ref}/api-keys?reveal=true`);
  const anon = keys.find((k) => k.name === "anon" && k.api_key)?.api_key
    ?? keys.find((k) => k.type === "publishable" && k.api_key)?.api_key;
  if (!anon) fail("Couldn't find the project's public (anon) key.");

  // 3. Database: run each migration once, in order.
  await sql(`create schema if not exists pockt_private;
    create table if not exists pockt_private.migrations (name text primary key, applied_at timestamptz not null default now());`);
  const done = new Set((await sql("select name from pockt_private.migrations")).map((r) => r.name));
  if (!done.size) {
    // Set up by hand before (README steps)? Then the first migration is already there.
    const [{ exists }] = await sql("select to_regclass('public.posts') is not null as exists");
    if (exists) { await sql(`insert into pockt_private.migrations (name) values ('0001_init.sql') on conflict do nothing`); done.add("0001_init.sql"); }
  }
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const body = readFileSync(new URL(file, migrationsDir), "utf8");
    await sql(`begin;\n${body}\ninsert into pockt_private.migrations (name) values (${lit(file)});\ncommit;`);
    summary(`- Database: applied ${file}`);
  }

  // 4. Server secrets. The cron secret is new on every deploy and stored in two places that must match.
  const cronSecret = randomBytes(24).toString("hex");
  mask(cronSecret);
  await call("POST", `/v1/projects/${ref}/secrets`, [
    { name: "GEMINI_API_KEY", value: gemini },
    { name: "POCKT_CRON_SECRET", value: cronSecret },
  ]);

  // 5. Background sorting every 5 minutes (also keeps a free project from pausing).
  //    Not fatal: without it, sorting still runs whenever the app is open.
  const warnings = [];
  await sql(`create extension if not exists pg_cron;
    create extension if not exists pg_net with schema extensions;
    do $do$
    declare sid uuid;
    begin
      select id into sid from vault.secrets where name = 'pockt_cron_secret';
      if sid is null then perform vault.create_secret(${lit(cronSecret)}, 'pockt_cron_secret');
      else perform vault.update_secret(sid, ${lit(cronSecret)}); end if;
      select id into sid from vault.secrets where name = 'pockt_project_url';
      if sid is null then perform vault.create_secret(${lit(supabaseUrl)}, 'pockt_project_url');
      else perform vault.update_secret(sid, ${lit(supabaseUrl)}); end if;
    end
    $do$;
    select cron.schedule('pockt-sort', '*/5 * * * *', $cron$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'pockt_project_url') || '/functions/v1/classify',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-pockt-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'pockt_cron_secret')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 150000
      );
    $cron$);`).catch((e) => warnings.push(`Background sorting isn't scheduled (${e.message}). Sorting still runs while the app is open.`));

  // 6. Sign-in: accounts work straight away (no confirmation email, which free projects can't send to the public),
  //    and links point back to the app.
  if (site) {
    await call("PATCH", `/v1/projects/${ref}/config/auth`, {
      site_url: site + "/",
      uri_allow_list: `${site}/**`,
      mailer_autoconfirm: true,
    }).catch((e) => warnings.push(`Couldn't change sign-in settings (${e.message}). In Supabase open Authentication → Sign In / Providers → Email and turn off "Confirm email".`));
  }

  output("supabase_url", supabaseUrl);
  output("anon_key", anon);
  output("ready", "true");
  summary(`### ✅ Supabase is set up\n- Project: ${ref}\n- Background sorting: every 5 minutes\n- Sign-up: no confirmation email needed`);
  for (const w of warnings) { summary(`- ⚠️ ${w}`); console.log(`::warning::${w}`); }
}

main().catch((e) => fail(`Setup stopped: ${e.message}`));
