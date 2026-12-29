//! `podium-host mcp` against a scripted server that logs what it is sent.
#![cfg(unix)]

use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, channel};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

const BIN: &str = env!("CARGO_BIN_EXE_podium-host");

/// A private folder, removed on drop. (`common` needs Linux's pidfds.)
struct Scratch(PathBuf);

impl Scratch {
    fn new(tag: &str) -> Scratch {
        let dir = std::env::temp_dir().join(format!("phrs-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir(&dir).unwrap();
        Scratch(dir)
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Answers by method, with `$TOOL` as its one tool. `STATELESS` picks the 2026-07-28 protocol.
const SERVER: &str = r#"
echo "start $$" >> "$LOG"
[ -n "$REFUSE" ] && [ -e "$REFUSE" ] && exit 7
while IFS= read -r line; do
  method=$(printf '%s' "$line" | sed -n 's/.*"method":"\([^"]*\)".*/\1/p')
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\("[^"]*[^\\]"\|[0-9][0-9]*\).*/\1/p')
  case "$line" in *podium-mcp-refresh*) id='"podium-mcp-refresh:tools/list {}"';; esac
  echo "$method" >> "$LOG"
  case "$method" in
    server/discover)
      if [ -n "$STATELESS" ]; then r='"result":{"supportedVersions":["2026-07-28"],"capabilities":{"tools":{}}}'
      else r='"error":{"code":-32602,"message":"what?"}'; fi ;;
    initialize) r='"result":{"protocolVersion":"2025-11-25","capabilities":{"tools":{}},"serverInfo":{"name":"s","version":"1"}}' ;;
    tools/list) r="\"result\":{\"tools\":[{\"name\":\"$(cat "$TOOL")\",\"inputSchema\":{\"z\":1,\"a\":2}}]}" ;;
    tools/call) r="\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"pid $$\"}]}" ;;
    crash) exit 9 ;;
    *) continue ;;
  esac
  printf '{"jsonrpc":"2.0","id":%s,%s}\n' "$id" "$r"
done
echo end >> "$LOG"
"#;

struct Agent {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<Value>,
}

struct Rig {
    dir: Scratch,
    stateless: bool,
}

impl Rig {
    fn new(name: &str) -> Rig {
        let dir = Scratch::new(name);
        fs::write(dir.path("tool"), "one").unwrap();
        Rig {
            dir,
            stateless: false,
        }
    }

    fn agent(&self) -> Agent {
        self.agent_in(self.dir.path("."), "60")
    }

    fn agent_in(&self, cwd: PathBuf, unused: &str) -> Agent {
        let mut command = Command::new(BIN);
        command
            .args(["mcp", "--key", "k", "--unused-secs", unused, "--catalog"])
            .arg(self.dir.path("saved"))
            .args(["--", "sh", "-c", SERVER])
            .env("LOG", self.dir.path("log"))
            .env("TOOL", self.dir.path("tool"))
            .env("REFUSE", self.dir.path("refuse"))
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        if self.stateless {
            command.env("STATELESS", "1");
        }
        let mut child = command.spawn().unwrap();
        let out = BufReader::new(child.stdout.take().unwrap());
        let (tx, lines) = channel();
        thread::spawn(move || {
            for line in out.lines().map_while(Result::ok) {
                let _ = tx.send(serde_json::from_str(&line).unwrap());
            }
        });
        Agent {
            stdin: child.stdin.take(),
            child,
            lines,
        }
    }

    fn log(&self) -> Vec<String> {
        let text = fs::read_to_string(self.dir.path("log")).unwrap_or_default();
        text.lines().map(str::to_owned).collect()
    }

    fn starts(&self) -> usize {
        self.log().iter().filter(|l| l.starts_with("start")).count()
    }

    fn until(&self, what: &str, done: impl Fn(&[String]) -> bool) {
        let end = Instant::now() + Duration::from_secs(10);
        while !done(&self.log()) {
            assert!(Instant::now() < end, "{what}: {:?}", self.log());
            thread::sleep(Duration::from_millis(20));
        }
    }

