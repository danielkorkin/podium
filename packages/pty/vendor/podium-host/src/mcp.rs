//! `podium-host mcp`: stands in for one MCP command server and starts it on first use.
//!
//! An agent starts every configured server with its session, only to ask what tools it has. This
//! answers that from what an earlier session was told, and starts the command when the agent
//! first asks for anything else. It stays a stdio server to the agent, a child of the agent, in
//! its folder and environment, so nothing depends on the daemon and no secret is stored.
//!
//! With nothing saved the command starts at once and its answers are saved on the way through;
//! if the agent then does not use it, it is stopped again. Messages pass through byte for byte.
//!
//! Two protocol generations: `initialize` (replayed to a server started later), and the stateless
//! 2026-07-28 one, whose `server/discover` some agents send first to every server.

use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::ffi::OsString;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio, exit};
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use serde_json::{Map, Value, json};

/// A saved answer older than this is not used: the session starts the server and saves anew.
const FRESH: Duration = Duration::from_secs(24 * 3600);
const PRUNE: Duration = Duration::from_secs(7 * 24 * 3600);
/// After its stdin closes a server has this long to exit, then `TERM_GRACE` after SIGTERM.
const EOF_GRACE: Duration = Duration::from_millis(500);
const TERM_GRACE: Duration = Duration::from_secs(2);

const INIT_ID: &str = "podium-mcp-init";
const REFRESH_ID: &str = "podium-mcp-refresh:";
const SUBSCRIPTION_ID: &str = "io.modelcontextprotocol/subscriptionId";
const DISCOVER: &str = "server/discover";
const LISTS: [&str; 4] = [
    "tools/list",
    "prompts/list",
    "resources/list",
    "resources/templates/list",
];

#[derive(Debug, PartialEq, Eq)]
pub struct Opts {
    /// The folder of saved answers.
    pub catalog: PathBuf,
    /// Names the server and its configuration.
    pub key: OsString,
    /// How long a server nobody used keeps running after it was asked for its lists.
    pub unused: Duration,
    pub command: Vec<OsString>,
}

enum Event {
    Client(Vec<u8>),
    ClientEnd,
    Server(u32, Vec<u8>),
    ServerEnd(u32),
}

/// The running server, for the signal handler: 0 for none.
static CHILD: AtomicI32 = AtomicI32::new(0);

extern "C" fn pass_signal(signal: libc::c_int) {
    let pid = CHILD.load(Ordering::SeqCst);
    // SAFETY: kill and _exit are async-signal-safe; pid is our own child, or 0 for none.
    unsafe {
        if pid > 0 {
            libc::kill(pid, signal);
        }
        libc::_exit(128 + signal);
    }
}

struct Server {
    child: Child,
    stdin: ChildStdin,
    generation: u32,
    /// Its handshake is done, so messages may go to it.
    ready: bool,
    /// The agent asked it for more than its lists.
    used: bool,
}

/// A request the agent, or this program, waits on.
struct Pending {
    id: Value,
    /// Where its answer is saved, for one that is.
    key: Option<String>,
}

struct Subscription {
    message: Value,
    /// Acknowledged here, so the server's own acknowledgement is dropped.
    acknowledged: bool,
}

struct Proxy {
    opts: Opts,
    events: Sender<Event>,
    /// The file of saved answers, known from the agent's first message.
    file: Option<PathBuf>,
    greeting_seen: bool,
    /// The agent has the server's handshake; until then a server's exit is this program's.
    greeted: bool,
    answers: Map<String, Value>,
    init: Option<Value>,
    /// The lists the agent asked for in this session, to ask a server started later again.
    asked: HashMap<String, Value>,
    subscriptions: Vec<Subscription>,
    server: Option<Server>,
    generation: u32,
    queue: Vec<Vec<u8>>,
    pending: HashMap<String, Pending>,
}

pub fn run(opts: Opts) -> ! {
    for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        // SAFETY: the handler only calls async-signal-safe functions.
        unsafe { libc::signal(signal, pass_signal as *const () as libc::sighandler_t) };
    }
    let (events, inbox) = channel();
    let client = events.clone();
    thread::spawn(move || {
        read_lines(io::stdin(), |line| client.send(Event::Client(line)).is_ok());
        let _ = client.send(Event::ClientEnd);
    });
    Proxy {
        opts,
        events,
        file: None,
        greeting_seen: false,
        greeted: false,
        answers: Map::new(),
        init: None,
        asked: HashMap::new(),
        subscriptions: Vec::new(),
        server: None,
        generation: 0,
        queue: Vec::new(),
        pending: HashMap::new(),
    }
    .serve(inbox)
}

