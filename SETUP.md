# Set up Pockt (about 10 minutes, all free, works from a phone)

You do this once, as the owner. The people who use your Pockt only open the link and sign up.

You'll create two free accounts, copy three values into GitHub, and tap one button.
GitHub then builds the app, sets up the database and publishes it.

> Keep the three values private. Paste them only into GitHub's secrets page, never into a chat,
> an issue or a file in the repository.

## A. Supabase: your database (about 4 minutes)

1. Open **supabase.com** and tap **Start your project**. Signing in with GitHub is quickest.
2. Tap **New project**.
   - Name: `pockt`
   - Database password: tap **Generate a password** and save it in your password manager.
   - Region: the one closest to you.
   - Tap **Create new project** and wait about 2 minutes until it's ready.
3. **Value 1, the project ID.** Look at the address bar: `supabase.com/dashboard/project/`**`abcdefghijklmnop`**.
   The last part is the project ID. (Also under **Project Settings → General → Project ID**.)
4. **Value 2, an access token.** Open **supabase.com/dashboard/account/tokens**, tap **Generate new token**,
   name it `pockt-deploy`, and copy it. It's shown only once.

## B. Google AI Studio: the AI that sorts your posts (about 1 minute)

5. **Value 3, a Gemini API key.** Open **aistudio.google.com/apikey**, sign in with Google,
   tap **Create API key**, and copy it.

## C. GitHub: build and publish (about 4 minutes)

On a phone, if a menu below is missing, use your browser's **Request desktop site**.

6. Open your `pockt` repository on github.com.
7. **Settings → Pages**. Under **Build and deployment → Source**, choose **GitHub Actions**.
8. **Settings → Secrets and variables → Actions → New repository secret**. Add three secrets,
   with exactly these names:

   | Name | Value |
   | --- | --- |
   | `SUPABASE_PROJECT_REF` | Value 1, the project ID |
   | `SUPABASE_ACCESS_TOKEN` | Value 2, the access token |
   | `GEMINI_API_KEY` | Value 3, the Gemini key |

9. **Actions → Deploy Pockt → Run workflow → Run workflow.** It takes about 3 minutes.
   When the circle turns into a green tick, open the run: its summary shows your app's link,
   `https://YOUR-GITHUB-NAME.github.io/pockt/`.

   If it turns red, open the run: the summary says what to fix in plain words.

## D. On your phone (about 2 minutes)

10. Open the link in **Safari** (iPhone) or **Chrome** (Android) and create your Pockt account.
11. **Add to Home Screen.** iPhone: Share → Add to Home Screen. Android: ⋮ → Add to Home screen / Install app.
12. Open Pockt from your home screen, go to **Sync**, and follow the steps to add the sync shortcut.

That's it. Every change pushed to the repository republishes the app automatically.

## Inviting others

Send them your link. They create an account and add the shortcut. Each person sees only their own saves.
Everyone shares your free limits, so this suits friends and a small group. See "Free limits" in the README.

## Good to know

- **The repository is public, your data isn't.** Secrets stay hidden in GitHub, and nobody else's copy
  of the code can use them. Posts live in your Supabase database, where each account can read only its own.
- **The access token can manage your whole Supabase account.** If you think it leaked, delete it on the
  tokens page, create a new one, and update the GitHub secret.
- **A paused project.** Free Supabase projects pause after a week with no activity. Pockt's background
  sorting runs every 5 minutes, which normally keeps it awake. If it ever pauses, open the project on
  supabase.com and tap **Restore**.
