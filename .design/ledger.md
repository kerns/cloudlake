# Design ledger: Cloudlake

## Base
- Base system: **shadcn/ui, style Lyra** (`base-lyra`, on Base UI), asked for by the owner on 2026-12-29: "a light design system, like shadcn", "I like the square look, so keep that". It covers the dashboard (`packages/server/dashboard/`, served at `/admin`) and, as plain CSS after it, the server's pages without a script (`public/ui/server.css`: sign-in, setup, problems).
- The example website (`examples/website/`) is a site of its own with its own look, "Plain", below.
- **Look: "Ink and water"**, 2026-12-31, after the owner asked for more personality, WorkOS's sidebar and Linear as examples, a database icon for each dataset, less chart, no JetBrains Mono, and the dark "Open Studio" button. It replaces "Tone" in graphite with a green signal.
- Signature: white pane beside a very light grey-blue menu, cool greys (hue 230 to 240) · one dark ink, `--primary`, for the filled button (one per screen) and checked boxes; in the dark it is almost white · `--signal`, a deep teal, only for icons that name a kind of thing, the open page and links in text · the sign of a project: five by five pixels of water made from its ID (`src/mark.ts`), the only bright thing on a page, also its favicon and on the sign-in page · hairlines (1 px `--border`) around cards and tables and between the groups of the menu; no shadows on cards · corners 6 px on controls, 10 on cards, menus and dialogs · **Inter for everything, figures too**, by weight: 600 for titles and what counts, 500 for names and labels, 400 for the rest; tabular figures in columns. `--mono` is the system's own and only for code, commands and keys · 24 px title · Phosphor icons in the menu, before each name in a table or list of things (database, key, globe, webhook, person) and before each kind in the log, never as decoration of a heading; Lucide for actions in what drops down · charts small and quiet: grey 44 px bars without axes, the hour one points at in `--signal`, failures as small red marks, always with the figures beside them · the kit's own short motion · light and dark
- **Spacing: two numbers.** `--row` (48 px) and `--corner` (6 px). `--control` 36, `--dense` 40 (log, latest mutations), `--pad` 20 (inside cards), `--near` 12, `--gap` 24, `--between` 32, `--block` 40, `--lines` 11 (above and below the words of a row), `--control-in` 30 and `--end` 11 (so that a sign at the end of a row ends where the text does) are made from `--row`; `--corner-in` and `--corner-out` from `--corner`. Avatars, the project's mark and checkboxes stop at 6 and 4 px, or they would read as round. No new height or padding without one of them.
- Layout: PageContainer, PageHeader and PageSection of Supabase's design system (Apache 2.0; the measures and the idea, no code): one column of at most 1200 px (the log 1600), title and explanation, the action at the right, sections with the same gap. Compared with shadcn's block dashboard-01, whose thin title bar and full width are what looked cramped here.
- Focus: one solid 2 px outline in `--ring`. Buttons: outside, 2 px away. Fields and selects: on their edge. Menu items, sort heads, buttons in cards, code: inside. A row that opens: around the whole row. Text links: 4 px away.
- Exceptions: radio buttons stay round, because a square one reads as a checkbox · the Copy button inside a field is the kit's small one, 44 px for fingers
- Tokens and changes to the kit: only in `dashboard/src/index.css`, never in `components/ui`, so the kit can be updated: the greys and the green, sizes from the two numbers, darker field borders and grey text, 13 px for `text-xs`, success and warning, a solid focus outline, dialogs that dim instead of blur and scroll when too tall, 44 px for fingers, reduced motion, no ligatures in addresses. `server.css` repeats the values.
- The page's policy allows no style but this server's files: sonner's comes from its own CSS file, Base UI's are switched off (`CSPProvider`)
- Names, the same in the dashboard and the docs: People, CORS origins, Webhooks (with Deliveries), API tokens, Datasets, Log; Admin, Editor, Viewer
- Voice (owner, 2026-12-29: "you need to speak to your audience, which is a technical audience"): written for developers who know Sanity. Use the terms of the API and of Sanity (origin, credentials, filter, projection, visibility). Never define them. A page's line says something they cannot guess (a limit, a default, a side effect) or is left out. Buttons: verb and noun. Confirmations: what breaks, and when. Status codes as they are. This replaces the wording for people who do not program.

