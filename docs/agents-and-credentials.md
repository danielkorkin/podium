# Agents and credentials

How to get coding agents onto a machine, and which key or subscription each session runs on.

## Set up agents on a machine

Open a machine under **Settings → Machines** and look under **Harnesses**, or choose **Set up agents**
in a menu that picks an agent. The list shows each agent on that machine: installed, not installed, or why it
cannot be installed there. Podium can install agents such as Codex, Grok, OpenCode, Pi, Cursor and
Antigravity.

Podium's copy and your own install stay apart:

- **Your install** is left as it is. Podium does not update or replace it. If it is too old for
  Podium, the page says so.
- **Podium's copy** is in Podium's own folder, with its own settings and conversations. **Copy your
  settings into Podium's copy** brings over your model, permissions and MCP servers.
- **Update automatically** keeps Podium's copy current. An update waits until no session is using the
  agent. You can check for a version now, or go back to the earlier one kept on the machine.
- Removing Podium's copy waits for sessions that still run on it, and keeps conversations and sign-ins.

Podium does write hooks and settings into the folder of an agent you installed yourself. **Podium's
changes to your settings** shows them and undoes them. `podium uninstall` undoes them too, and removes
Podium from the machine.

## Sign an agent in

An installed agent offers these ways:

- **Sign in with your browser** opens the agent's own sign-in on that machine.
- **Use a saved credential** makes that credential your default for the agent, on every machine.
- Decide later: a session asks when it starts.

## Use models on your own computer

Models served by your own computer run through **OpenCode**. Start the server, and its models appear in
OpenCode's model menu within a minute. No sign-in is needed.

| Server | What Podium needs |
|---|---|
| [Ollama](https://ollama.com) | Nothing. `OLLAMA_HOST` is followed when your shell sets it |
| oMLX | Nothing. The address and key come from oMLX's own settings |
| LM Studio | Its local server switched on, at the usual port |
| Another OpenAI-compatible server (vLLM, llama.cpp, …) | A provider in your own `~/.config/opencode/opencode.json`, at an address on this computer or your private network |

- The server has to run on the machine the session runs on, or be reachable from it.
- Podium does not start the server, and does not change your OpenCode settings. Agents get a server's
  key from a file that only your account can read.
- Pick a model that can use tools, and give it room: coding agents need a context of about 64,000
  tokens or more. Ollama's default can be far smaller; `OLLAMA_CONTEXT_LENGTH=64000 ollama serve`
  raises it. With too little, OpenCode keeps summarizing or loses the start of the conversation.
- Several sessions on one local model share its speed and memory.

## Your credentials

**Settings → Credentials** lists your keys and subscriptions, and those others shared with you. **Add**
takes:

| Kind | How |
|---|---|
| Anthropic, OpenAI, OpenRouter or Gemini API key | Paste it |
| Claude subscription token | Paste the token that `claude setup-token` prints |
| ChatGPT plan, for Codex | Sign in with ChatGPT |

These are stored encrypted on the server, and Podium shows only a masked form afterwards. Back up the
[vault key](data-and-upgrades.md#the-vault-key) separately: without it they cannot be read.

Logins you made in an agent on a machine are listed too. They stay on the machine. **Use on all my
machines** copies one to every machine you look after, including ones you add later. It never replaces a
different login there, and turning it off leaves copies already made.

Open a credential to rename it, renew it, or remove it. What uses it keeps working after a renewal.

### Sharing

A new credential is yours alone. **Share…** gives it to everyone or to one person, who may use it or
also manage it.

- Anyone who may use a credential can read it on the machines where they run sessions.
- Sharing a personal subscription may break the provider's terms and put your account at risk. Podium
  asks you to confirm that.
- It runs on the machines you look after. For a machine somebody else looks after, press **Send…**
  first. Everyone who runs on that machine's operating-system account can then read it.
- **Stop sharing** refuses their next session or call. It cannot take back what they have already read,
  so change the key at the provider if that matters.

## Which credential a session uses

1. The one you pick when you start it.
2. Your **Default for each agent**, on the Credentials page.
3. The agent's own login on the machine.

The key symbol on a session names its credential, and whether it is a subscription or billed by use.
Press it to switch. During a turn you choose between waiting for the turn to end and interrupting it.
The conversation goes on; if the new credential cannot resume it, a new session continues from a summary.

When a plan is used up, the session offers what else you have:
[When a plan is used up](everyday-tools.md#when-a-plan-is-used-up).

To give a running agent one password or token for a command, use [`/secret`](chat-secrets.md) instead.
