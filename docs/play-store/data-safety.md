# Play Console: Data safety form (draft answers)

Worked out from the code and `SPEC.md` on 2026-10-16; updated on 2026-11-13 (AI auto-sort) and 2026-12-30 (Delete account live, Tidy with AI, public pages, 30-day Trash, and the Cloudflare Google Calendar helper). Paste or tick these in Play Console under App content > Data safety. Anything marked **OWNER CHECK** is a judgment call that Google's own definitions leave open, so please read it before you submit. This is not legal advice. The answers must match the privacy policy (https://ezhang43.github.io/note-board/privacy/); if what the app stores changes, update both.

Files checked:
- `src/sync/firebase.ts` (Google sign-in with Firebase Authentication) and `src/sync/database.ts` (Cloud Firestore, offline cache; `sendFeedback`: Send feedback saves the note with the person's email and account number)
- `src/store/collab.ts` (what other people see when a board is shared: Google name and photo address, never the email)
- `src/store/sync.ts`, `src/store/versions.ts`, `src/model/trash.ts` (what is saved online: boards, 30-day Trash and version history)
- `src/store/publicPage.ts`, `src/model/publicPage.ts` (published read-only public pages and ownerless tombstones)
- `src/store/account.ts`, `delete-account/index.html` (in-app Delete account and the website deletion page)
- `firestore.rules` (only the owner reads their boards; shared boards only by the people who have them; public pages by link)
- `src/calendar/google.ts`, `src/calendar/helper.ts`, `calendar-helper/`, `src/store/calendar.ts` (Google Calendar: scope `calendar.events`; events stay in memory only; encrypted refresh token kept on Cloudflare Workers KV under the account ID until Disconnect calendar or Delete account)
- `public/sw.js`, `src/model/persist.ts` (copies kept on the device)
- `package.json` and a search of `src/` and `index.html` (no advertising, crash-reporting or tracking library; since 2026-10-19 the published pages load GoatCounter, a cookie-free counter for page visits and, since 2026-12-04, anonymous main button-name counts, see Analytics below)
- `privacy/index.html` (what the policy promises, effective December 29, 2026)
- `mcp/` (the Claude connector; see below, it is not part of the app)
- `src/store/ai.ts`, `src/model/aiCategories.ts`, `src/model/aiTidy.ts`, `src/components/VizAiSort.tsx`, `src/components/AiTidyDialog.tsx` (the AI buttons: what is sent to Anthropic with the person's own key, see "Sharing with third parties")

## Summary answers

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | Yes |
| Is all of the user data collected by your app encrypted in transit? | Yes (everything goes over HTTPS: Firebase, Google sign-in, Cloudflare calendar helper, the website) |
| Do you provide a way for users to request that their data is deleted? | Yes. In-app **File → Delete account…** (on a phone, **⋯ → File**) and the website **Delete your account** page (`https://ezhang43.github.io/note-board/delete-account/`), plus email (`ezhang43@gmail.com`, deleted within 30 days) if they can't sign in or want sent feedback deleted. |
| Data shared with third parties? | Yes (owner decision, 2026-11-13: "Yes, to be safe"; see "Sharing with third parties" below). What leaves: once the person has saved their own Anthropic key, **Sort with AI** (when pressed or automatically when opening the Visualizer, unless unticked) sends the text of finished checklist items (and for a finished sub-item, its parent item's text as context) from their own boards, and **Tidy with AI** (only when pressed) sends the full text of the one selected note (up to 20,000 characters) from their own boards. Both include boards they share with others (still their own boards), never boards someone else shared with them, go straight from their browser to Anthropic with their own key, and never pass through BusyAnts. |
| Independent security review / "Committed to Play Families policy" | Leave "No" / not applicable. The app is not designed for children (privacy policy: not meant for children under 13). |

## Data types collected

For each type: Collected = yes. Shared = no, except "Other user-generated content", which is declared shared: finished checklist items (and, for a sub-item, its parent item's text) and, when Tidy with AI is pressed, the selected note's text, sent to Anthropic with the person's own key (see "Sharing with third parties"). Processed ephemerally = no. Required (not optional), because sign-in is needed to use the online app, except Health info, which is optional. Purposes: App functionality and Account management (nothing else: no advertising, personalization or fraud prevention; the page-visit counter is covered under Analytics below).

| Play category | Data type | Collected? | Why / where it comes from | Purposes |
| --- | --- | --- | --- | --- |
| Personal info | Name | Yes | Google account name, kept by Firebase Authentication; shown to people you share a board with | App functionality, Account management |
| Personal info | Email address | Yes | Google account email, kept by Firebase Authentication; used to sign in and saved with feedback the person sends, so the owner can reply; never shown to others | Account management, plus OWNER CHECK: Developer communications (for replying to feedback) |
| Personal info | User IDs | Yes | The Firebase / Google account number, used to store your boards, to tell who has a shared board, to index your encrypted Google Calendar refresh token on Cloudflare if you connect Calendar, and saved with feedback the person sends | App functionality, Account management |
| Photos and videos | Photos | OWNER CHECK, recommended: tick "Photos" | Only the web address of the Google profile picture is stored and shown to people you share a board with; the app does not read your photo library or camera. Google's form has no "profile picture" type. Ticking Photos is the cautious, honest choice. | App functionality |
| App activity | Other user-generated content | Yes | Everything on the boards: names, notes, checklist items, links, colors, sizes, positions, comments on shared boards, deleted boards kept in Trash for 30 days, read-only copies of published public pages (with no account details), version history and shared-board lists; plus the text of feedback the person chooses to send (the Feedback button). Shared: yes, optional — with the person's own Anthropic key, finished checklist items (and a sub-item's parent text) via Sort with AI / Sort automatically, and the full text of a selected note (up to 20,000 characters) via Tidy with AI | App functionality, plus OWNER CHECK for feedback: Developer communications (or App functionality) |
| Health and fitness | Health info | Yes, optional | Weights the person enters in the Habits panel, with their dates, and habit names and ticked days, which can be about health. Stored with their boards and in version history; not shared (OWNER CHECK: Google may place some habits under Fitness info; tick that too if you want to be cautious) | App functionality |
| Calendar | Calendar events | No (OWNER CHECK) | If the person connects Google Calendar, events go from Google straight to the device and are kept in memory only; BusyAnts keeps no copy of events and never sends them to Anthropic. (BusyAnts does keep an encrypted Google OAuth refresh token on Cloudflare Workers KV under the user's account ID so Google's window doesn't reopen every hour; it is deleted on Disconnect calendar or Delete account.) Google counts data as "collected" when it is sent off the device to you or a third party, so Calendar events itself is likely "not collected". If you want to be extra cautious, tick Calendar events as collected, optional, App functionality, not shared. | (App functionality, if ticked) |

Types that are **not** collected (as far as the code shows): approximate or precise location, physical address, phone number, race, political or religious beliefs, financial info, messages (emails, SMS), contacts, audio or video files, files and docs other than the boards, web browsing history, installed apps, crash logs, diagnostics, device or other IDs (advertising ID). For app interactions / analytics, see the cookie-free GoatCounter counts under Analytics below; the app has no advertising or crash-reporting library.

OWNER CHECK: servers like Firebase, Cloudflare and GitHub Pages receive an IP address whenever the app loads or refreshes Calendar access, as any web server does, and Google Fonts also receives it. Google's guidance says that data logged only transiently for serving the request does not need to be declared, but if you want to be very cautious you can tick "Device or other IDs" or note the IP in your policy. The privacy policy already mentions the IP address.

## Sharing with third parties

What happens, as built: BusyAnts itself shares nothing. The one thing that leaves for a third party is this: once the person has typed their own Anthropic key into AI settings, two features send text straight from their browser to Anthropic with their own key (never through BusyAnts):
- **Sort with AI** (when pressed, or automatically when the Visualizer opens on By category unless "Sort automatically" is unticked): sends the text of finished checklist items from the person's own boards (never from boards someone else shared with them; for a finished sub-item, also the text of the item it sits under as context).
- **Tidy with AI** (only when pressed on a note): sends the full text of the one selected note, up to 20,000 characters, from the person's own boards.

A board the person shares with others is still their own board, so what others write on it can be sent when the person uses these buttons. Board names, list names and other notes are not sent, and calendar events are never sent.

Answer (owner decision, 2026-11-13: "Yes, to be safe"): **Data shared with third parties: Yes.** Type: App activity > **Other user-generated content** (finished checklist items and, when Tidy with AI is pressed, the selected note's text). Shared: yes, optional, purpose App functionality. With Sort automatically the user no longer starts each transfer themselves, so Google's "user-initiated" exception may not apply; declaring it as shared is the right answer, not only the cautious one. Keep the same answer as the privacy policy.

OWNER CHECK (updated 2026-12-30): if the Play Console form was already filled in before Tidy with AI, check that **Other user-generated content** is still marked collected, shared, optional, App functionality, matching the updated privacy policy.

Reasoning for the rest, using Google's definitions:
- Google Firebase (Authentication and Cloud Firestore) stores the data on BusyAnts's behalf. Google says that transferring data to a "service provider" that processes it on the developer's behalf is not "sharing". Firebase is that kind of processor, so it is declared as collected but not shared.
- Cloudflare (Workers and Workers KV) runs the BusyAnts calendar helper that stores each connected user's encrypted Google Calendar refresh token on BusyAnts's behalf. Like Firebase, it acts as a service provider/processor, not "sharing".
- GitHub Pages only serves the site's files.
- Google Fonts and Google Calendar are Google services used directly by the person's device.
- Anthropic (Sort with AI, Sort automatically and Tidy with AI): sends finished checklist items (with a sub-item's parent text) or a selected note's text from the person's own boards straight from their browser to Anthropic using their own key, never through BusyAnts. Declared as shared (see above).
- Sharing a board with another person or publishing a board as a public read-only page is an action the user deliberately starts in the app (with clear controls to turn links off or unpublish), and Google says user-initiated transfers are not "sharing".

OWNER CHECK: if you read it more strictly, you could answer "Yes" for Name and Photos (shown to people the user shares a board with). The recommended answer stays "No" because it is user-initiated and in-app. Pick the one you are comfortable with, and keep it the same as the privacy policy.

## Security practices

- Encrypted in transit: Yes.
- Data deletion: Yes. Both the in-app **Delete account…** button (File menu; on a phone, ⋯ → File) and the website **Delete your account** page (`https://ezhang43.github.io/note-board/delete-account/`) are live.
- Data deleted when requested: deleting an account in BusyAnts immediately deletes boards, Trash, version history, public pages, boards you shared (for everyone), your name/photo on shared boards, your comments on shared boards you are still on, your Cloudflare calendar refresh token (and revokes it at Google), and your sign-in. Only small ownerless tombstones stay (one marking the account deleted so stale offline devices can't re-upload, and one per public page so old links can never be reused; none contain boards, name or email). Feedback the person sent is the one exception to in-app Delete account (it stays so the owner can still read and answer it); emailing `ezhang43@gmail.com` deletes feedback (or the whole account including feedback) within 30 days. Deleted boards sit in Trash for 30 days unless removed sooner with **Delete now**.
- Encrypted at rest: not asked by the form. Firebase encrypts at rest by default, and the Cloudflare calendar refresh token is encrypted before storage.

## The Claude connector and other items asked about

- Claude connector (`mcp/`): a local tool the owner runs on their own computer, for Claude Desktop or Claude Code. It is not part of the Android app and sends nothing to BusyAnts's own servers other than the same Firestore reads and writes the signed-in person's own account makes. It does not affect the Data safety form for the app.
- Analytics: since 2026-10-19 (job 117) the published site counts page visits with GoatCounter (busyants.goatcounter.com), and since 2026-12-04 (job 379) pressing an allowlisted main button sends only that button's name as a GoatCounter event (`src/buttonCounts.ts`): no cookies, no user ID, no board contents or card/board names ever sent, loaded and run only on the published address. OWNER CHECK: decide whether Google's form needs an answer for this (e.g., App activity > App interactions, analytics, since anonymous button names are now counted alongside page visits) before filling it in.
- Backups: "Download backup" saves a file on the person's device; BusyAnts never receives it.
- Version history: stored online with the boards (newest 100); covered by "Other user-generated content".
- Sign-in: Google sign-in only (OWNER CHECK: Google's form may ask whether the app lets people sign in with an account created outside the app, which is the "account creation" question. Answer: sign-in uses a Google account; account creation is Google's).
- Ads: the app has no ads. In "App content > Ads" answer: No ads.
- Buy me a coffee: a link that opens a separate website; no data is sent by the app.

## When the Trusted Web Activity wrapper exists

Because the Android app will be the same website inside a wrapper, the answers above stay the same as long as the wrapper adds no analytics or other library (beyond the website's GoatCounter counter above). Re-check this form when the wrapper is built (a separate future job). OWNER CHECK.
