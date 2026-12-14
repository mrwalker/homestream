# Games

The `games` component shows two kinds of game:

- **Games you play on the hub**, one move at a time: four in a row, dots and boxes,
  checkers, Reversi, chess and Go.
  Whose move it is shows on every screen, over a picture of the board. See
  [Playing on the hub](#playing-on-the-hub).
- **Games you publish**: an event that's on, a goal, a highlight. Anything that can write a
  JSON file can feed it: a script, the family's assistant, a game's own tools. The hub
  doesn't know these games. It shows the cards it's handed.

A published game can also have its own app: a page in the family's hub repo
(`public/<game>/`), which reads everything the game published, including data meant only
for that app.

## Playing on the hub

Open **Games** at the top of the hub page (or `/play/`), pick a game and who's playing, and
start. The order you pick people in is the order they play.

| Game | Players | How it goes |
|------|---------|-------------|
| Four in a row | 2 | Drop a disc in a column. Four in a line wins: across, down or diagonally |
| Dots and boxes | 2 to 4 | Draw a line between two dots. Close a box to take it and go again. Most boxes wins |
| Checkers | 2 | English draughts on the dark squares. Jumping is a must, and a jump goes on while it can. The far row crowns a king. Take every piece, or leave the other side no move, to win |
| Reversi | 2 | Place a disc that traps a line of the other color: the line flips. No move, and you pass by yourself. Most discs wins |
| Chess | 2 | The full rules, with castling, en passant and promotion (to a queen). Checkmate wins; stalemate, fifty quiet moves, a position three times, or too little left to mate is a draw. **Resign** gives up |
| Go | 2 | A 9 × 9 board. Captures, no suicide, and ko. **Pass** when there's nothing worth playing; two passes in a row score the board as it stands (stones plus surrounded points, and 6.5 to White), so capture the stones that can't live first |

The first player picked plays the first side: White in chess, Black in checkers, Reversi and Go.

Moves are made from any screen that shows the hub page: the wall tablet, a phone, a laptop.
Tap where you want to go, and the move is shown before it's made: **Drop**, **Draw**, **Move**
or **Play** makes it, **Cancel** doesn't. In chess and checkers, tap the piece first: the
board shows where it can go, and the next tap puts it there (each landing of a jump in
turn). Anyone in the family can move for whoever's turn it is, since a wall
tablet is one sign-in for everybody, as with chores. The hub keeps who made each move.
Guests can watch but not play.

The hub checks every move against the game's rules and keeps the match in the household
database, so a game can go on for days. A board open on two screens stays in step: a move
made on one shows on the other within a few seconds, and a move made on a board that's out
of date is refused with the board as it is now.

Every screen shows each game being played as a card: "Sam's move" over the board, with the
score. A TV can't run the game, so after each move the page that made it sends the hub a
picture of the board, and that's what the screens show. When a game ends, its card says who
won for a day and a half. **Stop this game** ends one nobody's finishing; it has no card.

Up to 20 games can be going at once. There's nothing to set up beyond the household
database ([getting-started.md](getting-started.md)), which chores and household records use too.

### On your phone

Games is also an app for each person's phone. Open `/play/` on the phone, signed in as
yourself, and add it to the home screen (on an iPhone: **Share**, then **Add to Home
Screen**). It opens to **Your move**: the games waiting on you, then the ones waiting on
the others. Starting a game from your phone puts you first.

Tap **Tell me when it's my move** and the phone gets a notification when it's your turn,
when someone starts a game with you, and when a game you're in ends. Nobody hears about a
move they made themselves. Opening a game clears its notification, whether or not you
move. The app's icon shows how many games are waiting on you, where the phone supports
badges: it counts down when you move, not when you look. It's kept up to date by each
notification and each game you open. On an iPhone, notifications work from the home screen app
(iOS 16.4 or later), so add it first.

There's nothing to set up. The hub makes its own key for sending notifications the first
time a phone asks, and keeps it in the household database. Each notification is encrypted
for the phone it's for and goes through that phone's push service (Apple's or Google's),
which can't read it. **Turn off** on the app stops them for that phone.

### Adding a game

Each game is one file in [`app/public/play/games/`](../app/public/play/games/), listed in
its `index.js`. The file has the rules (`setup`, `turn`, `check`, `apply`, `result`,
`summary`), which the Worker runs to check each move, and the drawing (`draw`, `hit`),
which the page uses. A game can also give its button's word (`verb`), its sides' names and
colors (`sides`, for White and Black), a square board (`aspect`), buttons for moves made off
the board (`actions`: Pass, Resign), and moves of more than one tap (`hit` returns
`partial: true` until the move is whole). `index.js` lists them all. Games here are
classics nobody owns or designs of our own: see [contributing.md](contributing.md) before
adding one.

## Publishing

```sh
npx family-hub games publish games.json
```

It uses the hub-api secrets the pipeline publishes with, and ends with `GAMES OK` or
`GAMES FAILED`. If the hub refuses the file, each problem is printed as `<path>: <problem>`.

Publishing replaces every game's cards at once: there's one file for every game. Publish
daily, or whenever something changes. The stream reads the cards on every request, so
they show at once.

## The file

```json
{
  "games": [
    {
      "id": "chess-club",
      "name": "Chess Club",
      "emoji": "♟️",
      "url": "/chess-club/",
      "cards": [
        {
          "id": "puzzle",
          "group": "puzzles",
          "kicker": "Puzzle",
          "headline": "Mate in 2",
          "detail": "White to move",
          "lines": ["Hint: the queen", "From Saturday's game"],
          "imageUrl": "https://example.com/board.png",
          "art": false
        },
        {
          "id": "tournament",
          "group": "events",
          "kicker": "This weekend",
          "headline": "Spring tournament",
          "detail": "Sat–Sun at the library",
          "from": "2027-04-01",
          "until": "2027-04-12"
        }
      ],
      "app": { "anything": "the game's own app reads" }
    }
  ]
}
```

| Field | What |
|-------|------|
| `games[].id` | A kebab-case id, unique |
| `games[].name` | Shown with every card ("Chess Club · Puzzle") |
| `games[].emoji` | For cards without a picture (default 🎮) |
| `games[].url` | Where a tap goes: the game's app (`/chess-club/`) or an `https://` link. Without one, the hub page's Games tab |
| `games[].app` | Optional. Any JSON object, for the game's own app. Not shown on the hub page or screens |
| `cards[].id` | A kebab-case id, unique within the game |
| `cards[].group` | Optional. What kind of card it is, for taking turns ("events", "featured"). Defaults to the kicker |
| `cards[].kicker` | Optional. What kind of card it is ("Event", "Featured") |
| `cards[].headline` | The one thing to read (80 characters at most) |
| `cards[].detail` | Optional. One supporting line |
| `cards[].lines` | Optional. Up to 8 more lines, for screens with room |
| `cards[].bars` | Optional. Up to 3 progress bars drawn above the lines: `{ "label": "vs the best", "value": 0.71, "now": 0.1, "mark": 0.6, "tone": "good" }`. `value` is the bar's length, `now` an optional solid part inside it (where it is today), `mark` an optional tick (a target), all shares from 0 to 1. `tone` (`good`, `meh`, `bad` or `info`) colours it |
| `cards[].imageUrl` | Optional. An `https://` picture. The hub fetches it and serves it under the stream, so screens never reach the game's site |
| `cards[].art` | Optional. `true` when the picture is artwork on a clear background (a sprite): it's drawn whole on a backdrop instead of filling the card |
| `cards[].emoji` | Optional. Overrides the game's emoji |
| `cards[].from`, `cards[].until` | Optional. `YYYY-MM-DD`: the card shows only on those days (an event, fresh news) |

Limits: 20 games, 100 cards a game, and 1 MB for the whole file.

## In the stream

Each published card is one stream card with the id `games:<game>:<card>`, and each game
being played on the hub is one with the id `games:<game>:<match>`, ahead of the published
ones. Every card of every game
takes its turn, one each pass: the games alternate, and within a game its groups alternate
(the first of each group, then the second of each). So a game with twenty featured cards and
two events doesn't show a run of featured ones, and two games share the time. The stream's
`max` says how many a pass shows (1 by default for games):

```yaml
stream:
  components: [today, photos, trips, games, grocery]
  max:
    games: 3
```

The hub page has a **Games** tab while there are cards. It draws each card over its
picture, with its lines and a link to the game's app (**Play** for a game on the hub). Tap the tab again for the next card:
it goes through every card of every game, not just the ones in this pass.

## A game's app

Put the page in your hub repo's `public/` folder, for example `public/chess-club/index.html`.
It's served at `/chess-club/` behind the family's sign-in, like the rest of the hub. Read the
game's data with:

```js
const r = await fetch("/api/data/games", { credentials: "same-origin" });
const { publishedAt, data } = await r.json();
const game = data.games.find(g => g.id === "chess-club");
// game.cards, game.app
```

## Asking about a game

A game's app can ask the family's assistant, the way a trip app does. Give the game a
channel in `family.yaml`:

```yaml
hub:
  agent:
    channels:
      C0EXAMPLE08: { game: "chess-club", name: "Chess Club" }   # name: optional, for labels
```

Its scope is `game:chess-club`. The channel can't change anything in the hub; it's where
the game's questions are asked and answered, so bind the assistant that knows the game to
it. Family members can ask; trip guests can't.

From the app (signed in, same origin):

```js
// Ask, or follow up in a thread. id: your own unique id (it makes a retry safe).
await fetch("/api/household/inbox", { method: "POST", credentials: "same-origin",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ id, scope: "game:chess-club", body, threadId, via: "game-app" }) });

// This game's questions, answers and notes, newest first.
const r = await fetch("/api/household/inbox?scope=game:chess-club", { credentials: "same-origin" });
const { threads, notes } = await r.json();
```

With `via: "game-app"` the POST answers with this game's threads only, and the assistant
sees where the question came from (`via` on `family-hub inbox poll`). Answers arrive
when the assistant's machine next polls, usually in a minute or two.

## Sending screenshots

A game's app can send pictures (screenshots of the game, say) to whatever reads them for
that game, so the family doesn't need the publisher's computer at hand. Family members
only; the game must be one the hub has published cards for.

```js
// Who's signed in, and what they've sent in the last 30 days (waiting or taken).
const { viewer, uploads } = await (await fetch("/api/household/games/chess-club/uploads", { credentials: "same-origin" })).json();

// Send one: the file's bytes, as they are. Up to 15 MB; PNG, JPEG, HEIC, WebP or GIF.
await fetch("/api/household/games/chess-club/uploads", { method: "POST", credentials: "same-origin",
  headers: { "Content-Type": file.type, "X-Hub-Upload": "1", "X-File-Name": file.name }, body: file });
```

The pictures wait on the hub (30 days at most). On the publisher's machine:

    family-hub games uploads chess-club --to ~/chess/screenshots

saves each under `<dir>/<member>/<date>/` and marks it taken, which deletes it from the hub.
The last line is GAMES OK or GAMES FAILED. Run it on a schedule next to `games publish`.
