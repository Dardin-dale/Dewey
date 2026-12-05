# Dewey and Marian

Two Discord book-club bots built from this one repo. `BOT=dewey` (default) uses an LLM;
`BOT=marian` is the same code with no LLM at all, for a club that does not want AI. Marian is
the one in active use. Dewey may not be deployed: ask before deploying him.

README.md is the full reference (commands, env files, architecture). Read it before proposing
new tooling or features; it is short.

## Before building something, check it does not exist

- `npm run cli -- --help` lists the CLI commands. It already covers status, credential checks,
  the deployed endpoint, book lookup, and running each feature locally.
- `package.json` scripts cover build, test, dev server, synth, deploy, and command registration
  for each bot.

## Working on book lookups

Most bug reports are "it couldn't find X" or "it found the wrong book".

- Reproduce with `BOT=marian npm run cli lookup "<exactly what was typed>"`. It prints every
  reading of the text, each step tried with what the catalog returned, and the step that matched.
- `src/books/query.ts` turns typed text into readings (title, author, subtitle).
  `src/books/lookup.ts` is the chain of named steps that searches with them.
  `src/books/open-library.ts` ranks the catalog's hits.
- Open Library's search is literal and loose at once: it misses on one wrong word, and returns
  unrelated books for a wrong split. A hit must be checked against what was typed
  (`plausibleFor`, `resembles`) before it is trusted.
- Prefer a general mechanism over a rule for one title. Given an author, the `author-works` step
  fuzzy-matches titles itself and covers most oddities.
- Each lookup logs one JSON line (`"event":"lookup"`, with `step`, or `"step":"miss"`), so
  misses can be found in CloudWatch.
- `npm test` uses no network. After changing lookup behaviour, also run a handful of real titles
  through `cli lookup`, including ones that already worked.

## Deploying

- Marian: `npm run deploy:marian -- --require-approval never`, about 30 seconds.
- `npm run register-commands:marian` is needed only when command names, options, or
  descriptions change. It runs from `dist/`, so `npm run build` first.
- Never `source` the env files. Each tool loads `.env` or `.env.marian` itself from `BOT`.
  Marian's deploy refuses to run if an AI key is in the environment.

## Discord behaviour worth knowing

- The first follow-up to a deferred interaction takes the deferral's visibility whatever flags
  it carries. To answer a public deferral privately, delete the original response first
  (`sendReply` in `src/discord/api.ts`).
- A thread cannot hold a private message. Batch misses go to the invoker as private follow-ups.
- Poll options are capped at 55 characters by Discord.
