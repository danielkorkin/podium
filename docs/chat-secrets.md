# Giving an agent a secret from the chat box

Type `/secret` in a session's chat box, on the web, in the desktop app or on the phone, to hand its
agent a password, token or key without putting it in the conversation. Give it a name and the value,
then finish your message and send it. The message says where the value is, for example:

> Secret STRIPE_KEY is in the file `…/secrets/STRIPE_KEY`. Read it from there when a command needs
> it, and never print it.

Anything typed or pasted after `/secret ` goes to the masked field, not to the message.

## In the New task box

A new task has no session yet, so nothing is sent when you add the secret: the value stays in the
app's memory and your text gets a marker such as `[secret STRIPE_KEY]`. When you press Start, the
value goes to the machine you chose, the agent starts, and its first prompt says where the file is.

- If the machine cannot take the secret (offline, no `op`), the task does not start and says why.
- Reloading or closing the app forgets the value but keeps the text. Start then asks you to give it
  again under the same name. A start that fails later also needs it again.
- On the phone, a task that names a secret cannot be saved to the backlog, only started.

## 1Password

Give a [secret reference](https://www.1password.dev/cli/secret-reference-syntax) such as
`op://Private/Stripe/api key` instead of the value. The agent's machine reads it with 1Password's
command line tool, `op`, so the value never passes through your browser or the server. `op` must be
installed and signed in there, and may ask you to approve the read on that machine.

## Where the value goes

- From your browser through the server's memory to the session's machine. The server does not save,
  log or queue it, and refuses to pass it to a machine over a connection that is not encrypted.
  If the machine is offline, nothing is kept: try again when it is back.
- On the machine it is an owner-only file in the session's runtime folder, outside the project. It is
  removed when the session ends, and after about a day in any case. Give it again after a resume.
- The same name replaces the earlier value.

## What it does not do

The agent can read the file, as it runs as you. The value stays out of the conversation only while
the agent keeps it out: an agent that prints the file puts it in its own output, which is saved like
any other. Prefer keys that are limited in what they can do, and change one that was printed.

Only a session's chat box and the New task box have `/secret`. In a comment on a task, or a reply to
another agent's question, it is ordinary text.

For the key or subscription an agent itself runs on, use
[credentials](agents-and-credentials.md#your-credentials) instead.