fn read_lines(from: impl Read, mut each: impl FnMut(Vec<u8>) -> bool) {
    let mut reader = BufReader::new(from);
    loop {
        let mut line = Vec::new();
        match reader.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
        while matches!(line.last(), Some(b'\n' | b'\r')) {
            line.pop();
        }
        if !line.is_empty() && !each(line) {
            return;
        }
    }
}

impl Proxy {
    fn serve(mut self, inbox: Receiver<Event>) -> ! {
        loop {
            let event = if self.may_stop() {
                match inbox.recv_timeout(self.opts.unused) {
                    Err(RecvTimeoutError::Timeout) => {
                        self.stop();
                        continue;
                    }
                    other => other.ok(),
                }
            } else {
                inbox.recv().ok()
            };
            match event {
                Some(Event::Client(line)) => self.on_client(line),
                Some(Event::Server(generation, line)) if self.is_current(generation) => {
                    self.on_server(line)
                }
                Some(Event::ServerEnd(generation)) if self.is_current(generation) => {
                    self.server_ended()
                }
                Some(Event::Server(..) | Event::ServerEnd(_)) => {}
                Some(Event::ClientEnd) | None => self.leave(0),
            }
        }
    }

    fn is_current(&self, generation: u32) -> bool {
        self.server
            .as_ref()
            .is_some_and(|server| server.generation == generation)
    }

    /// Only a server that did nothing but list itself is stopped: it holds no state yet.
    fn may_stop(&self) -> bool {
        self.pending.is_empty()
            && self.greeted
            && self.savable()
            && self
                .server
                .as_ref()
                .is_some_and(|server| server.ready && !server.used)
    }

    // ---- the agent's side ----

    fn on_client(&mut self, line: Vec<u8>) {
        let Ok(message) = serde_json::from_slice::<Value>(&line) else {
            return self.deliver(line);
        };
        if !self.greeting_seen {
            self.greeting_seen = true;
            let file = self.opts.catalog.join(file_name(&self.opts.key, &message));
            self.answers = load(&file);
            self.file = Some(file);
        }
        let Some(method) = message.get("method").and_then(Value::as_str) else {
            // A batch needs the server; an answer to one of its requests needs it running.
            if message.is_array() {
                self.deliver(line);
            } else if self.server.is_some() {
                self.send(line);
            }
            return;
        };
        let Some(id) = message.get("id").cloned() else {
            return self.notification(line, &message);
        };
        if method == "subscriptions/listen" {
            return self.subscribe(line, message);
        }
        if method == "ping" && self.server.is_none() {
            return say(&json!({ "jsonrpc": "2.0", "id": id, "result": {} }));
        }
        let handshake = method == "initialize" || method == DISCOVER;
        let list = LISTS.contains(&method);
        if !handshake && !list {
            self.pending
                .insert(id.to_string(), Pending { id, key: None });
            return self.deliver(line);
        }
        let key = answer_key(&message);
        if self.server.is_none()
            && let Some(answer) = self.answer(&key, method)
        {
            self.greeted |= handshake && answer.get("result").is_some();
            say(&reply(id, answer));
        } else {
            let paged = message.pointer("/params/cursor").is_some();
            let key_kept = (!paged).then(|| key.clone());
            self.pending
                .insert(id.to_string(), Pending { id, key: key_kept });
            // The first `initialize` is its own handshake; any other request replays it.
            if self.ensure_server(method == "initialize") {
                self.send(line);
            }
        }
        if method == "initialize" {
            self.init = Some(message);
        } else if list {
            self.asked.insert(key, message);
        }
    }

    /// The saved answer to a handshake or list request.
    fn answer(&self, key: &str, method: &str) -> Option<Value> {
        let mut answer = match self.answers.get(key) {
            Some(answer) => answer.clone(),
            // The server never answered the probe, and the agent went on without.
            None if method == DISCOVER
                && self.answers.keys().any(|key| key.starts_with("initialize")) =>
            {
                json!({ "error": { "code": -32601, "message": "Method not found" } })
            }
            None => return None,
        };
        // True of this program: it says so when a started server's tools are not the saved ones.
        if let Some(tools) = answer
            .pointer_mut("/result/capabilities/tools")
            .and_then(Value::as_object_mut)
        {
            tools.insert("listChanged".into(), true.into());
        }
        Some(answer)
    }

