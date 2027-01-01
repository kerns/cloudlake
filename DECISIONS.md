# Decisions

Newest last. Each entry says what was chosen and why.

1. **Liberty's engine, compiled to WebAssembly, runs inside the Durable Object.**
   It passes all 10,578 cases of the public GROQ test suite there. `groq-js` was not needed.
2. **The crates are copied into `packages/server/engine/vendor`, not fetched.** The build is
   repeatable, and the few changes are marked `Cloudlake:` and listed in
   `packages/server/engine/vendor/README.md`.
3. **The built `engine.wasm` is committed.** Deploying needs Node only. Rebuilding
   it needs Docker (`packages/server/scripts/build-engine.sh`); third-party Rust never runs on the host.
4. **A scan reads ids first, documents second.** SQLite returns row numbers in
   result order from indexes and JSON functions. Documents follow in small
   batches as the engine asks. Memory stays under 10 MB for 10,000 documents.
5. **SQL only narrows.** The engine applies the whole filter again to every
   document it gets, so an imprecise SQL filter costs time, never correctness.
   Numbers are matched with a margin because SQLite rounds decimals.
6. **Joined subqueries ask SQLite per outer document.** Liberty reads the whole
   dataset once and keeps it in memory, which suits a remote database. Here a
   lookup costs microseconds and 128 MB is all there is.
7. **Sorting keeps keys and ids, not documents**, for the same reason.
8. **A step budget and a memory guard replace deadlines.** A Worker's clock does
   not advance while it computes. A query over the limit gets a 400 that says so.
9. **Strong references are enforced**: you cannot delete a document that others
   strongly reference. The hosted service does this and Studio relies on it;
   Liberty does not.
10. **Documents are limited to 1.9 MB.** A row in a Durable Object has a fixed
    size limit, and a small ceiling keeps history and memory predictable.
11. **No cookies** for the API (the sign-in page has one since decision 67). The sign-in page hands Studio a one-time code (60 seconds, one
    use); Studio trades it for a session token that works in one project only.
    Studio and server live on different sites, where browsers block shared
    cookies, and without cookies other sites have nothing to misuse.
12. **Only hashes of tokens are stored**, and passwords as scrypt.
13. **The Worker holds each live-update stream; the object sleeps.** A stream held
    by the object would keep it awake, and billed, for as long as a tab is open.
    The Worker keeps the stream open and talks to the object over a hibernating
    WebSocket.
14. **Anonymous published queries are cached by dataset version.** The key holds the
    number of the newest published change, which each server location asks for at
    most every 2 seconds. A change makes older answers unreachable; there is
    nothing to purge. Drafts, signed-in requests, private datasets and queries
    using `now()` never enter the cache.
15. **On workers.dev, Studio needs one extra setting.** Real traffic showed that
    Studio asks for images at the bare `apiHost`, without the project ID. On
    `*.workers.dev` nothing can answer there. Everything else goes to
    `<project>.<apiHost>`. Studio's own `unstable_clientFactory` setting fixes it
    without changing Studio. With a domain it is not needed: point
    `api.example.com` and `*.api.example.com` at the Worker.
16. **Images are cut with `trim`, then resized with `squeeze`.** The arithmetic of
    Sanity's URL options is done here, to the pixel, and Cloudflare only carries
    it out. Checked pixel by pixel on the deployed copy. Cloudflare's local
    stand-in skips `trim`, padding and effects, so crops look stretched locally.
17. **Images and files are public by address**, as on Sanity. The address holds a
    hash of the content, so it cannot be guessed, but anyone who has it can use
    it, also in private datasets and before publishing.
18. **The Studio this project builds talks to its own server only.** A stock Studio
    also contacts Sanity (fonts, a dashboard script, a version check, a feedback
    check). `scripts/build-studio.mjs` removes those tags and adds a content
    security policy. The browser tests fail when any request leaves.
