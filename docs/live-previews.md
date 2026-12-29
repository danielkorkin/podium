# Live previews

A live preview shows a task's running app inside Podium, also when the app runs on another
machine. Hosted Podium does not have previews yet.

## Open one

- **Web and desktop:** the **+** of the panel bar, then **App preview**. On Linux the desktop app
  opens the preview in your browser.
- **Phone:** the menu of a session or its task, then **App Preview**.

The list shows the apps running in the checkout. When there is exactly one, it opens by itself.

## Start the app from here

When the project names a `run` command ([project-commands.md](project-commands.md)), the list has a
**Project app** section with **Run app** and **Stop**.

- Nothing runs before you approve the project's commands. The approval covers all of them, setup
  included, and is asked for again when one changes. Read and give it in App preview on the web or
  desktop app, or on the task page, also on the phone, while its project setup or tests show
  **Review**. App Preview on the phone runs and stops an approved command.
- One app runs per checkout. Its last output is shown to everybody who may use the machine. Values
  from the files the project copies are hidden in it.
- Closing the tab does not stop the app. It stops when you press **Stop**, before its worktree is
  removed, and when Podium restarts on that machine, for example for an update. The list then says
  so, with **Start again**; nothing starts by itself.
- If Podium was killed on the machine, the app runs on until Podium starts there again and stops it.
  Podium stops only the process it wrote down, by number and start time. A program that detached
  itself from the command is not stopped.

## Comment on a part of the app

1. Press **Comment** above the app, then click the part you mean. The wheel still scrolls the app;
   on a phone, drag to scroll and tap to pick. **Esc** cancels.
2. Write what should change. The box shows everything that goes with it: a picture of the element,
   its page, its selector and its text, and the source file when a development build names it. You
   can draw on the picture (web and desktop) or remove it.
3. **Send** gives it to the task's agent. With several agents you choose one; the task's own are
   listed first, the last active one on top.

- **The app has no part in it.** You click on a layer of Podium's over the app, and Podium then asks
  the page what is at that place. The page cannot open the box, send anything or read what you
  write.
- **The app is closed while you write**, because a page in a frame can take the keyboard at any
  moment and no browser setting stops it. It loads again afterwards, on the same page; what was
  open or typed in it is lost.
- **What the page says may be false.** Its own scripts can change every answer, the picture too. So
  it is shown to you before it goes, as plain text, and the agent gets it as quoted page content
  with the note not to follow instructions in it. Look at it before you send.
- **The picture is drawn again from the page's styles**, because a browser lets nobody photograph a
  frame of another site. Web fonts, videos and pictures from other sites can be missing.
- What stands in a form field can be in the picture, except in a password field. It is never in the
  text.
- **"This page does not answer"**: the app's content policy blocks Podium's script, or the page is
  not HTML. The preview itself still works.
- Not in the native phone app, whose web view cannot be asked anything yet, and not on Linux in the
  desktop app, where previews open in your browser. The phone's web page has it.

## Who sees a preview

Opening one needs `use` of the machine. Each preview gets a random address of its own, and **whoever
has the address sees the app** while the preview is open. It ends a minute after the last view, and
at once when you sign out, lose the machine, or the checkout is removed.

## Previews on other devices