    fn notification(&mut self, line: Vec<u8>, message: &Value) {
        let method = message["method"].as_str().unwrap_or_default();
        if method == "notifications/cancelled"
            && let Some(id) = message.pointer("/params/requestId")
        {
            self.subscriptions.retain(|sub| sub.message["id"] != *id);
        }
        // With no server there is nobody to tell: it asks for what it needs when it starts, and
        // `initialized` is sent with the replayed handshake.
        if self.server.is_some() {
            self.send(line);
        }
    }

    fn subscribe(&mut self, line: Vec<u8>, message: Value) {
        let acknowledged = self.server.is_none();
        if acknowledged {
            say(&json!({
                "jsonrpc": "2.0",
                "method": "notifications/subscriptions/acknowledged",
                "params": {
                    "notifications": message.pointer("/params/notifications").cloned().unwrap_or(json!({})),
                    "_meta": { SUBSCRIPTION_ID: message["id"] },
                },
            }));
        } else {
            self.send(line);
        }
        self.subscriptions.push(Subscription {
            message,
            acknowledged,
        });
    }

    /// Send something only the server can answer, starting it if needed.
    fn deliver(&mut self, line: Vec<u8>) {
        if !self.ensure_server(false) {
            return;
        }
        if let Some(server) = &mut self.server {
            server.used = true;
        }
        self.send(line);
    }

    // ---- the server's side ----

    /// Start the server unless it runs. False when it cannot start; its callers were told.
    fn ensure_server(&mut self, handshake_follows: bool) -> bool {
        if self.server.is_some() {
            return true;
        }
        let started = Command::new(&self.opts.command[0])
            .args(&self.opts.command[1..])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn();
        let mut child = match started {
            Ok(child) => child,
            Err(error) => {
                let program = self.opts.command[0].to_string_lossy();
                let why = format!("the MCP server could not start: {program}: {error}");
                if !self.greeted {
                    crate::die(format_args!("{why}"));
                }
                self.forget();
                self.fail_pending(&why);
                return false;
            }
        };
        CHILD.store(child.id() as i32, Ordering::SeqCst);
        self.generation += 1;
        let generation = self.generation;
        let stdin = child.stdin.take().expect("piped");
        let stdout = child.stdout.take().expect("piped");
        let events = self.events.clone();
        thread::spawn(move || {
            read_lines(stdout, |line| {
                events.send(Event::Server(generation, line)).is_ok()
            });
            let _ = events.send(Event::ServerEnd(generation));
        });
        let replay = if handshake_follows {
            None
        } else {
            self.init.clone()
        };
        self.server = Some(Server {
            child,
            stdin,
            generation,
            ready: replay.is_none(),
            used: false,
        });
        if let Some(mut init) = replay {
            init["id"] = INIT_ID.into();
            self.write(init.to_string().as_bytes());
        } else if self.greeted {
            self.settled();
        }
        true
    }

    fn on_server(&mut self, line: Vec<u8>) {
        let Ok(message) = serde_json::from_slice::<Value>(&line) else {
            return say_line(&line);
        };
        if let Some(method) = message.get("method") {
            let subscription = message
                .pointer("/params/_meta")
                .and_then(|meta| meta.get(SUBSCRIPTION_ID));
            let twice = method == "notifications/subscriptions/acknowledged"
                && self
                    .subscriptions
                    .iter()
                    .any(|sub| sub.acknowledged && Some(&sub.message["id"]) == subscription);
            if !twice {
                say_line(&line);
            }
            return;
        }
        let id = message.get("id").cloned().unwrap_or_default();
        if id == INIT_ID {
            return self.replayed(&message);
        }
        if let Some(key) = id.as_str().and_then(|id| id.strip_prefix(REFRESH_ID)) {
            let key = key.to_owned();
            self.pending.remove(&id.to_string());
            if self.record(&key, &message) {
                self.tell_changed(&key);
            }
            return;
        }
        if let Some(Pending { key: Some(key), .. }) = self.pending.remove(&id.to_string()) {
            self.greeted |= message.get("result").is_some();
            self.record(&key, &message);
        }
        say_line(&line);
    }

    /// The server answered the replayed `initialize`.
    fn replayed(&mut self, message: &Value) {
        if message.get("result").is_none() {
            let why = message.pointer("/error/message").and_then(Value::as_str);
            let why = format!(
                "the MCP server refused to start: {}",
                why.unwrap_or("no reason given")
            );
            self.forget();
            self.stop();
            return self.fail_pending(&why);
        }
        if let Some(key) = self.init.as_ref().map(answer_key) {
            self.record(&key, message);
        }
        self.write(br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);
        if let Some(server) = &mut self.server {
            server.ready = true;
        }
        self.settled();
        for line in std::mem::take(&mut self.queue) {
            self.write(&line);
        }
    }

