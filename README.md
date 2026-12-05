# Exile's Ledger

One page for your Path of Exile 2 character, your build guide and your stash.

Exile's Ledger is a small program that runs on your own computer beside the game. It keeps a
current picture of your character and sets it beside the build guide you follow, so a page in your
browser can say what to do next, compare any item you find with what you wear, and say which
attribute to take on the passive tree.

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## What the page shows

- **Do this next.** The steps your character is missing against the guide for its level: skills,
  supports, passives, gear, flasks, and what is coming at the next levels.
- **Armoury.** Each worn piece beside the item in your stash that could take its slot, with every
  number the swap changes, gains and losses alike. A swap you cannot wear yet says why.
- **Skills and supports** beside the guide's, and which skill an uncut gem can raise.
- **Passive tree** with the next nodes marked and, on every "+5 to any Attribute" node, which
  attribute to pick and what needs it.
- **Stash.** Every item the page knows, tab by tab, with a search across all of it, a report by
  item type, and a list of gear worth handing down to your next character.
- **Bosses** for the act you are in, when you have added boss tips.
- **Items you copied**, each judged against the build the moment you press Ctrl+C over it in game.
- **Ask**, a question box that answers from your character and your guide (optional).
- **Patch notes** that name your skills, supports and class (optional).

It works for any class. A character with no guide still gets its gear, skills, tree and the general
checks (plain white items, old flasks, empty jewel sockets).

## What it can and cannot see

| Thing | Seen | How |
| --- | --- | --- |
| Level, class, league, worn gear, flasks, charms | Yes | Grinding Gear Games' API, through Path of Building |
| Skill gems and their supports, passive tree, ascendancy | Yes | Same |
| Area, level-ups, deaths, quest rewards as they happen | Yes, within seconds | The game's own log, `Client.txt` |
| Any single item | Yes, when you press Ctrl+C over it in game | The clipboard |
| Bags and stash tabs | **No** | The API does not serve them for Path of Exile 2 |
| Items you copied | Yes, kept | Every Ctrl+C copy is kept in the stash list (`stash.json`) |
| An item's text and where it lies, without Ctrl+C | Optional | One picture per Ctrl press in town (see "Stash pictures") |

Gear and gem changes leave no line in the game's log, so the character is read again every four
minutes while you play, and at once on a level-up and on arriving in town.

## How it stays inside the game's rules

Grinding Gear Games' [developer documentation](https://www.pathofexile.com/developer/docs) allows
tools that run apart from the game, read its log, and read the screen or the clipboard once per
manual key press. It forbids tools that interact with the game or its files, and it is not
registering new API applications. So:

- Nothing here sends a key or click to the game, reads its memory or writes its files.
- Character data is fetched by [Path of Building](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2),
  a registered application that you sign in to yourself. Exile's Ledger presses its Import button
  on a display of its own and reads the answer Path of Building saves. It holds no API key and
  calls no address of the game's API itself.
- The clipboard watcher keeps only text that is a Path of Exile item. Anything else is dropped
  unread and never logged.
- Chat lines in the log are skipped and never stored.
- A picture of the game is taken only by your own key press, one picture for one press, and is
  deleted once read.
- The page is served on `127.0.0.1` only.

## What it needs

Linux, and:

