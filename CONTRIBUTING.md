# Contributing to Exile's Ledger

Thanks for helping. Bug reports, ideas and pull requests are welcome.

## Bug reports and ideas

Open an issue, or email [support@libertyhillstudio.com](mailto:support@libertyhillstudio.com). For
a bug, say which version of the game and of Path of Building you have, what the page showed and
what you expected. Leave your account name and character name out, and never attach a picture of
the game that shows other players' chat.

## Pull requests

- Run `node --test tests/` before you send one.
- Try a change with `node tools/test-server.mjs`, never with a second copy of the live server.
- Exile's Ledger never sends a key or click to the game, never reads its memory and never writes
  its files. Changes need to keep it that way. A change that drives the game, or that reads the
  screen or the clipboard more than once for one key press, will not be taken.
- A fact about the game comes with where it is from. Nothing is made up: no stat, number or rule.
- No art of the game goes into the repository, and no item, character or stash of a real player
  goes into the tests: test items are made up.

By sending a pull request you agree that your contribution is licensed under the Apache License
2.0, as section 5 of the [License](LICENSE) says.
