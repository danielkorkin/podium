# Live previews

A live preview shows a task's running app inside Podium. The parts are being added one at a
time; this page covers finding the app's port.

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