| For | Needs |
| --- | --- |
| The server and the page | [Node.js](https://nodejs.org) 24 or newer (no packages to install) |
| Your character | Path of Building for Path of Exile 2 as a flatpak (`community.pathofbuilding.PathOfBuilding`), `Xvfb` and `xdotool` |
| Where you are in the game | Path of Exile 2 installed through Steam (the log is found in your Steam library) |
| Items you copy | A Wayland session and `wl-paste` (wl-clipboard) |
| The page's art | `zstd`, `python3` and ImageMagick (`magick`), once, to build it from your Path of Building install |
| Stash pictures (optional) | Hyprland, `grim`, `jq`, `tesseract` and ImageMagick, with the game fullscreen at 2560 x 1440 |
| The question box (optional) | The `claude` command line, signed in |

## Setting it up

1. Get the code:

   ```bash
   git clone https://github.com/LibertyHillStudios/exiles-ledger.git
   cd exiles-ledger
   ```

2. Sign Path of Building in. Start it yourself once
   (`flatpak run community.pathofbuilding.PathOfBuilding poe2`), open **Import/Export Build**, press
   **Authorize with Path of Exile** and finish in your browser. Then close it. Exile's Ledger uses
   that sign-in; it lapses after about seven days without use, and the page then says so.

3. Build the page's art from your Path of Building install:

   ```bash
   node tools/build-art.mjs
   ```

   The art is Grinding Gear Games' and is written to `~/.local/share/poe2-companion/art/`, outside
   the repository. Without it the page still works, with empty frames where the pictures go.

4. Add your build guide (see "Build guides").

5. Start it:

   ```bash
   node companion/server.mjs          # in a terminal, or
   tools/install-service.sh           # as a user service that starts with your desktop
   ```

   The page is at <http://127.0.0.1:47822/>. `tools/install-service.sh --remove` removes the
   service.

The first read of your character takes about a minute after the game starts.

## Status and known limits

- **Linux only.** The character sync, the clipboard watcher and the stash pictures use Linux
  programs (Xvfb, xdotool, wl-paste, Hyprland's tools). Nothing here has been run on Windows or
  macOS.
- **The character sync is the least proven part.** It starts Path of Building on a private X
  display (Xvfb), presses its Import button there with xdotool at fixed places, and reads the file
  Path of Building saves. In this form it has been tested with a stand-in window in place of Path
  of Building: the display starts, the clicks land on the pixels asked for, and both are stopped
  again. It has not been run end to end against a real Path of Building import. The same sequence
  of clicks is used daily with a different way of starting the private display. If the first sync
  fails for you, the places to look are `pob.display` and `pob.clicks` in the settings, and an
  issue with what the page said is welcome.
- **The click places are for Path of Building 0.23** in an 820 x 620 window. A release that moves
  its Import page needs new places in `pob.clicks`.
- **The stash pictures are fitted to one screen:** Hyprland, the game fullscreen at 2560 x 1440.
  Other sizes are scaled from that and have not been checked on a real picture.
- **The game data is for game version 0.5** (Path of Building 0.23.1). After a new version, build
  it again (see "When the game or Path of Building updates"); until then the page says which
  version its data is for where that matters.
- **Importing a guide by its address may be turned away** by the guide site's check for automated
  browsers. Saving the guide's document from your own browser always works.

## Settings

Everything has a default. To change one, write `~/.config/poe2-companion/config.json`; the defaults
and what each means are in `companion/lib/config.mjs`.

```json
{
  "character": null,
  "art": { "fetch": true },
  "patchNotes": { "enabled": true },
  "altGear": { "tab": 4, "weaponsFirst": ["Crossbows"], "first": ["rarity"] }
}
```

- `character`: the character to show. `null` follows the one the game marks as current; the
  **Characters** button on the page switches to any other on the account.
- `clientLog`: the game's `Client.txt`, if it is not in a Steam library.
- `art.fetch`: off by default. When on, an item's full-size picture and a skill's preview clip are
  fetched from [poe2db.tw](https://poe2db.tw) the first time the page needs them, one request at a
  time, and kept in the art folder.
- `patchNotes.enabled`: off by default. When on, the official patch notes forum is read every three
  hours (never more often than every 15 minutes) for lines that name your build.
- `altGear`: which stash tab holds gear for your other characters, which weapon types get room
  first, and whether gear with increased Rarity of Items found comes first.
- `pob.clicks`: where Path of Building's Import page puts its controls on its 820 x 620 display,
  measured for Path of Building 0.23. If a newer version moves them, set them here.
- `ask`: the command and model the question box runs.

Your data is in `~/.local/share/poe2-companion/data/`: the character as last read, the stash list,
the session's events, and a plain-text summary of all of it (`summary.txt`).

## Build guides

Each guide is a folder, `guide/builds/<slug>/`, holding `build.json` (the guide as data) and,
optionally, `notes.json`. None ships with the project. Import the guide you follow from its
Mobalytics page:

1. Open the guide in your browser and open the browser's console.
2. Run `node tools/import-mobalytics.mjs --console`, paste the line it prints into the browser's
   console, and paste what that copied into a file, say `guide.json`.
3. Turn it into a guide:

   ```bash
   node tools/import-mobalytics.mjs guide.json [slug]
   ```

Restart the server to load it, and do the same again when the guide's author updates the guide.
Given the guide's address in place of a file, the tool opens the page in a browser window of its
own and reads the document itself; the site may turn that window away, and the file always works.

A guide with no `notes.json` gives the steps that come from its data: skills, supports, passives
and gear for each level bracket. `notes.json` holds the rules its author gave in words, each with
its source, so the advice can apply them: a skill that replaces another from a level, a skill the
guide calls optional or says not to invest in, which weapon base to move to and when, the levels to
buy flasks at, what to spend each currency on, milestones on the road ahead. The shape is the one
in `tests/fixtures/guides/test-fixture-mercenary/notes.json`, a made-up guide the tests use.

A character follows the guide you choose for it on the page, else the one guide written for its
class (and ascendancy, when two share a class), else none.

## Stash pictures (optional)

The game's API gives no stash, so the page knows only the items you show it. Ctrl+C over an item is
one way. The other is a picture: bind `tools/stash-snap.sh` to keys in your compositor, as binds
that also let the key through to the game. In Hyprland, for example:

```ini
bindn = , Control_L, exec, /path/to/exiles-ledger/tools/stash-snap.sh --hover
bindn = , Left, exec, /path/to/exiles-ledger/tools/stash-snap.sh --turned
bindn = , Right, exec, /path/to/exiles-ledger/tools/stash-snap.sh --turned
```

- `--hover`: you pressed Ctrl in a town with the pointer over an item. One picture is taken; the
  item's tooltip is read by `tesseract` and checked line by line against the game's own wording,
  and the grids say which square it lies in. A line that fails the check is shown as "not sure".
- `--turned`: you pressed an arrow key, which turns to the next stash tab. One picture is taken once
  the tab has drawn, for the tab's number and which squares hold an item.

The script does nothing unless the game is the window in front. Every picture is deleted once read,
because it can show other players' chat; only the read item's lines and the grids are kept. The
places it looks at were measured on the game fullscreen at 2560 x 1440; other sizes are scaled
from that and have not been checked.

## The question box and the model's help with pictures (optional)

Both are off unless the `claude` command line ([Claude Code](https://claude.com/claude-code)) is
installed and signed in on your computer. Nothing is sent anywhere without it, and nothing is ever
sent by itself: each use below is one run of that command, started by something you did.

- **Ask.** When you type a question and press Ask, the command is run with no tools and given, as
  text: your question, your character as last read (name, class, level, gear, skills, passives),
  the steps on the page, your guide's text for your level, the boss for where you are, your stash
  list, the last items you copied and recent patch note lines. Its answer is shown on the page.
- **A tooltip line the text reader was not sure of.** After a Ctrl-press picture, if a line fails
  the check against the game's wording, the cut-out picture of that one tooltip is given to the
  command to read. The whole-window picture is never given to it.
- **A stash tab picture.** After an arrow-key picture, the picture of the game window is given to
  the command to say which tab is open, how many items it holds, stack numbers and gold. Do not
  bind the arrow keys if you do not want that.

The command sends what it is given to its provider under your own account and that provider's
terms. Without the command, the Ask box says the question could not be answered, unsure lines stay
"not sure", and tab pictures are counted from their squares only.

## Boss tips and levelling uniques (optional)

- `guide/boss-tips.json` holds campaign bosses with what to do, each step shown with the sentence
  quoted from its source. `node tools/import-boss-tips.mjs <research file>` builds it from a
  research file you write: each boss, its dangers, numbered steps and the quoted sources. Every
  step needs a ruling in `tools/boss-tips-rulings.json` (keep, trim or remove, with the reason); a
  step without one stops the import. The file's header says the format.
- `guide/levelling-uniques.json` lists the uniques a levelling guide ranks as the best to level
  with, which the alt gear tab keeps first. `node tools/import-levelling-uniques.mjs <address or
  saved page>` builds it from that guide's headings.

## When the game or Path of Building updates

The game data in `companion/data/` is built from Path of Building's data files. After Path of
Building updates for a new version of the game, build it again:

```bash
node tools/build-tree.mjs         # the passive tree
node tools/build-wording.mjs      # modifier wording, bases and uniques
node tools/build-gemlevels.mjs    # the level each gem level needs, and gem attribute shares
node tools/build-stackables.mjs   # currency, runes and the like
node tools/build-art.mjs          # the art folder
```

## Working on it

```bash
node --test tests/              # the tests
node tools/test-server.mjs      # a test copy of the server, with a made-up character and guide
```

The test server copies a data folder into a temp folder (the made-up character, or `--data
<folder>`), starts the server in test mode on a free port and prints the address. In test mode the
server starts no program, signals no process, reads no game log unless `--log <Client.txt>` names
one, and asks no website for anything. It refuses the live data folder and the live port. Every
program, signal and network request in `companion/` passes through `companion/lib/outside.mjs`,
which test mode shuts; the tests check that no module goes around it.

`node tools/shoot.mjs <devtools port> <address> out.png 1440 900 --full` photographs the page
through a browser's DevTools port.

| Folder | Holds |
| --- | --- |
| `companion/server.mjs` | The server: log, character sync, clipboard, pictures, the page |
| `companion/lib/` | One module per source, the advice, the stash list, the Armoury, the alt gear tab |
| `companion/data/` | Game data built from Path of Building |
| `web/` | The page |
| `guide/builds/` | Your build guides |
| `tools/` | Importers, data builders, the service installer and the test server |
| `tests/` | Tests and their made-up fixtures |

## Licence and marks

Exile's Ledger is made by [Liberty Hill Studios](https://libertyhillstudio.com) and is licensed
under the [Apache License 2.0](LICENSE). The [NOTICE](NOTICE) lists other people's work in the
repository: the fonts, and the game data built from Path of Building.

Path of Exile is a trademark of Grinding Gear Games. The game's data, text and art are Grinding
Gear Games'; no art of the game is in this repository.
