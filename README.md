# Earshot

**Keep Claude within earshot of any tab.**

Earshot is a Chrome side panel that listens to the tab you're in (a Google Meet call, a Zoom or Teams meeting in the browser, a YouTube talk, an online lecture), transcribes it live and lets Claude help while it happens. Ask about what was just said, get a suggested reply when someone asks you something, or let Claude keep a running commentary with its honest take.

![Earshot in the Chrome side panel: a suggested reply, the live transcript and the settings](docs/screenshots.png)

## ✨ What it does

- 🎧 **Listens to any tab with sound.** You keep hearing it as usual, and you can browse other tabs while it listens.
- 💬 **Answers questions about the conversation.** "What did they decide about the date?" Claude has the whole transcript in front of it.
- 💡 **Suggests replies.** When someone asks you something, a short answer you can say as is appears in the language of the call.
- 🧭 **Follows along.** Every so often it notes what matters, what's doubtful and what to ask next. Or give it your own instruction, such as "flag every date, number and commitment".
- ⚡ **Quick actions.** _What do I say?_, _Summary_ and _Your take_ are one click away.
- 🌍 **Detects the language.** It picks between two languages you choose (English and Spanish by default) and remembers each recurring meeting's language.
- 🗂️ **One conversation per tab, with history.** Reopen an old conversation to keep asking about it, or continue it.
- 🔐 **Your Claude subscription or an API key.** With a subscription, Earshot works through Claude Code; it never sees your login.
- 📝 **Export.** Copy the transcript or download it as Markdown.

## 🚀 Quick start

### 1. Install

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the [`extension/`](extension/) folder.
4. Pin Earshot to the toolbar.

It works in Chrome 116+ and other Chromium browsers (Edge, Brave, Arc…).

**To use your Claude subscription** (option A below), also install the Claude Code bridge, once. It needs:

