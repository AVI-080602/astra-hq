# Astra HQ

Talk to Claude Code on your home PC from your phone, with one Telegram topic per project.

You message a topic in a private Telegram group. A small broker on the PC starts a Claude Code session in that project's folder, in the background, and posts the answer back to the same topic. Each project keeps its own conversation, so work on several projects does not get mixed into one chat.

Windows only for now: the launch scripts are PowerShell and use Windows Terminal.

## How it works

```
Phone (Telegram group, topics on)
        |
        v
broker.ts  -- the only process that reads the bot --
        |
        |  one hidden process per project, started on the first message:
        |  claude -p --input-format stream-json --output-format stream-json
        v
Claude Code session in the project folder
        |
        +-- tools.ts (MCP server): send_file, approve
```

- **One topic, one project.** `hq.json` maps each topic to a folder.
- **Sessions start on demand.** The first message to a sleeping topic starts its session. It is stopped after 4 idle hours and resumed, with the same conversation, on the next message.
- **Replies.** The session's final message of each turn is posted to the topic.
- **What changed.** If a turn changes files in a Git project, the reply ends with a `git diff --stat` of just that turn, new files included. Ignored files and folders without Git show nothing.
- **Permission prompts.** When Claude Code needs approval for a tool, the topic gets the tool name and input with Allow and Deny buttons. No answer in 30 minutes counts as Deny.
- **Attachments.** Photos, videos, voice messages, audio and documents are saved on the PC and the session is given the path. Telegram limits bot downloads to 20 MB. Saved files are removed after 7 days.
- **Owner only.** Messages from anyone except the configured owner id are dropped without a reply.

## Requirements

- Windows 10 or 11, with Windows Terminal
- [Bun](https://bun.sh)
- Claude Code installed globally with npm, and signed in
- A Telegram account, and a bot created with @BotFather
- Python 3, only for the optional model router

## Setup

1. Create a bot with @BotFather and keep the token ready.
2. Store the token. The script asks for it with hidden input and saves it under `~/.claude/channels/telegram-hq/`, readable by your Windows user only.
   ```powershell
   powershell -ExecutionPolicy Bypass -File set-bot-token.ps1 -Name hq
   ```
3. Install the dependencies.
   ```powershell
   cd hq
   bun install
   ```
4. Start the broker once so it creates `~/.claude/channels/telegram-hq/hq.json`, set `owner_id` in that file to your numeric Telegram user id, then restart the broker.
   ```powershell
   powershell -ExecutionPolicy Bypass -File hq\start-hq.ps1
   ```
5. Create a Telegram group, turn on Topics, and add the bot as an admin with the right to manage topics.
6. Send `/claim` in the group. The group is now bound to the broker.
7. Add projects from the General topic with `/new <name> [path]`, or open a topic yourself and send `/link <name> <path>` inside it.

Turn on Telegram's passcode lock on your phone. Anyone who can open your Telegram can drive these sessions.

## Commands

Send these in the group. Inside a project topic the name can be left out.

| Command | What it does |
|---|---|
| `/status` | Shows each project as sleeping, ON or WORKING |
| `/new <name> [path]` | Creates a topic and a project folder (default `~/Desktop/Personal_Projects/<name>`) |
| `/link <name> <path>` | Connects the current topic to an existing folder |
| `/start [name]` | Starts a session without sending it a message |
| `/stop [name]` | Stops a session; the conversation is kept |
| `/help` | Lists the commands |

Project paths must be under `~/Desktop`. Paths inside OneDrive are refused.

## Scripts

| Script | Purpose |
|---|---|
| `hq\start-all.ps1` | Starts the broker and the DM bot if they are not already running. Safe to run from a daily scheduled task. |
| `hq\stop-all.ps1 -Everything` | Stops the broker, the DM bot and all sessions. Conversations are kept. |
| `hq\start-hq.ps1` | Starts only the broker, as a tab in the `astra-hq` Windows Terminal window. |
| `hq\list-chats.ps1 -Path <folder>` | Lists the saved Claude Code conversations for a folder. Put an id in `chats.json` to bind a topic to an existing conversation. |
| `set-bot-token.ps1 -Name <name>` | Stores a bot token without showing it. |
| `start-session.ps1` | Optional single-chat "DM bot" that uses Claude Code's official Telegram plugin. Needs its own bot. |

Closing the `astra-hq` terminal window stops the broker. Run `start-all.ps1` to bring it back.

## Configuration

State lives in `~/.claude/channels/telegram-hq/`, outside this repository.

| File | Content |
|---|---|
| `.env` | The bot token |
| `hq.json` | `owner_id`, `group_id`, and per project `path`, `thread_id`, optional `model` and `permission_mode` |
| `chats.json` | The Claude Code conversation id for each project |
| `broker.log` | The broker's log |
| `inbox/` | Received attachments |

Environment variables read by the broker:

| Variable | Default | Meaning |
|---|---|---|
| `HQ_MODEL` | `sonnet` | Model for sessions with no `model` of their own |
| `HQ_IDLE_HOURS` | `4` | Idle time before a session is stopped |
| `HQ_PORT` | `8765` | Local port, bound to 127.0.0.1 |
| `HQ_STATE_DIR` | see above | State folder |
| `HQ_CLAUDE_CMD` | npm global `claude.exe` | JSON array that replaces the Claude Code command |
| `HQ_DRY` | off | `1` runs without Telegram, for the tests |

## Model router

`router\router.py` scores a task description and suggests a model tier, so routine requests stay on the cheaper model.

```powershell
python router\router.py score "find the root cause of the flaky checkout test"
python router\router.py eval
```

The rules and the test cases in `cases.jsonl` were both written by hand, so the eval score is optimistic.

## Tests

```powershell
cd hq
bun run test_dry.ts     # no Telegram, fake Claude process
bun run test_live.ts    # starts a real Claude Code session and uses some of your quota
```

`test_dry.ts` needs an existing folder under `~/Desktop`; set `HQ_TEST_PROJECT` to choose it.

## Limits

- Windows only.
- Telegram bots cannot download files over 20 MB.
- Sessions cannot watch video or hear audio directly. They are told where the file is and must extract frames or transcribe it with tools on the PC.
- `channel.ts` and `start-hq-session.ps1` are the older design, where each project ran in a visible terminal tab as a custom Claude Code channel. They still work through `start-all.ps1 -Tabs`, but each tab waits for a confirmation at the PC.
- This is a personal tool. It runs Claude Code with your account on your own machine; review the permission settings before leaving it unattended.

## License

MIT. See [LICENSE](LICENSE).
