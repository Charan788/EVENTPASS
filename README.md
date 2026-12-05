# EventPass — Event Ticketing & Anti-Scalping Pass

**Project ID:** PST_PD_008  
**Team members:** Sk Ajijul Haque and Anumula Charan Tej  
EventPass is a browser-based event ticketing demo with two separate workspaces. Attendees can browse events, register, and show their own pass. Organizers can create events, track attendance, issue or replace passes, and scan QR codes at the door.

## Tech stack

- HTML5 and CSS3
- Vanilla JavaScript (ES6+), with no bundler
- Bootstrap 5.3.3 and Bootstrap Icons 1.11.3
- qrcodejs 1.0.0
- html5-qrcode 2.3.8 for camera-based QR decoding
- Supabase Auth and Postgres with row-level security
- Browser `localStorage` for display preferences and a temporary data cache

## File structure

```text
EventPass/
├── .gitignore
├── README.md
├── index.html
├── styles.css
├── js/
    ├── supabase-config.js
    ├── supabase.js
    ├── store.js
    ├── qr.js
    ├── validator.js
    ├── views.js
    └── app.js
└── supabase/
    └── schema.sql
```

The JavaScript files attach their modules to `window.EventPass` and load in the order shown in `index.html`.

## Feature walkthrough

### Event management

View sample events, create an event, update its details, and check capacity and pass totals.

### QR passes and door scanner

Issue attendee passes with an `EP1|...` payload. View the generated QR code, then check in using camera scanning when the browser supports it or by entering the pass code. A valid pass changes to Used after check-in.

### Dashboards and pass management

Organizer and attendee modes have separate home screens and navigation. Choose an event and review capacity, issued passes, remaining seats, check-ins, and check-in rate. Search attendees and filter by pass status. Revoke an unused pass, reissue a replacement, view a pass QR, or download the event's pass list as CSV. Each issued or replacement pass receives a new, unique pass ID and QR payload. Organizer-only pages require Organizer mode.

### About and demo guide

The About page includes a short evaluator walkthrough and explains what the browser-only security model can and cannot do.

### Attendee registration and organizer scanner

Attendee mode has its own event list, registration form, and pass view. Registration checks the event capacity and avoids issuing a second pass to the same email for the same event. Organizer mode has a separate event console, attendee dashboard, and scanner with camera and manual-code entry. The scanner uses html5-qrcode to decode camera frames across browsers that do not support the experimental BarcodeDetector API. Each new or replacement pass gets a fresh ID and QR payload. The organizer dashboard shows issued passes, remaining capacity, check-ins, recent scans, and attendee status.

The attendee home page uses event poster cards and a wallet-style pass summary. The plus button opens all organizer tools, and the light or dark appearance choice is saved in browser preferences.

### Profile

Attendees and organizers can edit their name, email, phone number, and optional organization from **My profile**. Profile details are saved to the current browser's anonymous Supabase session.

## Supabase setup

The app does not show a sign-in or sign-up screen. It creates a Supabase anonymous session in the background so the database can keep using row-level security. Enable anonymous sign-ins in the Supabase Dashboard under **Authentication > Sign In / Providers**. Each browser keeps its own anonymous identity; clearing browser data may make that identity and its organizer events inaccessible.

1. In the Supabase Dashboard, open **SQL Editor**, create a new query, and run `supabase/schema.sql` once.
2. The Project URL and publishable key are configured in `js/supabase-config.js`. The publishable key is intended for browser code; never put a secret or service-role key in this project.
3. In Supabase **Authentication > Sign In / Providers**, turn on **Allow anonymous sign-ins**.
4. Deploy the project and open it. EventPass starts without asking visitors to create an account.

The database does not receive the old browser sample records. New anonymous sessions start with an empty event list. Existing local demo data remains in the browser where it was created. Anonymous sessions are not recoverable like email accounts, so this setup is best for a demo and should not be used for real ticket sales or sensitive attendee data.

## Run locally

Keep the `js` directory beside `index.html`. Open `index.html` in a modern browser, or serve the folder from localhost. Bootstrap, icons, QR generation, and QR scanning load from CDNs, so an internet connection is needed. Camera use requires browser support, permission, and a secure context such as HTTPS or localhost. Opening the file directly may block camera access; manual code entry remains available.

Supabase stores event, pass, scan, and profile records. Browser storage keeps display preferences and the current signed-in session. If browser storage is blocked, Supabase still stores the account's event data.

## Demo security boundaries

This is an educational demo. The browser contains only the public Supabase key; row-level security and database functions control access. QR signing still uses a client-side demo checksum, so this is not production-grade ticket security. Production ticketing needs private-key signing and additional abuse monitoring.