- [Claude Code](https://code.claude.com/docs/en/overview) installed: the `claude` command works in your terminal. Tested with Claude Code 2.1.
- Node.js 18 or newer.
- macOS or Linux.

From the folder where you put Earshot:

```bash
./bridge/install.sh
```

It copies the bridge to `~/Library/Application Support/Earshot/` (or `~/.local/share/earshot/` on Linux) and registers it with your Chromium browsers. No need to restart Chrome. To remove it later, run `./bridge/uninstall.sh`.

### 2. Connect Claude

<details open>
<summary><strong>Option A: your Claude subscription, through Claude Code</strong> (recommended)</summary>

Anthropic only allows Claude subscription logins in its own apps, so Earshot doesn't ask for yours. Instead it talks to [Claude Code](https://code.claude.com/docs/en/overview), the official CLI, through the bridge you installed above.

In ⚙️ **Settings → Claude**, choose **My subscription**. Earshot checks the bridge and shows which account Claude Code is signed in with. If it isn't signed in yet, press **Sign in to Claude Code**: Claude's sign-in page opens in your browser, and the panel updates when you're done. That button runs Claude Code's own sign-in (`claude auth login`), so the login stays with Claude Code and Earshot never sees it.

Each answer is one `claude -p` run with no tools, no MCP servers and no saved session, in an empty temporary folder. It counts against your plan's usage limits like any other Claude Code use. That's why automatic modes default to Haiku.

</details>

<details>
<summary><strong>Option B: an Anthropic API key</strong></summary>

In ⚙️ **Settings → Claude**, choose **API key** and paste a key from the [Anthropic Console](https://platform.claude.com/). Usage is billed to that account. The key is stored only in this browser, inside the extension.

</details>

### 3. Listen

1. Go to the tab you want to hear and **click the Earshot icon**. Chrome only lets an extension capture a tab after you invoke it on that tab.
2. Press **Listen to tab**.
3. Ask away, or pick an automatic mode.

**Shortcut:** <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> opens the panel and starts listening to the current tab. You can change it in `chrome://extensions/shortcuts`.

**Tip:** in ⚙️ **Settings → Context**, tell Claude who you are and what the meeting is about. Suggestions get much better.

## 🧠 How it works

```mermaid
flowchart LR
    tab["🔊 Tab audio"] -->|tabCapture| panel["Side panel"]
    panel -->|"Web Speech or Whisper"| transcript["Live transcript"]
    transcript --> panel
    panel -->|native messaging| bridge["bridge/host.mjs"]
    bridge -->|"claude -p"| cc["Claude Code<br/>(your subscription)"]
    panel -->|HTTPS| api["Anthropic API<br/>(your API key)"]
```

- **Capture.** The side panel captures the tab's audio with `chrome.tabCapture` and plays it back to you, because capturing a tab otherwise mutes it.
- **Transcription.** Lines arrive from Chrome's speech recognition, fed with the tab's audio track, or from a Whisper-compatible API.
- **Claude.** Every request sends Claude the transcript (the most recent ~60,000 characters), your context and its earlier notes. Automatic modes reply `[NOTHING]` when there's nothing worth saying, and those replies are never shown.

### Automatic modes

| Mode                   | What Claude does                                                   | When it runs                                 |
| ---------------------- | ------------------------------------------------------------------ | -------------------------------------------- |
| **Only when I ask**    | Nothing on its own                                                 | —                                            |
| **Suggest replies**    | Spots questions aimed at you and suggests what to say              | A moment after each pause, at most every 5 s |
| **Follow & comment**   | 2–5 bullets: what was decided, its take, what to ask               | At most every 45 s (configurable)            |
| **My own instruction** | Whatever you tell it, e.g. "list every action item with its owner" | At most every 45 s (configurable)            |

### Transcription engines

| Engine                           | Cost    | Notes                                                                                                                                                                                  |
| -------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Chrome (Web Speech)**, default | Free    | Live, word by word. Chrome sends the audio to its speech service. One language at a time, hence the language detection below.                                                          |
| **Whisper / OpenAI-compatible**  | Per use | A few seconds behind (audio is cut at pauses), better with accents and jargon. OpenAI (`gpt-4o-mini-transcribe`) or Groq (`https://api.groq.com/openai/v1`, `whisper-large-v3-turbo`). |

**Your own voice:** a tab only carries the other people. To let Claude hear you too, turn on **Also include my microphone** and allow it once; a tab opens for that. With Whisper your voice shows up as "Me". With Chrome's engine it is mixed with the tab.

### Languages

In automatic mode, Earshot starts in the likeliest language: the one this meeting had last time, matched by tab title, or your last call's. After a few lines it asks Claude (with Haiku) which language people are speaking. If that doesn't match, it switches the recogniser and removes the garbled lines; the notice has an undo button. Automatic modes wait until the language is settled. The **EN/ES** button next to _Listen_ changes the language by hand for the current conversation.

## 🔒 Privacy

- **Where the audio goes:** to the transcription engine you choose (Google's speech service for Chrome's engine, or your Whisper provider).
- **Where the text goes:** to Claude, through Claude Code or the Anthropic API.
- **Nothing else:** Earshot has no server and no analytics.
- **What stays in your browser:** settings, keys and conversations (the latest 100) live in the extension's local storage. Delete conversations from the history; removing the extension deletes everything.
- **Be fair to others:** let people know when you transcribe a conversation, and follow the recording rules where you are.

| Permission                                            | Why                                                                           |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| `tabCapture`, `activeTab`                             | Capture the audio of the tab you invoke Earshot on                            |
| `sidePanel`                                           | Show the panel                                                                |
| `storage`, `unlimitedStorage`                         | Keep settings and conversations locally (long meetings make long transcripts) |
| `nativeMessaging`                                     | Talk to the Claude Code bridge                                                |
| `api.anthropic.com`, `api.openai.com`, `api.groq.com` | Call Claude with an API key, or Whisper                                       |

## 🛠️ Troubleshooting

| You see                                                     | Do this                                                                                                                                                                                                  |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Chrome only lets Earshot listen to a tab after you click…" | Click the Earshot icon while on that tab. Listening starts on its own.                                                                                                                                   |
| "The Claude Code bridge isn't installed…"                   | Run `./bridge/install.sh` (see [Install](#1-install)). Settings picks it up on its own.                                                                                                                  |
| "The Claude Code bridge closed as it started…"              | Run `./bridge/install.sh` again (Node or Claude Code may have moved, for example with nvm). The reason is in `~/Library/Logs/Earshot/bridge.log` (macOS) or `~/.local/state/earshot/bridge.log` (Linux). |
| Settings says "Update the bridge"                           | You updated Earshot: run `./bridge/install.sh` again.                                                                                                                                                    |
| "Not logged in · Please run /login"                         | Settings → Claude → **Sign in to Claude Code**, or run `claude auth login` in a terminal.                                                                                                                |
| Nothing is transcribed                                      | Check the language button. On Chrome's engine, try Whisper. Chrome can't capture `chrome://` pages or the Web Store.                                                                                     |

The installer copies the bridge out of the repository because macOS doesn't let programs started by Chrome read Downloads, Desktop or Documents. That way the repository itself can stay anywhere.

## 👩‍💻 Development

```bash
npm ci
npm run check     # lint + formatting + tests
npm test          # unit, bridge and installer tests (node:test, no browser needed)
npm run package   # dist/earshot-<version>.zip
```

There's no build step: the extension is plain ES modules. After editing, reload Earshot in `chrome://extensions`.

```
extension/
  manifest.json      MV3 manifest (its fixed key keeps the ID stable for the bridge)
  background.js      toolbar icon and shortcut: grants tab access and opens the panel
  sidepanel.*        the panel; sidepanel.js wires the modules together
  panel/             UI controllers: state, feed, transcript, conversations, language, listening, assistant, settings, Claude Code setup
  lib/               reusable logic: audio capture, speech engines, Claude client, prompts, Markdown, storage
bridge/
  host.mjs           native messaging host: runs `claude -p`, streams the answer, reports and starts sign-in
  install.sh         registers the host with Chromium browsers (macOS, Linux); uninstall.sh removes it
tests/               node:test suites; the bridge is tested against a fake Claude Code
```

**Extension ID.** `manifest.json` includes a public `key`, so the unpacked extension always gets the ID `ppinplgbilkmdcleedkndddgfealihai`, and the bridge only accepts that ID. If you change the key, pass your new ID to the installer: `./bridge/install.sh --id <extension-id>`.

**Models.** The aliases `haiku`, `sonnet` and `opus` map to API model IDs in [`extension/lib/settings.js`](extension/lib/settings.js). Claude Code resolves the aliases itself.

Contributions are welcome. Please run `npm run check` before opening a pull request.

## ⚠️ Known limitations

- **One tab at a time.** It captures one tab, and only browser tabs: desktop apps (Zoom, Teams, Spotify) are out of reach.
- **Speakers.** The transcript doesn't tell apart different people in the same tab. Claude infers who spoke from context.
- **The panel must stay open.** Closing the side panel stops listening.
- **Bridge platforms.** The bridge installer covers macOS and Linux. On Windows, use an API key.

## Disclaimer

Earshot is an independent open-source project. It is not affiliated with, endorsed by or supported by Anthropic. Claude and Claude Code are trademarks of Anthropic.

## License

[MIT](LICENSE)