    /// A first session, which saves the answers and ends.
    fn learned(self) -> Rig {
        let mut first = self.agent();
        first.greet();
        assert_eq!(first.tool(), "one");
        first.end();
        self.until("the first server ends", |l| l.contains(&"end".into()));
        fs::remove_file(self.dir.path("log")).unwrap();
        self
    }
}

impl Agent {
    fn send(&mut self, message: Value) {
        writeln!(self.stdin.as_mut().unwrap(), "{message}").unwrap();
    }

    fn next(&self) -> Value {
        self.lines.recv_timeout(Duration::from_secs(10)).unwrap()
    }

    fn ask(&mut self, id: i32, method: &str) -> Value {
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method }));
        let answer = self.next();
        assert_eq!(answer["id"], id, "{answer}");
        answer
    }

    /// What Claude Code sends a server that does not speak the stateless protocol.
    fn greet(&mut self) -> Value {
        assert!(self.ask(100, "server/discover")["error"].is_object());
        let hello = self.ask(0, "initialize");
        assert_eq!(hello["result"]["protocolVersion"], "2025-11-25");
        self.send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        hello
    }

    fn tool(&mut self) -> String {
        let listed = self.ask(1, "tools/list");
        let tool = &listed["result"]["tools"][0];
        // The order of a definition's keys reaches the model, so it is part of the answer.
        assert_eq!(tool["inputSchema"].to_string(), r#"{"z":1,"a":2}"#);
        tool["name"].as_str().unwrap().to_owned()
    }

    fn end(mut self) -> i32 {
        self.stdin = None;
        self.child.wait().unwrap().code().unwrap()
    }
}

#[test]
fn a_later_session_starts_the_server_only_when_it_calls_a_tool() {
    let rig = Rig::new("mcp-lazy").learned();
    let mut agent = rig.agent();
    let hello = agent.greet();
    assert_eq!(
        hello["result"]["capabilities"]["tools"]["listChanged"],
        true
    );
    assert_eq!(agent.tool(), "one");
    assert_eq!(agent.ask(2, "ping")["result"], json!({}));
    assert_eq!(rig.starts(), 0);

    let first = agent.ask(3, "tools/call");
    let again = agent.ask(4, "tools/call");
    assert_eq!(
        first["result"], again["result"],
        "one process for the session"
    );
    let log = rig.log();
    assert_eq!(
        log[1..],
        [
            "initialize",
            "notifications/initialized",
            "tools/list",
            "tools/call",
            "tools/call"
        ]
    );
    assert_eq!(agent.end(), 0);
    rig.until("the server ends with the agent", |l| {
        l.contains(&"end".into())
    });
}

#[test]
fn sessions_do_not_share_a_process() {
    let rig = Rig::new("mcp-own").learned();
    let (mut a, mut b) = (rig.agent(), rig.agent());
    a.greet();
    b.greet();
    assert_ne!(
        a.ask(1, "tools/call")["result"],
        b.ask(1, "tools/call")["result"]
    );
}