19. **Who someone is, is asked of D1 for every signed-in request.** Remembering it for
    a few seconds would save a database read, but a revoked token would go on
    working for that long. Datasets and allowed web addresses are remembered for
    ten seconds, by each server location.
20. Replaced by 47.
21. **The project ID follows the address on workers.dev**, because Studio builds the
    address from it. So a copy renamed on the Deploy to Cloudflare page still works
    without anyone editing `PROJECT_ID`. Tried with a throwaway copy.
22. Replaced by 58: the command line writes a configuration from `wrangler.jsonc` for each deployment.
23. **A randomized test guards decision 5.** `tests/engine/random.mjs` asks 20,000
    made-up questions with and without SQL narrowing and compares the answers.
24. **What is remembered between requests are answers, never promises.** On Workers a
    promise dies with the request that made it. Sharing one made other requests
    fail whenever a browser cancelled the first; browser tests against a deployed copy found
    this. `tests/api/cancelled.test.mjs` now does it on purpose.
25. Replaced by 47 and 56.
26. **The schedule is the release documents themselves.** There is no second list that
    could disagree with them. The dataset's one alarm is set to the earliest
    release that is due; presence shares it. A publication has the transaction ID
    `sched:<release>:<revision>`, so an alarm that runs twice publishes once. If
    the content cannot be published, the reason is stored in the release, where
    Studio shows it; other trouble is tried again after a minute.
27. **Times of releases are kept in whole seconds**, as Studio sends them.
28. **Scheduled content is locked.** Editing a version in a scheduled release, or deleting
    what it replaces, gets a 409. Otherwise what goes out is not what was approved.
29. **Live events are numbered like the edit log.** A website asks again with the number
    of the event it saw, which skips the 2 seconds of decision 14 for that
    request only. A tag is a dataset plus "published" or "drafts": coarse, so a site may ask once too often but never misses a change.
30. **The example's preview cookie is signed and lasts 12 hours.** The Studio's secret is
    checked once against the server; after that the cookie proves it. Pages with
    drafts are never cached and only the Studio may frame them.
31. **Comments have a store beside each dataset**, not one for the whole organisation as
    on Sanity: an object of their own, deleted with the dataset. They are never in
    content, exports or history. Everyone in the project may comment, viewers too; tokens
    need the editor role. Only the author changes a comment; administrators can delete.
32. **Tasks are ordinary documents in a private dataset that belongs to another one**,
    because that is how Studio reads them. It is made with the first task and is
    not listed on the administration page.
33. **One question is answered from D1 instead of documents**: Studio's exact query for
    `system.group`, which decides who can be mentioned or given a task. Copying people into
    each dataset would leave two lists to keep equal.
34. **Keep the task workaround in the optional Studio plugin.** The form's
    client ignores the setting in decision 15. The production hook corrects
    one host expression while Studio is compiled. It finds the expression by what is
    around it, not by file name, and when it is not there the Studio is built without
    Tasks and says so. It used to stop the build, so a detail of Tasks could block an upgrade.
35. **Search engines are told to stay away from the server and the Studio**, with a header on
    every answer. Only pictures and files of a public dataset may be indexed, because
    they are part of a website. For private content the dataset has to be private too; the header is a request, not a lock.
36. **Images over 20 MB are stored untouched and resized from a smaller copy.** Cloudflare's
    Images binding fails above 20 MB (tried with 27 and 31 MB). The copy is made row by row at upload, so it needs little memory, and has half the width
    and height (a third above 60 MB). Only PNG can be decoded here, so other large formats are
    answered at full size with an `x-image-error` header.
