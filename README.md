# Pockt

Your saved Instagram posts, sorted by topic and date, ready when you need them.

- **Sync** your Instagram Saved section from your phone's browser with a one-tap shortcut. Only new saves are fetched each time.
- **Sort** every post by type (image, carousel, video/reel) and by topic, with AI that looks at the images, video and speech, e.g. *Well-being › Physical › Health › Yoga*.
- **Browse** the topic tree, or **ask** the built-in assistant: "anything about learning?" → pick a topic → tap a post → it opens in Instagram.
- **Make it yours:** 17 built-in themes (dark ones like Aurora, Nebula, Cyberpunk and Holo; light ones like Glacier, Matcha and Paper) or your own two colours, in dark, light or match-your-phone mode. Everything else (glass panels, glows, text) adapts automatically and stays readable.
- Runs as a **web app** on iPhone, Android and computers. Add it to your home screen. It costs nothing and uses almost no phone storage.

Everything here runs on free tiers: **Supabase** (database, sign-in, storage, server functions), **Google Gemini** (AI), and any free static host (Cloudflare Pages, Netlify or Vercel).

---

## Try it right now (demo mode)

```bash
npm install
npm run dev
```

Open the address it prints. With no Supabase settings, the app runs in **demo mode** with sample posts, so you can click through every screen.

---

## Set it up for real (about 10 minutes, all free)

Follow **[SETUP.md](SETUP.md)**. You create a Supabase project and a Gemini key, add three
secrets to this GitHub repository, and run the **Deploy Pockt** workflow. GitHub then sets up
the database, the server functions, background sorting and sign-in, and publishes the app on
GitHub Pages. You can do all of it from a phone.

## Free limits

Everyone who uses your Pockt shares your free plans:

- **Gemini** allows a limited number of AI requests per day. Pockt uses Flash-Lite and sorts 10
  posts per request, so the free plan sorts roughly 5,000 posts a day. Newest saves go first; the
  rest wait in a queue. Check the current limits in Google AI Studio.
- **Paid Gemini (optional).** Add prepaid credit to the Google project that owns the API key
  (AI Studio, Billing; minimum $5). Nothing else to change: within 30 minutes Pockt notices the
  key can make Batch jobs and sends big backlogs as half-price batches (results usually within a
  few hours), while new saves still go one by one. Pictures are sent at low resolution (the
  thumbnails are small anyway), which costs a quarter of the default. The Sorting page shows what
  has been spent and what the rest of the backlog should cost, from Google's own token counts.
- **Supabase** (free plan) includes 500 MB of database and 1 GB of file storage (thumbnails are
  about 30 KB each), and pauses after a week with no activity.

That's plenty for you and some friends, not for thousands of people. Google's terms also don't
allow apps on Gemini's free tier to serve people in the EU, UK or Switzerland.

**Password reset emails:** Supabase's built-in email only sends to members of your Supabase
project team and only a few per hour. For everyone else, add a free SMTP provider (such as Brevo)
in Supabase → Authentication → Emails → SMTP settings. Reset links must be opened in the same
browser that asked for them.

## Manual setup (without GitHub Actions)

### 1. Create the free accounts
| Service | What it's for | Sign up |
|---|---|---|
| Supabase | Database, sign-in, thumbnail storage, server functions | supabase.com |
| Google AI Studio | Gemini API key for sorting and the assistant | aistudio.google.com → *Get API key* |
| Cloudflare Pages, Netlify or Vercel | Hosting the web app | any one of them |

### 2. Create the database
1. In Supabase, create a new project (free plan).
2. Open **SQL Editor**, paste the contents of `supabase/migrations/0001_init.sql`, and run it.
3. **Authentication → Sign In / Providers → Email**: keep it on. Turn off *Confirm email* if you want people to sign in right away.

### 3. Deploy the server functions
Install the Supabase CLI (see supabase.com/docs/guides/cli), then:

```bash
supabase login
```

```bash
supabase link --project-ref YOUR_PROJECT_REF
```

```bash
supabase secrets set GEMINI_API_KEY=YOUR_GEMINI_KEY
```

```bash
supabase functions deploy ingest
```

```bash
supabase functions deploy chat
```

```bash
supabase functions deploy classify --no-verify-jwt
```

`classify` checks sign-in itself, so it can also be called by the scheduled job below.

Optional settings (`supabase secrets set NAME=value`):
- `GEMINI_MODEL` (optional): tried first; otherwise Pockt uses the newest Flash-Lite model that answers.
- `GEMINI_DELAY_MS` (default `4500`): pause between requests on the free plan (paid keys use 0.3 s).
- `GEMINI_PLAN` (`paid` or `free`): skip the automatic plan check.
- `GEMINI_IMAGE_RESOLUTION` (`default`): send pictures at Google's default resolution (4× the cost).
- `CLASSIFY_GROUP` (default `10`): posts sorted per request.

### 4. Keep sorting in the background (optional, recommended)
Without this, sorting only runs while the app is open. In **Supabase → Integrations**, enable **pg_cron** and **pg_net**. Then in the SQL Editor run the following, after replacing the two placeholders:

```sql
select vault.create_secret('YOUR_SERVICE_ROLE_KEY', 'service_role_key');

select cron.schedule('pockt-sort', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/classify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);
```