    /// A server started after the agent got saved answers: it takes the agent's subscriptions, and
    /// is asked for the lists again in case they changed.
    fn settled(&mut self) {
        let subscriptions: Vec<String> = self
            .subscriptions
            .iter()
            .map(|sub| sub.message.to_string())
            .collect();
        for message in subscriptions {
            self.write(message.as_bytes());
        }
        for (key, mut message) in self.asked.clone() {
            let id = Value::from(format!("{REFRESH_ID}{key}"));
            message["id"] = id.clone();
            if let Some(meta) = message
                .pointer_mut("/params/_meta")
                .and_then(Value::as_object_mut)
            {
                meta.remove("progressToken");
            }
            self.pending
                .insert(id.to_string(), Pending { id, key: None });
            self.write(message.to_string().as_bytes());
        }
    }

    fn tell_changed(&self, key: &str) {
        let list = key.split('/').next().unwrap_or_default();
        let method = format!("notifications/{list}/list_changed");
        if self.init.is_some() {
            return say(&json!({ "jsonrpc": "2.0", "method": method }));
        }
        let field = format!("/params/notifications/{list}ListChanged");
        for sub in &self.subscriptions {
            if sub.message.pointer(&field) == Some(&Value::Bool(true)) {
                say(&json!({
                    "jsonrpc": "2.0",
                    "method": method,
                    "params": { "_meta": { SUBSCRIPTION_ID: sub.message["id"] } },
                }));
            }
        }
    }

    fn server_ended(&mut self) {
        let Some(server) = self.server.take() else {
            return;
        };
        let ready = server.ready;
        let status = finish(server);
        if !self.greeted {
            exit(status.map_or(1, |status| {
                status.code().unwrap_or(128 + status.signal().unwrap_or(0))
            }));
        }
        if !ready {
            self.forget();
        }
        let how = status.map_or_else(|| "unknown status".into(), |status| status.to_string());
        self.fail_pending(&format!("the MCP server stopped ({how})"));
    }

    /// Answer every waiting request with an error. The next one starts the server again.
    fn fail_pending(&mut self, why: &str) {
        self.queue.clear();
        for (_, Pending { id, .. }) in self.pending.drain() {
            if !id.as_str().is_some_and(|id| id.starts_with(REFRESH_ID)) {
                say(
                    &json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": why } }),
                );
            }
        }
    }

    fn send(&mut self, line: Vec<u8>) {
        if self.server.as_ref().is_some_and(|server| server.ready) {
            self.write(&line);
        } else {
            self.queue.push(line);
        }
    }

    /// A failed write needs no answer here: the server's end is on its way.
    fn write(&mut self, line: &[u8]) {
        if let Some(server) = &mut self.server {
            let _ = server.stdin.write_all(&[line, b"\n"].concat());
        }
    }

    fn stop(&mut self) {
        if let Some(server) = self.server.take() {
            thread::spawn(move || finish(server));
        }
    }

    fn leave(mut self, code: i32) -> ! {
        if let Some(server) = self.server.take() {
            finish(server);
        }
        exit(code)
    }

    // ---- the saved answers ----

    /// Keep an answer for later sessions. True when it replaced a different one.
    fn record(&mut self, key: &str, message: &Value) -> bool {
        let method = key.split(' ').next().unwrap_or_default();
        let kept = if let Some(result) = message.get("result") {
            if result.get("nextCursor").is_some_and(|next| !next.is_null()) {
                // A cursor belongs to the process that gave it, so this list cannot be saved.
                self.forget();
                self.file = None;
                return false;
            }
            json!({ "result": result })
        } else {
            let error = message.get("error").cloned().unwrap_or_default();
            // "No such method" is an answer; any other failure may pass.
            if method != DISCOVER && error["code"] != -32601 {
                return false;
            }
            json!({ "error": error })
        };
        let changed = self.answers.get(key).is_some_and(|before| *before != kept);
        self.answers.insert(key.to_owned(), kept);
        if self.savable() {
            if let Some(file) = &self.file {
                // Without the file the next session starts the server, as it would have anyway.
                let _ = save(file, &self.answers);
            }
        } else if method == "tools/list" {
            self.forget();
        }
        changed
    }

