# Contributing to Emanet

Bug reports, fixes and ideas are welcome.

## Report a problem

- **Bug or idea**: [open an issue](https://github.com/DarawanOmar/Emanet/issues). Say what you did, what
  you expected and what happened, and add the log lines around it. Remove passwords, tokens and
  addresses first.
- **Security problem**: don't open an issue. [Report it privately](https://github.com/DarawanOmar/Emanet/security/advisories/new).

## Change the code

1. Fork the repository and make a branch.
2. Set it up as in [Run locally](README.md#run-locally).
3. Make your change. For something big, open an issue first so we can agree on it.
4. Run the checks:

   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   pnpm build
   ```

   Some tests need MySQL: see [Tests](README.md#tests).
5. Open a pull request that says what changed and why. Add a screenshot if it changes a screen.

## Good to know

- **Where things are**: `app` and `components` are the dashboard, `lib/server` the logic it shares with
  the `worker`, and `agent` the program that runs on each server. [`docs/plan.md`](docs/plan.md)
  explains how they work together.
- **Text on screen** is in English, Kurdish and Arabic, in `lib/i18n`. Add new text to all three; if you
  don't speak one, say so in the pull request.
- **Database changes** need a migration: `pnpm db:migrate`.
- **Backups and restores** need a test with any change to how they work.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