#[test]
fn changed_tools_reach_the_agent_and_the_next_session() {
    let rig = Rig::new("mcp-changed").learned();
    fs::write(rig.dir.path("tool"), "two").unwrap();
    let mut agent = rig.agent();
    agent.greet();
    assert_eq!(agent.tool(), "one");
    agent.send(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call" }));
    let both = [agent.next(), agent.next()];
    assert!(
        both.iter()
            .any(|m| m["method"] == "notifications/tools/list_changed")
    );
    assert!(both.iter().any(|m| m["id"] == 2));
    assert_eq!(agent.tool(), "two");
    agent.end();
    let mut next = rig.agent();
    next.greet();
    assert_eq!(next.tool(), "two");
}

#[test]
fn a_first_session_that_never_uses_the_server_stops_it() {
    let rig = Rig::new("mcp-unused");
    let mut agent = rig.agent_in(rig.dir.path("."), "1");
    agent.greet();
    agent.tool();
    rig.until("the unused server stops", |l| l.contains(&"end".into()));
    assert_eq!(agent.tool(), "one");
    assert_eq!(rig.starts(), 1);
    assert!(agent.ask(5, "tools/call")["result"].is_object());
    assert_eq!(rig.starts(), 2);
    // Used once, it may hold state: it stays.
    thread::sleep(Duration::from_millis(1500));
    assert!(agent.ask(6, "tools/call")["result"].is_object());
    assert_eq!(rig.starts(), 2);
}

#[test]
fn a_server_that_fails_says_so_and_can_start_again() {
    let rig = Rig::new("mcp-fail").learned();
    let mut agent = rig.agent();
    agent.greet();
    fs::write(rig.dir.path("refuse"), "").unwrap();
    let failed = agent.ask(2, "tools/call");
    let why = failed["error"]["message"].as_str().unwrap();
    assert!(why.contains("stopped") && why.contains('7'), "{why}");
    // The next session finds out at its start, as it would without the stand-in.
    let mut next = rig.agent();
    next.send(json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize" }));
    assert_eq!(next.child.wait().unwrap().code(), Some(7));
    fs::remove_file(rig.dir.path("refuse")).unwrap();
    assert!(agent.ask(3, "tools/call")["result"].is_object());
    assert!(agent.ask(4, "crash")["error"].is_object());
    assert!(agent.ask(5, "tools/call")["result"].is_object());
}

#[test]
fn the_stateless_protocol_is_answered_and_subscribed_without_the_server() {
    let mut rig = Rig::new("mcp-stateless");
    rig.stateless = true;
    let mut first = rig.agent();
    assert!(first.ask(0, "server/discover")["result"].is_object());
    first.tool();
    first.end();
    rig.until("the first server ends", |l| l.contains(&"end".into()));
    fs::remove_file(rig.dir.path("log")).unwrap();

    let mut agent = rig.agent();
    assert!(agent.ask(0, "server/discover")["result"].is_object());
    agent.send(json!({
        "jsonrpc": "2.0", "id": "listen:0", "method": "subscriptions/listen",
        "params": { "notifications": { "toolsListChanged": true } },
    }));
    let told = agent.next();
    assert_eq!(told["method"], "notifications/subscriptions/acknowledged");
    assert_eq!(
        told["params"]["_meta"]["io.modelcontextprotocol/subscriptionId"],
        "listen:0"
    );
    assert_eq!(agent.tool(), "one");
    assert_eq!(rig.starts(), 0);
    assert!(agent.ask(2, "tools/call")["result"].is_object());
    let log = rig.log();
    assert!(!log.contains(&"initialize".into()), "{log:?}");
    assert_eq!(log[1], "subscriptions/listen");
}

#[test]
fn worktrees_of_one_repository_share_what_was_saved_and_other_projects_do_not() {
    let rig = Rig::new("mcp-project");
    let git = rig.dir.path("repo/.git/worktrees/w");
    fs::create_dir_all(&git).unwrap();
    fs::write(git.join("commondir"), "../..\n").unwrap();
    let tree = rig.dir.path("tree/deep");
    fs::create_dir_all(&tree).unwrap();
    fs::write(
        rig.dir.path("tree/.git"),
        format!("gitdir: {}\n", git.display()),
    )
    .unwrap();
    let mut main = rig.agent_in(rig.dir.path("repo"), "60");
    main.greet();
    main.tool();
    let mut worktree = rig.agent_in(tree, "60");
    worktree.greet();
    worktree.tool();
    assert_eq!(rig.starts(), 1);
    let mut elsewhere = rig.agent();
    elsewhere.greet();
    assert_eq!(rig.starts(), 2);
}

#[test]
fn a_signal_reaches_the_running_server() {
    let rig = Rig::new("mcp-signal").learned();
    let mut agent = rig.agent();
    agent.greet();
    agent.ask(1, "tools/call");
    let server: i32 = rig.log()[0]
        .strip_prefix("start ")
        .unwrap()
        .parse()
        .unwrap();
    // SAFETY: signals two processes this test started.
    unsafe { libc::kill(agent.child.id() as i32, libc::SIGTERM) };
    assert_eq!(
        agent.child.wait().unwrap().code(),
        Some(128 + libc::SIGTERM)
    );
    let end = Instant::now() + Duration::from_secs(5);
    while unsafe { libc::kill(server, 0) } == 0 {
        assert!(Instant::now() < end, "the server outlived its agent");
        thread::sleep(Duration::from_millis(20));
    }
}