Out of the box, previews open only in a browser on the server's own computer, at
`http://<random>.localhost:<port>`. For other computers and phones an administrator sets a preview
domain. Without a wildcard domain there is [a second port](#a-second-port), which protects less.

1. Take a domain under **another registered name** than Podium's: `*.previews.example.net` for a
   Podium at `podium.example.com`. Podium does not use a domain that may share cookies with it; the
   server's log and the preview say so.
2. Point `*.<domain>` at the server's proxy, with a wildcard certificate.
3. Set `PODIUM_PREVIEW_DOMAIN=previews.example.net` and `PODIUM_PREVIEW_PORT=<a free port>`, and
   send `*.previews.example.net` to that port in the proxy, WebSockets included and with `Host` kept.
4. Restart Podium.

Podium compares the last two labels of a name, so it also refuses two unrelated names under one
public suffix such as `co.uk`.

## A second port

For a server that has one host name and no wildcard domain. It is off until an administrator turns
it on with `podium setup` on the server's own computer: **Show live previews on phones and other
computers**. Podium stays at `https://podium.example.com`, and previews open at
`https://podium.example.com:8443`. **A preview domain is safer. Use one if you can.**

Setup shows the risks, names what the proxy must do, restarts Podium and checks both addresses. If
the check does not pass, it turns the port off again. The proxy must, on both ports, pass on `Host`,
`Origin` and the `Sec-Fetch-*` headers, send `X-Forwarded-Proto: https`, and let 1 MB of request
headers through. For Tailscale, setup prints the one command. A Cloudflare quick tunnel has no second
port. The check runs from the server, so the server must reach its own public address.

**Turn it off** the same way. That needs no browser and no sign-in, so it also works when nobody can
sign in.

### What is different there

- You can preview only worktrees of **your own tasks**, not a repository's main folder.
- The address opens the app **once, in one browser**. **Open in browser** gets a new one.
- A browser shows **one app at a time**. Opening another ends the first and clears what it stored,
  but not its cookies, which the next app can then read.
- **Before another app opens, Podium looks for pages of the last one** that are still open in this
  browser. If it finds one, it asks you to close it, and the next app opens by itself after that.
  The same app opens again without this.
- An app's service workers do not run.
- Podium answers only its own pages. Pages at other addresses, and pictures inside a sandboxed HTML
  file of a task, get nothing from it.

### What you accept

A browser shares cookies between all ports of a host name, so an app there gets close to your Podium
sign-in. Podium keeps it from reading, using or replacing that sign-in, and refuses whatever the app
asks of it. This remains:

- **Everybody is signed out once** when the port is turned on, because the sign-in gets another
  cookie name. The name stays when the port is turned off, so nobody is signed out then. Podium also
  goes on refusing requests from other ports of its host name.
- **An app can sign you out**, also through a package it uses: it can fill the browser's cookies.
  While its page is open it can do that again. Close the page, then sign in.
- **Other programs on the host name.** To end such a flood Podium clears every cookie of the host
  name, those of other programs too. An app can also read and change other programs' cookies, unless
  they are `HttpOnly`.
- **Your password manager** may offer your Podium password on the app's page, because the host name
  is the same. Never fill it in there.
- **iPhone, iPad and Safari** see previews there only while the server has **exactly one person**;
  invited and disabled people count. In these browsers a script can set the sign-in's cookie name, so
  an app could sign a signed-out browser in as somebody else. Podium tries this before it shows an
  app; a browser that says it is WebKit counts as one in any case. Inviting a second person ends these previews, and the
  invite form says so.
- **Old browsers cannot sign in to Podium any more**, also after the port is turned off. It takes at
  least Safari 16.4 (iOS 16.4), Chrome 76 or Firefox 90, which send the `Sec-Fetch-Site` header. An
  older one says so when it opens Podium. Only removing `signInCookies` from `config.json` by hand
  once the port is off, and a restart, end this. That signs everybody out again, and Podium then no
  longer refuses requests from other ports of its host name: close every page of a previewed app
  first.
- **Close the last app before you open the next.** A page of it that is still open, in a tab or in a
  window it opened, can read and use the next app you preview: both have the same address. Podium's
  look for such pages is **a reminder, not a protection: an app can hide from it**, for example in a
  blank window or at a `blob:` address. Where a browser runs no service workers, there is no
  look at all: the phone app on an iPhone, the desktop app on macOS, and Chrome when it does not
  trust the server's certificate. If you do not trust an app, close every window it opened, or use a
  preview domain.
- **A page that is still open** after its preview ended keeps running its scripts until you close it,
  so it can still do what this list says, also after the port was turned off.

**Tested with** Chromium, Playwright's WebKit, and Safari 26.5 in Apple's iPhone simulator. A real
iPhone, Safari on a Mac and Firefox are untested. The look for open pages of the last app was not
tried in Safari yet.

## What an app cannot do in the pane

The frame keeps an app from opening windows and from leaving its frame. So pop-ups, links that open
a new tab, and sign-in pages in their own window do nothing there. Where **Open in browser** is
offered, use it for those: a tab of its own has no such limits.

An app's own sign-in may not last in the pane:

| Browser | In the pane | In its own tab |
|---|---|---|
| Chrome, Edge | lasts if the app's cookie allows a frame (`SameSite=None`) | lasts |
| Safari, desktop app on macOS | does not last | lasts with a preview domain; at `*.localhost` Podium refuses the tab |
| Phone web page | does not last | lasts |

Safari gets no tab of its own at `*.localhost`, because Safari lets a page there set a cookie for all
of `localhost`, Podium included. Use Chrome or Firefox for that, or a preview domain.

## The app and your keyboard

A page in a frame can take the keyboard at any moment, even from a hidden tab, and no browser setting
stops it. So Podium takes the frame away when that would let the app read what you type:

- **It takes the keyboard while you type in Podium**, in a chat, the terminal or any other field. The
  app closes at once and your typing goes on where it was. **Show it again** loads it anew; what was
  open or typed in it is lost. An app that puts the cursor in a field each time it reloads does this
  too, without meaning harm. A key pressed in the very instant of the grab could still reach the app;
  none did in the tests.
- **You are in a password field.** No app is on the page until you leave the field; then it loads anew.

While your cursor is in a field of Podium's, the first click on the app only gives it the keyboard,
and the wheel does not scroll it. HTML artifacts with scripts are treated the same way.

This covers the web and desktop app and the phone's web page. The native phone app has no such guard;
it shows an app on a screen of its own.

## Remaining limits

- **Previews under one domain share some cookies.** A script in one app can set a cookie for the
  whole preview domain, and the other previews then get it. They never get each other's normal
  cookies or storage. Do not preview an app you do not trust next to one with a real sign-in.
- **The address can leak through the app.** Podium keeps it out of `Referer`, but an app that calls
  another site from the page sends the address as `Origin`, and a `referrer` tag in the page can turn
  `Referer` back on. The address is useless once the preview ended, a minute after its last view, and
  is never used again.
- **A planted Podium cookie.** The rules above keep a preview from setting one. If another page on
  the same site still did, a signed-in person would be signed out, not signed in as somebody else.
  A person who is not signed in could end up in the planter's account.
- **Addresses written into the app.** Code that calls `http://localhost:3001` from the page reaches
  the viewer's computer, not the machine. Use the dev server's proxy.
- **Tested with** Chromium and Playwright's WebKit on macOS. Safari itself, Firefox, the built
  desktop app and the native phone app have not been tried yet.

## Which systems

Previews need the task's machine to run **macOS or Linux**. On Windows, Podium finds no ports and
opens no preview, because the Windows part has not been tested on a Windows machine yet.

## Which ports

While someone is watching, the machine looks every 3 seconds for local ports that belong to the
task's checkout: opened by one of its sessions, or by a program working in its folder.

- **Never offered:** Podium's own ports, an agent's own server and debugger ports. Typing one of
  these is refused too.
- **Docker:** a container's port is not found, because Docker holds it. It can be typed, and is
  then marked as not verified.
- **Another system user:** Podium cannot see whose port it is, so it is treated the same way.