37. **Anyone may hear that something was published in a private dataset.** Studio's Preview and the
    website libraries open that stream without saying who they are, also for private
    projects (`presentation/actors/watch-shared-secret.ts` in Studio's source). Refusing them, as this server first did,
    made Preview crash on every private dataset. The event holds a number and one tag for the whole
    dataset: no ID, type or content. Hearing about drafts still needs a login.
38. **The import refuses code older than the previous generation of Sanity's packages** on purpose. Supporting old versions would mix two kinds of trouble. The content itself does not depend on it,
    so an import without a code folder only copies. The list is in `packages/cli/src/move/project.mjs`.
39. **A later import never overwrites what was edited here.** It remembers each document's revision in both
    places, in `.cloudlake/imports`, and lists conflicts for a person to decide.
40. **The region is part of a server for good.** An object never moves, and with `eu` or `us` the
    place is part of its ID: changing `REGION` later would show empty datasets.
41. **Webhooks are Sanity's, from the outside.** Same addresses, settings, `sanity-*` headers, signature, filter
    language, retries (30 seconds to answer, two more tries 30 seconds apart after a 429, a 5xx or silence).
    From their public documentation and `@sanity/webhook`, which the tests use to check signatures. Where the documentation is silent:
    a delete sends the document as it last was; a redirect is a failure; GET has no body and no signature;
    releases and other records of the server send nothing. The user agent does not claim to be Sanity.
42. **A message is written with the edit, in one transaction, and sent afterwards.** An edit never waits for a website and is
    never undone by a rule that fails. A stopped server goes on where it was (tried with a killed
    process), so a message may arrive twice, with the same `idempotency-key`. Each webhook has a queue of its own.
43. **Messages go out 2.5 seconds after the change**, when no cache can still give the old answer (decision 14).
    A website that reads at once would otherwise keep the old text, perhaps for a year.
44. **An extra header, `cloudlake-sync-tags`**, names the cached answers a change made old. At Sanity that takes a
    Function. With it one short route refreshes any page of a next-sanity website.
45. **The import brings webhooks switched off.** A copy that is only being tried must not make the live website do anything.
46. **The secret of a webhook is stored as it is**, in D1, since it has to sign. The API shows it once.
47. **The dashboard is React with shadcn/ui, built when the server is deployed**. `/admin` serves it
    from `packages/server/public/ui/dashboard`, which is not in Git: `npm run dev`, `npm run deploy` and the tests build it when a source is newer.
    It uses the same API as everyone else, with a session kept in the browser tab, not a cookie. Its page allows no script, style, font or
    request but this server's own. sonner writes a style into the page; the build takes that line out and
    stops when a new version of sonner looks different.
48. **The dashboard makes the first password** (about 98 bits, shown once), so nobody chooses a weak one for somebody else.
    This goes away when people get an invitation link and a passkey.
49. **A dialog cannot be closed while it is saving.** What comes back may be a key, password or secret that exists nowhere else.
50. **The log is a second kind of object**, one per project, not part of a dataset: reading it must not slow down content, and it is about
    all datasets. Cloudflare's own Workers Logs show visitors' addresses, need the Cloudflare login and know nothing of GROQ, so they do not replace it.
51. **A row of the log is a batch of up to 100 lines, written 2 seconds after the first.** Rows are what Cloudflare charges for. The price is
    that lines are lost when a server process is stopped in between.
52. **The log leaves out what opens a door** (keys, passwords, sign-in codes, parameters named like a secret) **and visitors' addresses**, when
    it is written, not when it is shown. A webhook's address is shortened to its host, because some services put the key in the path. Why a change
    was refused is told without what the server quotes, as that is content. Control characters go too: anybody can put text in the log, and an
    administrator reads it in a terminal.
53. **The name is Cloudlake.** Small letters where a machine reads it (`cloudlake-…` on Cloudflare, `CLOUDLAKE_…` settings,
    `.cloudlake/`). Tokens begin with `clt_`, sessions with `cls_`; the log builds the pattern that hides them from those two constants, so a new
    prefix cannot make them readable.
54. **Every table of the dashboard is one component on TanStack Table** : sorting, rows that open, and for the log
    columns that can be chosen and made wider, which the browser remembers. It is drawn with the dashboard's own markup. There is no
    virtual scrolling: at the most lines the log shows (2,000) a new line takes about 60 ms, and the browser's own search still finds everything.
55. **The numbers of the last 24 hours come from a tally written with each batch of the log**, not from its lines. Median and p95 are
    right to within about 5%. The object adds the tallies up once and then keeps the sums in memory, because an open overview asks every
    30 seconds. Batches count for the hour in which they were written, so a request may land 2 seconds late.
    Above 500 MB of log in a day the oldest hours of that day can be missing.
56. **The sign-in pages have their own small stylesheet with the dashboard's colours**; a unit test compares the two files.
57. **The pages tell the phone's browser not to mark up text it recognises.** Chrome on iOS and Safari otherwise underline email
    addresses, and what they take for a place or a date, as if they were links (`chrome: nointentdetection` and `format-detection`).
    A name and the email address under it also have a space between them in the HTML: Chrome joins the text of two spans, so that
    "Maren Holt" and the address became one address that began with "Holt".
58. **A Cloudlake is found by asking Cloudflare** for Workers with both of its object classes, not in a file on somebody's computer. Any computer and any
    colleague with access to the account sees the same ones, and nothing can get lost. The only file is what an unfinished `create` made.
59. **The command line signs itself in through D1**: it writes the hash of a new key into the sessions, for one hour, and deletes it when the command ends.
    Who may write to that database may also replace the server, so this gives nobody more than they had. It is why no API token has to be made first,
    and why an administrator who forgot the password can get in. The browser gets its code from an address on this computer that works
    once, because other programs here can read the arguments of `open`.
60. **A link never signs anybody in by itself.** It shows whose it is and waits for a click; otherwise a stranger's link could put somebody into the stranger's account.
    People choose their own password: nobody else ever sees it.
61. **`connect` does not change code.** It adds one file and a setting, and writes the prompt for a coding agent, which can read the code and whose changes somebody reviews.
    A name alone does not make a Worker ours either: the Studio's carries a mark, and without it nothing is replaced or deleted.
62. **A name at a domain is asked for through Cloudflare's API, not Wrangler.** Without a terminal, Wrangler replaces an existing DNS record.
    Here everything that exists is refused, and there is no option to replace it. The first part of the server's own address is another name for its project ID, so that Studio, which puts the
    project ID in front, needs no certificate for a second level.
    Comments hold the project ID in their references, so those are changed on the way in and out: they are the same comments at every address.
63. **Without a terminal nothing is asked**: a missing option is an error with exit code 2 that names it. Coding agents run these commands too.
64. **What robots try is not in the log**: a 404 without an API version in the address, a key or an origin. On a domain of its own the demo got hundreds of those within an hour, and they hid the real mistakes.
65. **Keep Studio independent.** The plain connector supplies settings only.
    The separate plugin also directs project management clicks to Cloudlake.
    Studio is installed by the user, and CLI hosting requires explicit `--deploy`.
66. **The example website learns from the preview link which Studio it is for**, not from a setting. A setting was wrong as soon as the Studio moved to a
    domain of its own: its Preview said "Unable to connect" at the old address. The secret in the link was written by somebody who may write to the dataset, next to
    the Studio's address, and the site signs both into its cookie.
67. **The sign-in page knows a browser again, for 30 days**, with a cookie that nothing else accepts. Passwords were always typed on this server's own page, so it can
    remember who did, as Google's does: whoever is in the Studio gets into the dashboard without typing it again.
    Only the dashboard gets a session without a click. Every other website, also one that is allowed, shows "Continue as …" with its address, because it can
    act for that person afterwards. Signing out in one place ends everything that browser got from it. The database itself (two triggers) forgets the browsers of
    somebody whose password changes or who is removed, so the command line cannot leave one behind.
    Rejected: handing the Studio's own session over in a link. Links end up in histories and chats, and a stranger's link could sign people in as the stranger.
68. **The menu of other Cloudlakes is written by the command line.** A Worker cannot see its own account, and a Cloudflare key in every server would be worse than no menu.
    `create`, `open`, `update`, `domain` and `remove` tell all of them about each other. A row says which admin may see it: only who has the same address as an
    admin in both. Without that, a client who is an admin would read the names of the other clients. The price: it is as fresh as the last of those commands.
    Whoever makes somebody with another person's address an admin could see which Cloudlakes that person has; names and addresses, nothing in them.
69. **A link that signs in is shown to a person, never to a program.** With a terminal, `create` and `open` print one when no browser can be opened, as over SSH, or with
    `open --link`. It works once, within 15 minutes. Before, the first password was typed in a browser on the computer that ran the command, wherever that stood.
    Without a terminal the address alone is printed, unless `--link` asks for it: output of programs ends up in logs.
70. **A new Studio is ready when its script answers, five times in a row.** Cloudflare gave out the page for up to a minute before the script, and the browser that the command opened stayed empty.
71. **One repository, split along what is shipped.** `packages/server` is everything that runs at Cloudflare, `packages/cli` sets it up and looks after it,
    `packages/studio-connect` goes into somebody's Studio. The command line depends on exactly its own version of the server and the server knows nothing of
    the command line, so `npx cloudlake@x` always puts server x online. The three carry one version; `npm run licenses:check` holds them to it.
    Making and removing things at Cloudflare is the command line's work: a server cannot make itself.
    The dashboard, the engine's source and the connector are inside the server, not packages: they are never shipped alone, their notices belong
    in the server's package, and the Deploy to Cloudflare button needs a folder that is complete in itself.
    Rejected: a repository for each. Most changes touch both, and versions would drift.
72. **The plugin and the examples are not npm workspaces.** The plugin has Studio as a peer, and npm would install all of it for everybody (1,061 packages
    instead of 218). The examples have their own lockfiles, as a website of one's own would. They still take the plugin and the notices from this checkout.
73. **A fork of Sanity Studio, should there ever be one, is a repository of its own** beside this one: it has to follow another project's history and
    build. Whatever works in the plugin stays in the plugin (decision 65).
74. **AI is a plugin of our own, `@kerns/cloudlake-studio-ai`, with one endpoint of our own.** Sanity's AI Assist talks to a hosted service and a schema store that are
    not public, so answering it would mean copying an interface that can change any day. Ours asks for what editors use most: proposals, alternative
    texts, drafts and edits. It does not fill whole documents, make pictures or keep saved instructions.
    Rejected: intercepting the requests of Sanity's plugin. It costs several times as much, and breaks silently.
75. **The model proposes, the editor decides.** The endpoint `POST /ai/write/<dataset>` never writes. It returns text, checked for its form, and the Studio saves
    it as an edit of the person. So there is no second way into the content, and a document that tries to steer the model reaches nobody but its editor.
    Rich text goes out and comes back span by span: formatting, links and custom blocks cannot be lost, because they are never sent.
    Long text goes in parts of 6,000 characters. A span or field that somebody changed in the meantime is left alone, and the editor is told.
76. (Replaced by 103.) **The model and the key are secrets of the Worker** (`AI_SETTINGS`, `AI_KEY`), set by `npx cloudlake ai`, not a form in the dashboard: an administrator of the
    content need not be the one who pays, and a key in D1 would be in every backup. They are two, so that the model can change without typing the key again.
    A key stays with the address it was given for. A daily limit counts before the provider is asked, so many requests at once cannot pass it.
    Every change carries a new mark, because copies of a Worker learn of it one after another: the command line waits until several answers in a row show it.
77. **A new Studio offers a media browser, AI and Vision, all ticked.** Without the first, images can be uploaded and picked but not looked after. Without a terminal AI is
    added only when a model is set up. Translation is left to the plugins that exist: they work in the Studio and need nothing of the server.
78. **The log opens a query in Vision instead of running it itself.** Vision has the editor, the parameters, the perspectives and the check against the schema, and runs
    as the person signed in to the Studio. The link is the one Vision keeps in its own address, `/vision?vision[url]=<address of the request>`. It is not documented, so a browser test
    follows it to the result. Where the log has less than the whole query, there is no link: another query under the same name would mislead.
79. **`explain` answers in words of our own.** The parameter is in Sanity's public reference; the format of the plan is, by their own documentation, not documented. So ours describes
    what this engine did: SQLite's own `EXPLAIN QUERY PLAN`, what is filtered, sorted and sliced where, and how many documents were read. It is written while the query runs, because
    joins decide their scans on the way; therefore `only` runs the query too. Nothing is kept unless somebody asks. An outside review argued for this small version
    and against imitating Sanity's: Vision reads words such as `SortStep` as facts about Sanity's engine that are not true here, so a test keeps them out. Members only, never cached.
    Not seen by it: sorting by a computed value and what happens after the documents were read. The plan says so.
80. **`npx cloudlake query` for the terminal and for agents.** It prints JSON, reads what is published unless told otherwise, and has no way to write.
81. **A weekly try of the newest versions, no upgrades by itself.** `scripts/newest.mjs` installs what Sanity published last, runs the tests there are, and puts everything back.
    A failed run is the only message. Users stay on the versions they have, so a failure is never urgent. Every browser test also fails when Studio asks for an address the server does not have; that found one at once (Vision's list of older personal queries).
    Rejected: a bot that opens a pull request per version. Studio alone had 77 releases in a year, and somebody would have to look at them.
82. **A purge leaves one line: that the document was deleted.** Without it the version of the dataset did not move, and visitors kept getting the old answer from the cache for up to an hour.
    Only the documents that a purging delete names lose their history, not the others in the same transaction.
83. **A restore puts releases back last.** Nothing can be added to a scheduled release or changed in it, so `--replace` first stops the schedules that are there, and the file sets its own again.
84. *(Replaced by 93.)* **Setup is one form on one screen, drawn by ourselves in Node.** The questions came one after another, so nobody could go back or change their mind. Now every answer but the name has a default, and all stay
    changeable until "Create": `form.mjs` knows fields and keys, `tui.mjs` colours and drawing, about 450 lines in place of `@clack/prompts`. Greys are mixed from the terminal's real background.
    Rejected: Go with Bubble Tea. Wrangler and Sanity's import and export exist only for Node, so it would mean two programs and a build for every platform. Without a terminal nothing changed: options, no questions.
85. **People name a Cloudlake; the project ID follows from it.** The name is asked first and shown in the dashboard, at sign-in and in the Studio. There is no default, only an example: folders are often abbreviations, domains or worktrees, and people run setup from anywhere.
    The ID is made from the name until somebody types one. It ends in `-cloudlake`, because the website's own Worker often has the plain name and deploying that would replace the server. It gets a number when
    taken, and cannot change. The form says that one Cloudlake per project is usual, and that one can also serve several websites.
86. **`create` makes the Studio too, and AI starts with Workers AI.** Replaces the question in 77 for a first Studio, and the recommendation of Anthropic's model in 76: Workers AI needs no key and no other
    company. `studio --new` still offers the plugins one by one. A larger model writes better; `ai setup` changes it at any time.
87. **The dashboard tries again when a 404 is not in JSON.** Right after setup, some places at Cloudflare do not know the new address yet and answer with a page of their own. This server says in JSON what it does
    not have, so the two can be told apart, and such a request never reached it. `create` waits for five good answers in a row besides.
88. **An admin who forgot the password runs `npx cloudlake people reset`,** which the sign-in page now says. It said `open`, which signs in but leaves the old password.
89. **The command line speaks plain English.** Every text follows one set of rules: whole sentences, one idea in each, the same word for the same thing (create, API token, project ID), and "To do X, run: …" before a command.
90. **The dashboard looks like ink and water.** Dark ink for text and the main button, one lake blue for links and what is chosen, a sign of five by five squares made from each project ID, an icon for each kind of thing, and one typeface,
    Inter, in several weights. The chart of requests is small and grey. Replaces the graphite look and JetBrains Mono. Details and what was rejected: `.design/ledger.md`.
91. **`cloudlake demo` adds a website, its content and a Studio that previews it.** A new Studio alone cannot show Preview, because there is nothing to preview, and people want to see CORS and Preview work before they connect their own site.
    It is optional, and `remove` takes it away. The website has no framework: whoever has one brings it, and everybody can read plain JavaScript. It searches from the browser, so that the CORS origin has a purpose one can see.
    The folder is a copy, so changes to it are never overwritten. Rejected: a template for each framework, which would be ours to keep up to date.
92. **The demo's photographs are made with an AI model** and the package says so. No real person or place is in them. Its lakes and writers are made up.
93. **Setup asks two questions with Clack, shows the rest, and ends with what to do next.** Replaces the form of 84. People who used it found too much hidden behind keys and lists, and did not know how to see the
    website they had just made. Now there is a name, what to start with, and a box with everything that follows from them: "Yes", or "Change something first", which leads back to the same box. So nothing is asked
    that has a good answer already, and every answer can still be changed. `@clack/prompts` draws it, as in the setup of Astro and others, and about 450 lines of our own are gone. The spinner is ours, in the same look: Clack's own takes
    Esc for "stop" and ends the program at once. At the end, a menu opens the dashboard for a password, opens the website, or starts both programs.
    The demo is one folder, an npm workspace with `website` and `studio` and one `npm run dev`, which prints three addresses in place of what Wrangler and Sanity say. The website takes the next free port, so its CORS origin is
    `http://localhost:*` without credentials. The Studio keeps port 3333, because signing in needs an exact origin with credentials.
94. **`cloudlake deploy` publishes a Studio, and the demo's Studio is online from the start.** People know `sanity deploy` and expect an editor they can open anywhere. `studio --deploy` still works. A Studio of its own stays the default:
    it fits every website, can be updated without publishing the site, and is what Sanity recommends. One inside a Next.js website works too, and the documents compare the two. Setup does not ask, because it only matters to somebody who connects a website of their own.
    A published Studio does not update itself: `autoUpdates` is off, so a new version of Studio arrives when its owner has tried it. Its Worker gives out the start page for every address itself. Cloudflare's own way for single-page apps first
    redirects `/structure/post;abc` to an address with `%3B`, and Studio then shows an empty page.
95. **Setup asks for the address when the account has a domain.** It was hidden behind "Change something first", and people took the `workers.dev` address in the box as settled. Without a domain nothing is asked. The website, the server
    and the Studio get names next to each other, made from one answer. When the `workers.dev` name looks like one of the domains (`acme-com` beside `acme.com`), setup says that Chrome can warn of a fake site, and suggests the domain.
    **An address is free only when nothing is there.** People have live websites on these domains. "No DNS record" is not enough: with `*.example.com`, a website can be live at a name that has no record, and a new record would take it
    away. So the name is compared with a made-up one, at the domain's own nameservers, and both are visited. Only when both say 404 in the same words is it offered, and then somebody has to agree. Everything uncertain counts as taken.
    The usual resolvers are not asked, because they remember "nothing there" and would not know the new address for a while.
96. **Menus keep what is done, with a tick.** Changes 93, where an item disappeared once it was used and nobody could do it again. `npm run dev` has a menu too: after a list with arrow keys, people went on pressing them, and the terminal
    printed `^[[B`. Started from the setup, "Stop" leads back to its menu. Ctrl+C ends everything. Without a terminal, or with `--verbose`, there is no menu.
97. **The command says when a newer version is out.** `npx cloudlake` keeps the version it downloaded first and never looks again, so the documents say `npx cloudlake@latest create`. It asks npm's registry for the version number and sends
    nothing else; `NO_UPDATE_NOTIFIER` or `CI` turns it off.
98. **A project is ready for Git, but Cloudlake never uses Git for anybody.** It makes no repository, commit or push, and no workflow. New folders get a `.gitignore` that leaves out keys, exports and leftovers. `connect` adds one line to somebody's own
    `.gitignore`, and only when Git would otherwise take `.env.local`. When that file is in Git already, it says so and writes no token. `export` and `keys --to` warn when they write something private to a place that Git would take.
99. **Editors go to the Studio.** Somebody new who is not an admin chooses a password and then lands in the Studio, not on a page that is closed to them. Allowed origins are links; blocked ones are not, because anybody can put an address there.
100. **Plain http leads to https** (308) in the Workers of the server, the Studio and the demo website, because a password could travel in the clear. Not with the domain's "Always Use HTTPS", which is for everything on somebody's domain, and without HSTS,
    which browsers remember for months, also when the address is used for something else. The server and the website look at `x-forwarded-proto`, which only Cloudflare sets, so a server on somebody's own computer is left alone.
101. **Pictures and files are uploaded to the server's own domain** when it responds, because an asset keeps the address it was uploaded to. The commands used the workers.dev address for everything, and a published Studio only allowed pictures from
    the domain, so Media showed none of them. The Studio's policy now has every address of its server.
102. **`npm run dev` does not choose what to show.** It filtered what Wrangler and Sanity say, and cut off the part of a query error that shows the place. Now Wrangler runs at the level `warn`, where it says nothing but mistakes, and everything it says is shown.
    A test runs it with the real Wrangler. `cloudlake query` uses the formatter of `@sanity/client`. No linter or editor extension: whoever works on a project, person or agent, sees the same message in the terminal.
103. **The AI model and its key are chosen in the dashboard** (replaces 76, asked for by the owner). Cloudflare's model stays the default, and setup asks nothing. The choice is a row in D1, and `cloudlake ai` writes the same row through the API, so there is one
    place for it, a change counts at once and no Cloudflare login is needed. The key is encrypted with a key made from `SETUP_CODE`, which is in no database, and tied to its project, provider and address: a copy of the database does not give it away, and it
    cannot be sent elsewhere by changing the row. The price: every administrator can now change what somebody else pays for. A new choice is asked for a title first and kept only when it gives one, so a wrong key never reaches the editors.
104. **The database starts again as one file** instead of seven steps (asked for by the owner), because nobody had content in one yet. That was the last time: what 0.1.4 released stays as it is.
105. **Each dataset counts the steps its storage has had** (`src/steps.ts`), after a review of everything about updates. D1 has this from Wrangler; the datasets, where the content is, had nothing: a new column would have reached new datasets only, and an older
    server would have written into a newer one. Now a dataset takes missing steps when it wakes up, and an older server refuses it with 503. This had to be there before the first content, because a version without it cannot be taught later. The rest waits
    for the first change that needs it: waking all datasets after an update, versions of the API, other forms of documents. The command refuses a server newer than itself, and no longer advises going back to an earlier version at Cloudflare.
106. **`import` names no other service** (asked for by the owner). The command, the menu and the docs speak of backups, data and another project. Only the way out of Cloudlake names Sanity. Its token is read from `IMPORT_TOKEN`.
107. **Wrangler keeps no log of `auth token`.** It writes what it prints to a file in its log folder, and for this command that is the key to the Cloudflare account. The key works for an hour, but the files stay.
108. **`npx cloudlake` is the one thing to remember.** It opens a menu of the project, in plain words instead of command names, with "Add a person" in it. Setup ends with it, and so does everything chosen there.
