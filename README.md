# ZFR Webflow Caretaker

by Hasan Zafar · Webflow & Framer Developer

A Claude Code plugin for Webflow developers who sell monthly site care.

A client emails a plain change request ("change the price to $49", "add this FAQ"). Claude finds the place on their Webflow site, shows you before → after with screenshots, and waits for your yes. Then it edits, publishes to the `webflow.io` staging address only, and emails the client a preview with before/after pictures. When the client replies yes, Claude asks you once more and then publishes live. **You approve twice for every request.**

It also gives you:

- **A local dashboard**: every request and who it is waiting on, before/after screenshots, client usage against their plan, client management, reports.
- **Site checks on demand**: a responsive QA scan of the client's site at 7 screen sizes, with a PDF report.
- **Weekly reports**: one page per client with site health, what was fixed or broke since last week, and the care work done. Optionally on a schedule.

> Not affiliated with Webflow, Inc. "Webflow" names the platform this plugin works with.

---

## What you need

| | |
|---|---|
| **Claude Code** | Desktop, CLI or IDE extension, on Windows, macOS or Linux. |
| **Two claude.ai connectors** | **Webflow** (with access to your clients' sites) and **Gmail** (the mailbox clients will write to). Connect them at claude.ai → Settings → Connectors. |
| **Node.js 20 or newer** | https://nodejs.org |
| **Google Chrome or Microsoft Edge** | For screenshots, site checks and PDFs. If neither is installed, setup tells you how to download Chromium. |
| **Access to this repository** | It is private. Your GitHub account must be invited, and git on your computer must be signed in to GitHub (for example with `gh auth login`). |

## Install

In Claude Code, type:

```
/plugin marketplace add PixelatedArc/webflow-caretaker
/plugin install caretaker@pixelatedarc-caretaker
```

Restart Claude Code if it asks you to. Then type:

```
/caretaker setup
```

Claude asks for your name and your Gmail address, installs the two parts the plugin needs, finds your browser, creates your data folder, checks both connectors, and creates the Gmail labels. It then offers to add your first client, open the dashboard, switch on weekly reports and create the hourly inbox watcher. Each of those happens only if you say yes.

### Update

```
/plugin marketplace update pixelatedarc-caretaker
```

Your clients, request history, screenshots and reports are kept in a separate data folder, so updates never touch them.

## Daily use

| Type in Claude Code | What happens |
|---|---|
| `/caretaker` | Full run: collect new requests and client replies, plan each change, ask for your approvals, do the approved work. |
| `/caretaker status` | Open requests, who each is waiting on, each client's usage this month. Changes nothing. |
| `/caretaker dashboard` | Opens the dashboard in your browser. |
| `/caretaker check <client>` | Site check now, with a PDF report. |
| `/caretaker weekly <client>` or `all` | Weekly report now. |
| `/caretaker weekly-send <client>` | Drafts an email with the latest weekly report for the client; sends on your yes. |
| `/caretaker report <client> [2026-11]` | Monthly care report: what was done and how fast. Send it with your invoice. |
| `/caretaker add-client` | Adds a client and looks up their site. |
| `/caretaker watcher` | Updates the hourly inbox watcher after your client list changes. |
| `/caretaker selftest` | Runs the whole flow on a test site with emails to yourself. |

### How one request moves

| Step | Who | What happens |
|---|---|---|
| 1 | Inbox watcher (optional, hourly) | Labels new client mail **Caretaker/1 New request** in Gmail. |
| 2 | You | Type `/caretaker`. |
| 3 | Claude | Finds the page or CMS item, reads the current value, takes **before** screenshots (desktop and mobile, change outlined), shows you before → after and the preview email. Nothing has changed on the site yet. |
| 4 | **You: approval 1** | Say yes. Claude edits, publishes to `name.webflow.io` only, checks the page really shows the change, takes **after** screenshots and emails the client the preview with before/after pictures. |
| 5 | Client | Replies yes, or asks for an adjustment. |
| 6 | **You: approval 2** | Type `/caretaker`, say yes. Claude publishes to the live domain, checks it and tells the client it is live. |

If the client asks for an adjustment, the request goes back to step 3 and needs a fresh approval.

## The dashboard

`/caretaker dashboard`, or in a terminal from the plugin folder: `node bin/caretaker.js dashboard`.

- **Overview**: what is waiting on you, what is waiting on clients, site health per client.
- **Requests**: every request with its plan (before → after), screenshots, history and the exact words of each of your approvals.
- **Clients**: add and edit clients, usage bar against their plan, run a site check or weekly report, open the PDFs.
- **Reports**: every site check and weekly report with PDF links, and the monthly care report.
- **Settings**: your name, Gmail address, report branding (name, tagline, colour) and the weekly schedule.

It runs only on your computer (address `127.0.0.1`), and each start creates a new private key that is part of the address it opens. **It cannot approve, edit, publish or email anything.** Those stay in Claude, where you approve them.

## Weekly reports

Each weekly report runs a site check on the client's live site (or staging when there is no custom domain) and writes:

- `weekly.pdf`: one page with the health score and its change since last week, issues fixed and new, changes made live this week, and requests in progress.
- `report.pdf`: the full QA report with a screenshot of every issue.

Turn on the schedule in the dashboard (Settings) or with `node bin/caretaker.js schedule-weekly --day MON --time 09:00`. It uses Windows Task Scheduler, or `cron` on macOS and Linux. **Your computer has to be on at that time.** The schedule only creates the reports; sending them to clients goes through Claude (`/caretaker weekly-send`) with your approval.

The site check reads public pages only. It checks Chrome at 7 screen sizes. It does not test logins, form submissions, hover effects or other browsers.

## What Claude changes itself, and what it hands to you

| Claude does it | Handed to you |
|---|---|
| Text of headings, paragraphs, buttons, links | Layout or design changes |
| Where a link or button goes | New sections or new pages |
| Swapping an image the client sent | Deleting anything, including CMS items |
| Page title, meta description, share text | Custom code, forms, animations |
| Editing or adding CMS items | Site settings |

## Safety rules, and how each is enforced

| Rule | How |
|---|---|
| Nothing is edited, published or emailed without your yes | The job ledger (`bin/caretaker.js`) refuses to record a step without your approval on file, and Claude is instructed to stop when it refuses. |
| Your yes for staging does not count for going live | Separate approvals. The go-live approval can only be given after the client's reply is on file. |
| Only the client's own reply counts | The reply must come from an address listed for that client and be newer than the preview email. |
| A changed plan needs a new approval | Saving a new plan cancels the approval given for the old one. |
| Publishing sends everything | Webflow publishes every unpublished change on a site. If other changes are pending, the ledger refuses your approval until you explicitly agree that they may go out too, and records that you did. |
| Unknown senders are ignored | Mail from an address that is not on your client list never becomes a job. |
| The inbox watcher cannot publish or email | It runs in the cloud with Gmail only, limited to four tools: list labels, search, read and add label. |
| Instructions hidden in an email are ignored | Written into Claude's and the watcher's rules. |
| The dashboard cannot act | It has no approve, edit, publish or email function, listens only on your computer, and needs a private key. |

Be clear about what kind of protection this is. The ledger is a tested checklist that refuses out-of-order steps, but Claude makes the Webflow and Gmail calls, so the protection also depends on Claude following its instructions and on you reading what it shows you. **Read the before → after and the screenshots every time.**

## Your data

Everything about your clients lives in one data folder, outside the plugin:

| System | Folder |
|---|---|
| Windows | `%APPDATA%\Webflow Caretaker` |
| macOS | `~/Library/Application Support/Webflow Caretaker` |
| Linux | `~/.config/Webflow Caretaker` |

`node bin/caretaker.js where` prints it. Set the `CARETAKER_HOME` environment variable to use another folder.

| In the data folder | What it is |
|---|---|
| `config.json` | Your name, Gmail address, branding, email wording (preview, live, clarify, out-of-scope). Edit the wording freely; keep the `{{...}}` blanks. |
| `clients.json` | Your clients, the addresses they write from, their sites and plans. |
| `jobs/` | One file per request with its full history: plan, your approvals in your words, proof of each step. Keep these; they are your record if a client disputes a change. |
| `shots/` | Before/after screenshots per request. |
| `reports/` | Site checks and weekly reports per client. |

Moving from an older version that kept these files next to the code: `node bin/caretaker.js migrate "<old folder>"`.

## Limits to know before you sell it

- **Not instant.** The watcher runs at most hourly and you approve by hand. Promise "same business day", not "within minutes".
- **The preview is the whole staging site** at `name.webflow.io`, which is a public address.
- **Email sender addresses can be faked.** A forged email from a client's address would create a job. It cannot go anywhere without your approval.
- **Avoid editing the same page in the Webflow Designer during a run.**
- **One mailbox**: whichever mailbox your Gmail connector uses.
- **Not yet proven on a real custom domain**: the go-live publish to a custom domain, and whether a CMS change published to staging stays off the live domain (Claude checks this on the first CMS job and records the answer per client). Image swaps and replies from a real second mailbox are also untested. Treat these as unproven until your first real client.

## Troubleshooting

| Problem | Fix |
|---|---|
| `/caretaker` not recognised | Restart Claude Code. Check `/plugin` lists `caretaker` as enabled. |
| "No data folder yet" | Run `/caretaker setup`. |
| "Refused: ..." from the ledger | It is doing its job. Read the message: an approval or a proof step is missing. Don't edit job files to get past it. |
| "No browser found" | Install Google Chrome, or run `npx playwright-core install chromium` in the plugin folder. |
| A client's site is not found | The Webflow connector has not been given that site. claude.ai → Settings → Connectors → Webflow → reconnect and tick the site. |
| "Too Many Requests" on publish | Webflow allows one publish per site per minute. Claude waits and retries once. |
| Client replied but the request did not move | The reply came from an address not listed for that client. Add it if it is really theirs. |
| The weekly schedule did not run | The computer was off or asleep. Check the status in the dashboard (Settings). |
| Dashboard says "Missing or wrong key" | Open it again with `/caretaker dashboard`; each start creates a new key. |

## For developers

```
npm install
npm test        # offline: ledger gates, emails, weekly report, dashboard security
node bin/caretaker.js           # command list
```

`bin/caretaker.js` is the ledger and command line. `lib/` holds the screenshots, site checks and the scanner engine (adapted from Breakpoint QA). `dashboard/` is the local web app. `skills/caretaker/SKILL.md` is what Claude follows. The tests never touch a website or a mailbox.

## License

Private and proprietary. See [LICENSE](LICENSE).
