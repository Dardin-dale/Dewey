# Dewey & Marian

Two Discord bots for book clubs, built from one codebase.

| | **Dewey** | **Marian** |
|---|---|---|
| Book details (cover, author, year, pages, rating) | Open Library | Open Library |
| `/synopsis` | AI-written, spoiler-free, grounded on the catalog record | Publisher description, verbatim |
| `/discussion` | AI-generated questions + links to human-written guides | Links to human-written guides only |
| `/content-warnings` | AI-generated, grouped by severity + reader-sourced links | Reader-sourced links only |
| `/poll` | Discord poll + synopses thread | Discord poll + synopses thread |
| `/recommend` | AI recommendations | not offered |
| LLM credentials in the deployment | Gemini and/or Claude | **none** (the stack refuses to build with them present) |

Pick the bot with the `BOT` environment variable (`dewey` by default, or `marian`). Each bot is a
separate Discord application and a separate CloudFormation stack, so a server can invite one
without the other.

## Why two bots

Some book clubs don't want AI-generated text in their channel. Marian exists for them: every reply
is a publisher description, catalog metadata, or a link to something a person wrote, with the
source shown on the message. The claim is verifiable in this repo: Marian's stack does not pass
LLM keys to the Lambda (`lib/bot-stack.ts`), synthesis fails if they are in the environment
(`assertNoAiKeys` in `src/bots/index.ts`), and the LLM provider throws if anything tries to reach
it on an AI-free bot (`src/llm/provider.ts`).

Dewey gets the same catalog layer underneath its AI features, which is why its synopsis cards show
covers and details and why the model is grounded on the real publisher blurb instead of a web
search snippet.

## Features

### Slash Commands

- **/synopsis [title]** - Book card with cover, author, year, page count, rating, and a synopsis.
  Accepts an author to disambiguate, written most ways people write one: `Title by Author`,
  `Title - Author` (any dash, `|`, `/`), `Title (Author)`, `Author - Title`, `"Title" Author`.
  Ambiguous forms are tried each way against the catalog (`src/books/query.ts`). Typos and joined words are handled: a miss on
  Open Library retries with Wikipedia's spelling suggestion, then with the title minus its
  longest word ranked by similarity. A confident match says "Showing results for ..."; near
  misses come back as a "Did you mean" list (`src/books/lookup.ts`; `npm run cli lookup "..."` shows each step).
  - Dewey: spoiler-free synopsis written by the model, grounded on the Open Library record.
  - Marian: the publisher description from Open Library.
- **/synopsis-batch [titles] [thread]** - Synopses for several books at once (max 20).
  - Comma or newline separated. Dewey also accepts freeform text and extracts titles with the model.
  - Optional `thread:true` posts the results in a new thread.