## Components
| Component | Source | Rebuilt? | Date |
| --- | --- | --- | --- |
| Button, Input, Textarea, Select, Checkbox, RadioGroup, Field, Dialog, AlertDialog, DropdownMenu, Sidebar, Empty, Avatar, Card, InputGroup, Skeleton, Sonner | shadcn/ui Lyra, stock | no | 2026-12-29 |
| `Page`, `Heading`, `Section`, `Command` (the terminal line) | own, layout only | no | 2026-12-29 |
| `None` (Empty), `Trouble` | own compositions of the kit | no | 2026-12-29 |
| `Face` (Avatar), `Mark` (the sign from the ID), `More` (DropdownMenu), `Pick` (Select), `CopyField` (InputGroup) | own compositions of the kit | no | 2026-12-29 |
| `Confirm` (AlertDialog), `FormDialog` (Dialog and Field; less used fields under a native `<details>`) | own compositions of the kit | no | 2026-12-29 |
| `LinkButton` (a link with the kit's button classes, as Base UI's Button would tell screen readers it is a button) | own | no | 2026-12-29 |
| `Switcher`, `Lake`, `Which` (the other Cloudlakes, under the name at the top left; static text while there are none): Sidebar and DropdownMenu, with Base UI's `LinkItem` | own composition of the kit, after shadcn's team switcher | no | 2026-12-30 |
| `Way` (a title, a line and one thing to do) in "Export dataset" | own, layout only | no | 2026-12-30 |
| `Menu` (Sidebar, DropdownMenu), `Door` (Card: signed out, your account, did not start), "Details" of a message with its tries | own compositions of the kit | no | 2026-12-29 |
| `DataTable`, `Listed` (a table still coming, failed, empty or there), `Blank` (its loading rows): every table of the dashboard. Sorting by the heads, rows that open in place, and for the log chosen columns and widths, remembered in the browser | TanStack Table 9 (asked for by the owner), drawn with own native markup on the tokens | yes | 2026-12-29 |
| `Status`, `Frame`; `Facts` (names and values), `Address` (breaks after a slash or a full stop), `CopyButton` | own | no | 2026-12-29 |
| `Traffic` (facts and bars by the hour, by mouse, touch and arrow keys), `Ticks` (a webhook's last 24 deliveries) | own SVG | no | 2026-12-29 |
| "Needs attention", `DatasetsGlance`, `Connect` (client configuration), the addresses and "Next steps" on the overview (`Changes`, the latest mutations, went on 2026-12-31: the log has them) | own compositions of `Frame` | no | 2026-12-29 |
| `Ai` (names and values in a `Frame`, as on the overview; the model is changed in `FormDialog`, whose fields can now depend on another one with `when`) | own composition of the kit | no | 2027-01-01 |
| "Blocked in the last 7 days" on CORS origins: `Section`, `Listed` and the small outline button, only there when something was blocked | own composition of what is above | no | 2026-12-30 |
| `Code` (what a webhook sent and was answered, a query and its parameters) | own, a `<pre>` on `--pane` | no | 2026-12-29 |
| `Log` (`DataTable` at `--dense` from 1280 px, two lines per request below that; filters are Input and `Pick`, and stay in sight with the heads); "Open in Vision" is the outline button at the foot of a query's details, as "View deliveries" is of a webhook's | own composition of the kit | no | 2026-12-30 |
| Sign-in, "Continue as …" (the title, one button, a link to the form), setup and problem pages | plain CSS after Card, Field, Input and Button | yes | 2026-12-29 |

## The Studio plugin `@kerns/cloudlake-studio-ai`
- Base system: the Studio's own `@sanity/ui` and `@sanity/icons`, nothing of ours: it is a guest in somebody's Studio and has to follow its theme.
- One sparkles button in the row of a field's own buttons, only on text fields (`Menu` of Studio's field actions). Everything else is in one Dialog: Instructions (TextInput, focused), then proposals (ghost Buttons over the full width), a draft (Card) or each changed paragraph as Now and New. One filled button, "Insert" or "Replace". No colours, sizes or motion of its own.
- 2026-12-30, one critic with the running code instead of the full council (the look is Studio's): fixed proposals that did not look like buttons and had no visible focus, focus on the close button, focus lost after closing, an empty gap without instructions. Not seen again by the critic; covered by browser tests.

## The example website: "Plain"
- Base system: other: plain CSS with custom properties, chosen 2026-12-27 because the server's pages run under a strict content security policy without a framework, and the example site is server-made HTML
- Direction: "Plain", chosen by the owner on 2026-12-27 out of three mockups (Plain, Journal, Night chart). It replaces Hallmark's theme "Editorial" with condensed Bricolage Grotesque, which the owner rejected as unprofessional. Do not bring that back.
- Incumbent sources: Sanity Studio's own look, as the page people come from and go to: Inter, white, hairlines, one blue
- Tokens: `:root` in `examples/website/public/site.css`
- Signature: radius 6 on controls and 10 on cards · hairline `--color-rule` around cards and between rows · shadow on dialogs only · density regular, controls 40 px and 44 px for fingers · icons none, except the magnifier in the menu · photographs carry the colour, in one register: cold light, northern lakes · type Inter, 600 for heads, 500 for labels and controls, 400 for reading · one filled blue button per form, red only in the dialog that removes something · motion still: no transitions at all

### Components of the example website
| Component | Source | Source id | Rebuilt? | Date |
| --- | --- | --- | --- | --- |
| Button, field, select, checkbox row | own, after the chosen mockup | Plain | no | 2026-12-27 |
| Quiet button (blue text; dark and underlined where it removes something), problem note, done note (sticky, so it is seen in a long list) | own | Plain | no | 2026-12-27 |
| Card: sign-in, add form, table, note on the site | own, one recipe | Plain | no | 2026-12-27 |
| Secret panel (the card, tinted blue, monospace token) | own | Plain | no | 2026-12-27 |
| Dialog | native `<dialog>` | | no | 2026-12-27 |
| Top bar with the four places | own | Plain | no | 2026-12-27 |
| Loading rows, empty row | own | | no | 2026-12-27 |
| Site: header bar with menu and search, article with quote and author line, onward link, message page (`.plain`), footer | own, after the chosen mockup | Plain | no | 2026-12-27 |
| Site: bar "You are seeing drafts" (`.draft`), only in a preview outside the Studio | own, the header bar's recipe and the existing button | Plain | no | 2026-12-27 |
| Site: sections an editor builds pages from: opening (`.hero`, the picture across the page with the words on a sheet over its lower edge, or both side by side), notes (`.cards`, `.cards.lead`, `.lines`), lakes with their charts and figures (`.lakes`, `.facts`), text and picture (`.beside`), `.gallery`, `.quote` | own, on Plain's tokens | Plain | no | 2026-12-31 |
| Site: note with a picture across the page (`.across`), lake page with chart and figures (`.measured`), search | own, on Plain's tokens | Plain | no | 2026-12-31 |
| Depth chart | own, `scripts/draw-charts.mjs` | | no | 2026-12-27 |

Notes: the chart's blues are data, not interface colours; its ground is the page's own white. Numerals in the chart are Helvetica because they are part of a PNG made in Node.

## Picks
- Dashboard layout: the kit's Sidebar beside one pane of rows, over the top tabs of the present page and Astryx `settings-sidebar` (same idea, other system). Judge: skipped, the owner chose the system.
- Table of people and tokens: native table with inline forms over Astryx Table and 21st data-table: both need React, which these pages do not have. Judge: skipped, no candidate from either system can run here.
- The direction itself was picked by the owner from rendered mockups, which outranks a judge (rule 6).

## Council

Ink and water, and the demo website, 2026-12-31: two critics (one for the dashboard, one for the website and its Studio), both said "fix, then ship". One round; the fixes were checked in Chromium at 390 and 1440 px, in light and dark. The critics have not seen them again.

- Fixed, dashboard: bars in the main colour drew the eye before the datasets, now small and grey; failure marks as strong at 1 % as at 50 %; two ways to copy the project ID side by side; mixed icon weights and an icon that meant two things; other Cloudlakes with the wrong sign; uploads listed as changes in the log; pale edge of the search field; people without a picture on phones.
- Fixed, website: links from the content could run a script or leave for another site (`address` in `src/parts.js`, the same rule in the Studio); values of a lake went into the page unescaped; broken numbering and quotes with a side stripe; long names wider than a phone; an opening without a picture had no space; one H1 on every page and no skipped heading levels; empty sections and texts; alternative text shown as a caption; charts with wide empty margins and a colour scale of their own each, now one scale; a photo and a text of Eagle Tarn that did not fit each other; a page at two addresses.
- Rebutted: a link to the dashboard on the public search page. The website exists to show how CORS works, and only an admin gets past the sign-in.
- Left: `cloudlake demo` stopped with SIGTERM can leave a secrets file that only its owner can read in the temporary folder; Safari; a real screen reader.

Menu of Cloudlakes, 2026-12-30, two critics (Production; Lineage with Redline), one round: both "fix, then ship". They have not seen the fixes.

- Fixed: choosing the open one threw away filters and the page of a webhook; the address too faint on a highlighted line in the dark (3.5:1); the phone's drawer staying open; a wrong address stopping the whole page; long names without a way to read them; focus corners; marks out of line at other row heights; no sign of being open.
- Left: a real screen reader; Safari; names are as fresh as the last command (DECISIONS 68).
- "Export dataset" was rewritten the same day after a look at it (texts cut by the command boxes, commands broken inside words); no critic has seen it.

Tables, states and cleanup, 2026-12-29, after the owner approved the look. Two rounds: three fresh critics (design, states, leftovers), then one more on the running page. "Fix, then ship" both times. Everything listed as fixed was provoked again by script in Chromium, WebKit and Firefox; the critics have not seen the last fixes.

- Fixed, round one: a rule for open rows that also hit every dialog and menu and made their backdrop opaque; lines drawn over "Show new" on phones; TanStack's own head read out as source code; columns pushed out of the table; rows gone when a later fetch failed; focus lost after "Clear filters" and "Show more"; dialogs that collapsed while closing; filters of the log lost on the way back (they are in the address now); a red dot in the menu on two pages only; one Tab stop per table instead of a hundred; the log a real table from 1280 px (From leaves first); one format for durations, one wording for failures, one list of roles; radio buttons empty in forced colours; no page when the browser's storage is full.
- Fixed, round two: a column that got narrower when dragged wider; the pressed row jumping when the open one above it closed; the overview's chart pushed down by late news; the webhook page's skeleton without its upper half; "Not updating" without a way to try again; a saved role not shown when the list failed; toasts over a dialog's buttons on phones; menus as dark as dialogs; the deletion that did not start in its field; hover on rows that do nothing.
- Rules made: red buttons only for what is lost for good. A row lights up only when it opens. Confirming buttons are verb and noun.
- Rebutted: the scroll position of the log after "back" (it has newer lines then). "Last 24 hours" for 23 to 24 of them (whole hours). A migration for the table of the log before this one (nobody has it). Tests for the kit's class names (the check of sizes covers them).
- Left: a real phone; a real screen reader.

Tone in graphite, 2026-12-29, two rounds (Floor, Redline, Production and Lineage; then one fresh critic on the running page): "fix, then ship" both times. What they found was provoked again by script afterwards, from 320 to 1440 px, at rows of 38, 48 and 60 px; they have not seen the last fixes.

- Fixed, round one: field borders under 3:1; the filters covering Pause; focus lost after "Create token"; outlines cut off; a focused line behind the filters; the list moving when lines arrive; figures by the hour only for a mouse; rows of one line that differed by up to 5 px; chosen cards too green.
- Fixed, round two: hosts broken inside a word; half the queries cut from 1280 to 1440 px; names squeezed into five lines on a tablet; lists that jumped when they arrived; a chart that loaded as a half-empty table; the two cards at the foot of the overview level only at 48 px; menus beside their word; actions beside the back link instead of the title; the order of buttons in dialogs on phones; signs 5 to 7 px off for fingers.
- Rebutted: pure greys (the owner's theme); 80 words and the stamp (settings, not a landing page); the arrow on "Open Studio" (it leaves the page); an action inside empty lists (it is in the head of the page); the kit's own transitions.
- Left: a real phone; a real screen reader.

Log page, 2026-12-29: Production, Redline and Lineage said "fix, then ship"; one round. What they found was provoked again by script or test afterwards; they have not seen it again.

- Fixed: a filter that could not be set back; "Show older" ending in another search, or failing out of sight; texts over each other on phones; focus outline, touch size and open state of a line; new lines pushing the list while somebody reads; no visible sign of pausing; bare codes ("303") where a word says more; "Changed" for a change that failed; a blocked website that could not be chosen or added from there.
- Rebutted: no filled button (nothing here is the one thing to do). Addresses stay long in the details (they are copied from there). `webhooks log` keeps its name (documented; it is the log of one webhook).
- Left: new lines can still move a line away under a resting mouse; the list gives way to a skeleton during a search.

Dashboard (the real one), 2026-12-29, two rounds: all said "fix, then ship"; the second round was the Production critic alone, who used the running page. After it, five of its findings were provoked again by script, and the browser tests ran.

- Fixed, round one: a one-time key lost by closing while it was saved; dialogs closed by a late answer or left over another page; four sentences that were not true; Ctrl+B hiding the menu for good; settings overwritten before a list had loaded; polls that wiped the list; trimmed passwords; no question before "Private" and "Block signing in"; answers explained in words before the code; failing webhooks above everything on the overview; label weights, focus outlines and dark cards the same on the sign-in page and the dashboard; wording for people who do not program.
- Fixed, round two: a form that opened late over another one; an error out of sight in a long form; slow answers that never showed; people already signed in at a blocked address.
- Rebutted: other hue, warm greys, stamp, 80 words (the owner's kit and choice; settings, not a landing page). The terminal line stays at the bottom (approved mockup). The kit's own transitions of toasts. "Show" beside a new password.
- Left: site icons; a real screen reader; Safari.

Dashboard (mockup), 2026-12-29: Floor, Redline, Production and Lineage all said "fix, then ship". One round; the fixes were checked in Chromium from 320 to 1280 px, by mouse, touch and keyboard, with 60-character names. The critics have not seen them again.

- Fixed: focus hard to see on filled buttons; contrast of red and hovered buttons; small targets on phones; long names pushing past dialogs and rows; dialogs taller than a phone on its side; focus lost after a removal or page change; a one-time key lost by a click outside; errors marking the wrong field; empty lists; edits inside the kit's own files; an invitation with the wrong role; wording (statuses as commands, "only people and keys", "the code of this device", "make" and "create").
- Rebutted: showing the latest content on the overview (the server does not know a client's schema; the Studio is one click away). Hiding the terminal line (the owner asked for both ways side by side). Pure greys, white and Inter (the owner's kit and earlier choice). The 80-word limit (these are settings, not a landing page). Hallmark's stamp: not a Hallmark build.
- Left for the real one: waiting and failed requests, a real screen reader, Safari, site icons.

Plain, 2026-12-27: Floor, Redline, Production and Lineage all said "fix, then ship". One round; the fixes were measured in Chromium at eight widths from 320 to 1280 px with 25 people, long emails and a 60-character dataset name.

- Fixed: no space above the headline of the site's 404, 502 and empty pages; row buttons cut off between 769 and 900 px; results shown out of sight in a long list; status region missing until it spoke; "Copy token" quieter than "Create token"; copying without HTTPS failed silently; a new token lost by looking at another tab; long words cut on the site; unstyled bold, small headings and code in notes; two button recipes; focus lost after "Try again"; faded waiting label; "Cancel" looking active while sending; tabs in forced colours; pressed states; tokens for literals; side stripe on the quote; chart numerals larger and fewer.
- Rebutted, by rule 6 (what the owner chose comes first): Inter, pure white, equal note cards, name and date beside the latest note. Hallmark's stamp: this is no longer a Hallmark theme. The word limit on article pages: the text is the content.
- Rebutted: `<th scope="row">` for names (the tests ask for cells; screen readers read the first cell too); saving a select on change (what widens access asks first); new datasets readable by everyone (as the clients expect; it is the first choice on the form).
- Contested, settled by lineage: red text for every "Remove"; it would shout once per row.
- Not verified: Hallmark's render check needs puppeteer; Safari; a real screen reader.


Editorial look (since replaced), 2026-12-27: Floor, Redline, Production and Lineage all said "fix, then ship".

- Fixed: buttons cut off at 320 px; a new token was lost when the list could not be refreshed; success only told to screen readers; focus lost after a removal; no question before making something public or someone administrator; raw JSON on a wrong sign-in link; clipped focus rings; two different button recipes and rule colours in the two stylesheets; lakes cut by the hero crop; chart numerals too small; no alternative text for images in the body; `/notes/%` answered 502; loading line, field autofocus, chevron, monospace token, tokens for literals.
- Rebutted: the 80-word limit on article pages (the text is the content); green accent (theme incumbent, rule 2); `aria-invalid` on fields (the server's answer is about the whole form and is announced by `role=alert`; the browser marks single fields).
- Contested, settled by lineage: a contour-line decoration on the server pages (a second bright element; the chart stays on the site).
- Not verified: Hallmark's own render check needs puppeteer; the critics measured in Chromium with Playwright instead. `tests/browser/pages.test.mjs` keeps the 320 px and token findings fixed.
