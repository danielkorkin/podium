# Giving an agent a secret from the chat box

Type `/secret` in a session's chat box to hand its agent a password, token or key without putting
it in the conversation. Give it a name and the value, then finish your message and send it. The
message says where the value is, for example:

> Secret STRIPE_KEY is in the file `…/secrets/STRIPE_KEY`. Read it from there when a command needs
> it, and never print it.

Anything typed or pasted after `/secret ` goes to the masked field, not to the message.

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

`/secret` is in the web and desktop apps, in a session that exists. The phone app and the box that
starts a new task do not have it: there, `/secret …` is sent as ordinary text.