- **/discussion [title]**
  - Dewey: 5-6 discussion questions with spoiler tags, plus links to reading guides.
  - Marian: links to search [ReadingGroupGuides](https://www.readinggroupguides.com) and
    [LitLovers](https://www.litlovers.com) for the book.
- **/content-warnings [title]**
  - Dewey: warnings grouped Major / Moderate / Minor, plus reader-sourced links.
  - Marian: links to search [The StoryGraph](https://app.thestorygraph.com) (community content
    warnings on each book page) and [Book Trigger Warnings](https://booktriggerwarnings.com).
- **/poll [books]** - Native Discord poll with a synopses thread attached.
  - `books`: comma-separated titles (2 to 10)
  - `instructions`: text appended to the question, e.g. "Vote for up to 3!"
  - `duration`: hours (default 24, max 168)
  - `multiple`: allow multi-select
- **/recommend [based_on]** - Dewey only. Recommendations from a title or a description.
- **/provider status|set** - Dewey only. Switch between Gemini and Claude.
- **/help**, **/ping**

### Message Command (right-click menu)

- **Generate Synopses** - Right-click a message (or a poll) → Apps → Generate Synopses. Reads the
  titles out of the message or the poll options and posts synopses in a thread under it.

## Book data sources

- **Open Library** (primary, no key). Search, work descriptions, and covers.
- **Google Books** (optional). Set `GOOGLE_BOOKS_API_KEY` and it fills in descriptions and covers
  that Open Library lacks. Unkeyed Google Books requests share a public quota that is usually
  exhausted, so a key is required for it to do anything. It is a catalog API, not an AI service,
  and is allowed on Marian.

## Tech Stack

- **Runtime**: AWS Lambda (Node.js 20), one function per bot
- **Infrastructure**: AWS CDK (TypeScript), `DeweyStack` and `MarianStack` from the same construct
- **Discord**: HTTP interactions with deferred responses; native polls; threads
- **AI (Dewey only)**: Google Gemini with Google Search grounding, or Anthropic Claude with web search

## Bot permissions

Grant these when inviting either bot:

| Permission | Reason |
|------------|--------|
| Send Messages | Reply to commands |
| Send Messages in Threads | Post synopses in threads |
| Create Public Threads | Create threads for batch synopses and polls |
| Read Message History | Read target messages for "Generate Synopses" |
| Embed Links | Book cards are embeds |
| Use Application Commands | Enable slash commands |

OAuth2 scopes: `bot`, `applications.commands`. `npm run cli invite` builds the invite URL from
these exact permissions; re-running the same link is also how you widen permissions later.

## Setup

See [QUICKSTART.md](QUICKSTART.md) for the short version and [SETUP.md](SETUP.md) for details,
including how to set up Marian as a second Discord application.

### Environment files

One file per bot so Marian's environment never contains AI keys:

| Bot | File | Example |
|-----|------|---------|
| Dewey | `.env` | `.env.example` |
| Marian | `.env.marian` | `.env.marian.example` |

Do not `source` these into your shell before deploying; the CDK app, the CLI, and the command
registrar load the right file themselves based on `BOT`.

### Commands

```bash
npm install
npm run build

# Dewey
npm run cli check                # credentials in .env belong together
npm run cli invite               # OAuth2 invite URL with the right permissions
npm run deploy
npm run cli endpoint             # deployed Interactions URL vs what Discord has
npm run register-commands

# Marian (same steps, BOT=marian)
BOT=marian npm run cli check
BOT=marian npm run cli invite
npm run deploy:marian
BOT=marian npm run cli endpoint
npm run register-commands:marian
```

After deploying, set the **Interactions Endpoint URL** in each Discord application to the
`DiscordInteractionsUrl` output of its stack; `cli endpoint` prints it and tells you whether
Discord already points at it.

## Development

```bash
npm run dev                # local server as Dewey
npm run dev:marian         # local server as Marian
npm test                   # unit tests (no network)

npm run cli status
npm run cli lookup "Hail Mary - Andy Weir"       # each reading and lookup step tried, then the record
npm run cli test-synopsis "Dune by Frank Herbert"
BOT=marian npm run cli test-synopsis "Dune"      # same feature, AI-free
BOT=marian npm run cli show-commands             # what Marian registers
```

Logs: `aws logs tail /aws/lambda/DeweyStack-DiscordHandler... --follow` (or `MarianStack-...`).

## Architecture

```
src/
  bots/          BotProfile registry: name, stack, command set, ai: true|false
  books/         Open Library + optional Google Books lookup; links to human-written sources
  features.ts    /synopsis, /discussion, /content-warnings, /recommend, title parsing
  discord/
    handler.ts   interaction routing (fast path, inside Discord's 3s window)
    commands.ts  command definitions, filtered per bot
    api.ts       follow-ups, threads, polls
    messages.ts  embed builders
  llm/           Gemini and Claude providers (Dewey only)
  index.ts       Lambda entry; deferred processing
lib/bot-stack.ts CDK stack, parameterized by BotProfile
```

Deferred response flow:

1. Discord sends the interaction; the Lambda validates input and replies "thinking..."
2. The Lambda invokes itself asynchronously with the interaction payload
3. The async invocation looks the book up on Open Library, then either shows the publisher
   description (Marian) or hands the record to the model as grounding context (Dewey)
4. Results are posted as follow-ups or into a thread, split to fit Discord's limits