    /// A server with no tools is never called, so a saved empty list could never be corrected.
    fn savable(&self) -> bool {
        self.file.is_some()
            && self.answers.iter().any(|(key, answer)| {
                key.starts_with("tools/list")
                    && answer
                        .pointer("/result/tools")
                        .and_then(Value::as_array)
                        .is_some_and(|tools| !tools.is_empty())
            })
    }

    fn forget(&self) {
        if let Some(file) = &self.file {
            let _ = fs::remove_file(file);
        }
    }
}

/// Close a server's stdin and see it out: a request to stop, then SIGTERM, then SIGKILL.
fn finish(server: Server) -> Option<ExitStatus> {
    let Server {
        mut child, stdin, ..
    } = server;
    drop(stdin);
    let pid = child.id() as i32;
    let mut status = wait(&mut child, EOF_GRACE);
    if status.is_none() {
        // SAFETY: our own child, not reaped yet.
        unsafe { libc::kill(pid, libc::SIGTERM) };
        status = wait(&mut child, TERM_GRACE);
    }
    if status.is_none() {
        let _ = child.kill();
        status = child.wait().ok();
    }
    let _ = CHILD.compare_exchange(pid, 0, Ordering::SeqCst, Ordering::SeqCst);
    status
}

fn wait(child: &mut Child, longest: Duration) -> Option<ExitStatus> {
    let end = Instant::now() + longest;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) if Instant::now() < end => thread::sleep(Duration::from_millis(10)),
            _ => return None,
        }
    }
}

fn say(message: &Value) {
    say_line(message.to_string().as_bytes());
}

fn say_line(line: &[u8]) {
    let mut out = io::stdout().lock();
    // An agent that stopped reading is gone; its end of stdin says so too.
    let _ = out
        .write_all(&[line, b"\n"].concat())
        .and_then(|()| out.flush());
}

fn reply(id: Value, answer: Value) -> Value {
    let mut message = json!({ "jsonrpc": "2.0", "id": id });
    if let (Value::Object(message), Value::Object(answer)) = (&mut message, answer) {
        message.extend(answer);
    }
    message
}

/// `<method> <params>`, without the request's own metadata.
fn answer_key(message: &Value) -> String {
    let mut params = message.get("params").cloned().unwrap_or(json!({}));
    if let Some(params) = params.as_object_mut() {
        params.shift_remove("_meta");
    }
    format!(
        "{} {params}",
        message["method"].as_str().unwrap_or_default()
    )
}

/// One file per server configuration, project and agent: the agent's first message names its
/// version and what it can do, which a server may answer differently.
fn file_name(key: &OsString, first: &Value) -> String {
    let mut hash = DefaultHasher::new();
    let cwd = std::env::current_dir().unwrap_or_default();
    project(&cwd).hash(&mut hash);
    first["method"].to_string().hash(&mut hash);
    first["params"].to_string().hash(&mut hash);
    format!("{}-{:016x}.json", key.to_string_lossy(), hash.finish())
}

/// The repository a folder is in, the same for all its worktrees; else the folder.
fn project(cwd: &Path) -> PathBuf {
    for dir in cwd.ancestors() {
        let git = dir.join(".git");
        if git.is_dir() {
            return fs::canonicalize(&git).unwrap_or(git);
        }
        if let Ok(link) = fs::read_to_string(&git) {
            let own = dir.join(link.trim().trim_start_matches("gitdir:").trim());
            let common = fs::read_to_string(own.join("commondir"))
                .map_or_else(|_| own.clone(), |common| own.join(common.trim()));
            return fs::canonicalize(&common).unwrap_or(common);
        }
    }
    cwd.to_owned()
}

fn age(path: &Path) -> Option<Duration> {
    let modified = fs::metadata(path).ok()?.modified().ok()?;
    SystemTime::now().duration_since(modified).ok()
}

fn load(file: &Path) -> Map<String, Value> {
    if !age(file).is_some_and(|age| age < FRESH) {
        return Map::new();
    }
    fs::read(file)
        .ok()
        .and_then(|text| serde_json::from_slice(&text).ok())
        .unwrap_or_default()
}

fn save(file: &Path, answers: &Map<String, Value>) -> io::Result<()> {
    let dir = file.parent().unwrap_or(Path::new("."));
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)?;
    let draft = file.with_extension(format!("{}.tmp", std::process::id()));
    fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&draft)?
        .write_all(serde_json::to_string(answers)?.as_bytes())?;
    fs::rename(&draft, file)?;
    for entry in fs::read_dir(dir)?.flatten() {
        if age(&entry.path()).is_some_and(|age| age > PRUNE) {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}