The service role key is under **Project Settings → API Keys** (the legacy `service_role` key). This job also keeps the free project from pausing for inactivity.

### 5. Put the web app online
1. Copy `.env.example` to `.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from **Project Settings → API**.
2. Build with `npm run build` and upload the `dist` folder to your host. Or connect the repository to Cloudflare Pages, Netlify or Vercel: build command `npm run build`, output folder `dist`, and the same two variables set in the host's settings.
3. Open the site on your phone, create an account, and follow **Sync** in the app.

---

## Using it like a mobile app

Pockt is an installable web app (PWA). It doesn't need an app store.

- **iPhone:** open the site in Safari → **Share** → **Add to Home Screen**.
- **Android:** open it in Chrome → **⋮** → **Install app** / **Add to Home screen**. The app's **Install app** button does this in one tap where the browser allows it.

From the home-screen icon it opens full screen, with no browser bars, and starts fast. Its own files are cached, and your last topic list shows even offline. Browsing, search, Ask and opening posts in Instagram all happen in the app.

**Syncing is the one step that happens in the browser**, because the shortcut has to run on instagram.com. In the app, **Sync now** shows how long ago you last synced (and reminds you after a week). It opens instagram.com in Safari or Chrome. When you come back to the app, the new posts are already there.

On iPhone, the home-screen app and Safari keep separate sign-ins, so sign in to Pockt in both once.

## How syncing works

1. The app gives you a **sync shortcut** (a bookmarklet). You add it to your phone's browser once; the Sync screen shows step-by-step instructions for iPhone, Android and computer.
2. You open **instagram.com** in that browser, logged in, and tap the shortcut. It reads your Saved list with your own session, a page every 1.5 seconds, and keeps a note on instagram.com in your browser of what it has already seen.
3. **Only new saves** are collected. It stops once 10 already-known posts appear in their old order. Known posts that moved to the top count as **saved again**, so each post gets one more save date. *Check everything again* reads the whole list and also notices posts you've unsaved.
4. Tapping **Send to Pockt** opens the app, which receives the data directly. The data is also copied as a backup, for the *Paste sync data* button.
5. The server stores each post once, adds a save date for each day you saved it (the same post twice on one day counts once), and keeps one small thumbnail.
6. Posts are sorted in the background at the free AI tier's pace. The full image or video is used for sorting, then discarded.

**Instagram export:** uploading Instagram's official data download (ZIP or `saved_posts.json`) also works, and gives exact save dates. It has links only, no media, so those posts are sorted roughly until a shortcut sync fills in their images and videos.

---

## Save dates and asking by date

Pockt remembers when you saved each post, so you can ask things like
"list all my saves between 1st October 2026 and November 2026". The answer is
grouped by topic, with a count for each; tap a topic to narrow down, still
within those dates. Topic pages and the type page also have a "Saved when"
filter (last 7 days, last month, pick dates, and so on).

Instagram doesn't show save dates in the Saved screen, so how exact a date is
depends on where it came from:

| Source | What Pockt knows | Shown as |
| --- | --- | --- |
| Instagram export (Accounts Center download) | The exact date and time | "Saved 3 Oct, 2:32 pm" |
| A sync | Saved some time between your previous sync and this one | "Saved 28 Oct – 3 Nov" |
| Your very first sync | Only that it was saved before that day | "Saved before 11 Dec" |

Sync often and the windows stay short. Upload the export once to get exact
times for everything you saved before you started using Pockt; exact times
replace the rough ones automatically. Posts with only a "before" date are left
out of date searches, and the chat tells you how many.

## What users should know

- **Instagram's rules:** automated access to Instagram is against its terms, even for your own data. The shortcut is deliberately slow and reads only your own Saved list, but a small risk of warnings or temporary limits remains.
- **Your Instagram password never reaches Pockt.** The shortcut runs inside instagram.com, in your own browser.
- **AI and privacy:** post links, captions and temporary copies of images and videos go to the Pockt server and Google's Gemini free tier, which may use free-tier content to improve Google's products. Only a small thumbnail is kept.
- **Private accounts:** their posts sync only while you follow them. Deleted posts can't be fetched.
- **It can break:** the shortcut uses Instagram's private web API. If Instagram changes it, syncing stops until the shortcut is updated (`bookmarklet/sync.js`). The export upload keeps working.
- **Free-tier pace:** a first sync of hundreds of posts may take a day or so to finish sorting. Later syncs are quick.

---

## Project layout

```
bookmarklet/sync.js          Sync shortcut that runs on instagram.com
scripts/build-bookmarklet.mjs  Minifies it into the app
public/sw.js                 Offline support for the home-screen app
src/lib/theme.ts             Theme engine: builds every colour from two accents and a mode
src/                         Web app (React + Vite)
  pages/                     Home, Topic, Chat, Sync, Settings, SignIn
  lib/api.ts                 Supabase data access (demo.ts = sample data)
  lib/importer.ts            Reads sync data and Instagram export files
supabase/migrations/         Database tables and security rules
supabase/functions/
  ingest/                    Stores new posts, save dates and thumbnails
  classify/                  Sorts posts into topics with Gemini
  chat/                      The "Ask" assistant
```
