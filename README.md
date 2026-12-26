# Inspection App

Mobile-friendly web app for completing a South Australian residential tenancy inspection sheet item by item, with condition codes, comments and photos on every line item.

- Template from the SA Consumer and Business Services Inspection Sheet (July 2024): 15 rooms, 166 lines.
- Codes C D F G B S N for the landlord/agent (L) and tenant (T), several per item.
- Move-in (commencement) and move-out (termination) in one report; move-in results show beside each item at move-out, with a "Same as move-in" shortcut.
- Rooms and items are editable per report: rename, reorder, duplicate, remove, add.
- Water readings, keys, manuals/brochure, and drawn signatures for both inspections.
- Report view with print, and a PDF export matching the form (`pdf-export.js`, source in `pdf-export-src/`).
- Saves on every change on the device first, works offline, and syncs to the server when there is a connection. Backup/restore as a JSON file from the home screen.

## Two-party reports
1. The landlord fills in the inspection and submits it (move-in and move-out are submitted separately).
2. The landlord sends the tenant a one-time invite link. The tenant creates a username and password.
3. The tenant checks each line, agrees or gives a different view, adds comments and photos, signs and submits.
4. The report is then final and locked. Both can download the PDF and the photos: one zip holding the landlord's zip and the tenant's zip, with files named like `Kitchen - Stove Top - 1.jpg`.

Neither side sees the other's work until it has been submitted. The landlord can reopen until the tenant submits.

## Hosting
Static files plus one Vercel Function (`api/index.js`) and a Postgres database, which holds logins, reports and photos. There is no outside login service.
- In the Vercel project, open Storage, create a Neon database on the Free plan and connect it to the project. That sets `DATABASE_URL`. Tables are created on first use.
- `npm run setup-link -- https://your-site` makes the one-time link that creates the landlord login, and stores its hash in `api/_lib/setup.js`. Commit and deploy that file. Making a new link later resets the landlord's username and password.

## Security
Passwords are hashed with scrypt. Sessions are random tokens in HttpOnly, SameSite=Strict cookies, and only their hashes are stored. Ten wrong passwords in 15 minutes block that username and address for a while. Every access rule is enforced in `api/index.js`, and what one side writes is whitelisted in `api/_lib/clean.js` before the other side can load it.

## Development
No build step for the pages: plain HTML, CSS and JS.
```
npm install
DATABASE_URL=postgres://localhost/inspection npm run dev        # http://localhost:8000
TEST_DATABASE_URL=postgres://localhost/inspection_test npm test  # wipes that database
```
When changing app files, bump `CACHE` in `sw.js` so installed copies pick up the update.
