//! `Capicorte --mcp`: what the AI's program runs and talks to.
//!
//! It has no window. MCP comes in through the standard input, one message per
//! line, and the calls go on to the window of the app that is open.

use std::{
    fs,
    io::{self, BufRead, BufReader, ErrorKind, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    sync::mpsc,
    thread,
    time::Duration,
};

use serde_json::{json, Value};

use crate::folders::data_folder;

use super::{failure, read_message, write_message, Session, SESSION_FILE};

/// The page has the same list, see `src/mcp/tools.ts`.
const TOOLS: &str = include_str!("../../../src/mcp/tools.json");
const INSTRUCTIONS: &str = include_str!("../../../src/mcp/instructions.md");
const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const CLOSED: &str = "O Capicorte está fechado ou o controle por IA está desligado. \
    Peça para a pessoa abrir o Capicorte e ligar em Configurações > IA.";
const LOST: &str = "A conexão com o Capicorte caiu no meio do pedido. \
    Veja o projeto com get_project antes de repetir.";

pub(super) fn read_session() -> Option<Session> {
    let bytes = fs::read(data_folder()?.join(SESSION_FILE)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

struct Link {
    stream: TcpStream,
    reader: BufReader<TcpStream>,
}

impl Link {
    fn open(client: &str) -> Option<Self> {
        let session = read_session()?;
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, session.port));
        let stream = TcpStream::connect_timeout(&address, Duration::from_secs(3)).ok()?;
        stream.set_nodelay(true).ok()?;
        let mut reader = BufReader::new(stream.try_clone().ok()?);
        // On the one that reads: Windows keeps a limit for each copy
        let limit = Some(Duration::from_secs(5));
        reader.get_ref().set_read_timeout(limit).ok()?;
        write_message(&stream, &json!({ "token": session.token, "client": client })).ok()?;
        let welcome = read_message(&mut reader, 4096)?;
        reader.get_ref().set_read_timeout(None).ok()?;
        (welcome["ok"] == true).then_some(Self { stream, reader })
    }

    /// The app may have been closed since the last call.
    fn is_open(&self) -> bool {
        let peek = || {
            self.stream.set_nonblocking(true)?;
            let result = self.stream.peek(&mut [0]);
            self.stream.set_nonblocking(false)?;
            result
        };
        matches!(peek(), Err(error) if error.kind() == ErrorKind::WouldBlock)
    }

    fn call(&mut self, tool: &str, arguments: &Value) -> Option<Value> {
        write_message(&self.stream, &json!({ "tool": tool, "arguments": arguments })).ok()?;
        // Pictures make long answers
        read_message(&mut self.reader, 256 * 1024 * 1024)
    }
}

enum Job {
    Connect(String),
    Call { id: Value, tool: String, arguments: Value },
}

fn respond(id: Value, key: &str, value: Value) {
    let mut message = json!({ "jsonrpc": "2.0", "id": id });
    message[key] = value;
    let mut out = io::stdout().lock();
    // Without a reader the input ends too, and with it the program
    let _ = writeln!(out, "{message}").and_then(|()| out.flush());
}

/// Apart from the reading, so that pings are answered during a long call.
fn work(jobs: mpsc::Receiver<Job>) {
    let mut client = String::new();
    let mut link: Option<Link> = None;
    for job in jobs {
        if !link.as_ref().is_some_and(Link::is_open) {
            link = None;
        }
        match job {
            Job::Connect(name) => {
                client = name;
                link = Link::open(&client);
            }
            Job::Call {
                id,
                tool,
                arguments,
            } => {
                if link.is_none() {
                    link = Link::open(&client);
                }
                let answer = match &mut link {
                    None => failure(CLOSED),
                    Some(open) => open.call(&tool, &arguments).unwrap_or_else(|| failure(LOST)),
                };
                respond(id, "result", answer);
            }
        }
    }
}

fn error(code: i32, text: &str) -> Value {
    json!({ "code": code, "message": text })
}

fn initialize(params: &Value) -> Value {
    let asked = params["protocolVersion"].as_str().unwrap_or("");
    let version = VERSIONS
        .into_iter()
        .find(|version| *version == asked)
        .unwrap_or(VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": {} },
        "serverInfo": {
            "name": "capicorte",
            "title": "Capicorte",
            "version": env!("CARGO_PKG_VERSION"),
        },
        "instructions": INSTRUCTIONS,
    })
}

pub fn run() {
    let tools: Value = serde_json::from_str(TOOLS).expect("checked by a test");
    let (jobs, received) = mpsc::channel();
    thread::spawn(move || work(received));

    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(mut message) = serde_json::from_str::<Value>(line.trim_start_matches('\u{feff}'))
        else {
            respond(Value::Null, "error", error(-32700, "parse error"));
            continue;
        };
        if !message.is_object() {
            respond(Value::Null, "error", error(-32600, "invalid request"));
            continue;
        }
        let id = message["id"].take();
        let Some(method) = message["method"].as_str().map(String::from) else {
            continue;
        };
        // Notifications have no id and get no answer
        if id.is_null() {
            continue;
        }
        let mut params = message["params"].take();
        match method.as_str() {
            "initialize" => {
                let info = &params["clientInfo"];
                let name = info["title"].as_str().or(info["name"].as_str());
                let _ = jobs.send(Job::Connect(name.unwrap_or("").into()));
                respond(id, "result", initialize(&params));
            }
            "ping" => respond(id, "result", json!({})),
            "tools/list" => respond(id, "result", json!({ "tools": tools })),
            "tools/call" => {
                let tool = params["name"].as_str().unwrap_or("").to_string();
                let is_known = tools
                    .as_array()
                    .is_some_and(|tools| tools.iter().any(|known| known["name"] == tool.as_str()));
                if !is_known {
                    respond(id, "error", error(-32602, &format!("unknown tool: {tool}")));
                    continue;
                }
                let arguments = match params["arguments"].take() {
                    Value::Null => json!({}),
                    arguments => arguments,
                };
                let _ = jobs.send(Job::Call {
                    id,
                    tool,
                    arguments,
                });
            }
            _ => respond(id, "error", error(-32601, "method not found")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_are_complete() {
        let tools: Value = serde_json::from_str(TOOLS).unwrap();
        for tool in tools.as_array().unwrap() {
            let name = tool["name"].as_str().unwrap();
            assert!(!tool["title"].as_str().unwrap().is_empty(), "{name}");
            assert!(!tool["description"].as_str().unwrap().is_empty(), "{name}");
            assert_eq!(tool["inputSchema"]["type"], "object", "{name}");
        }
    }

    #[test]
    fn answers_with_a_version_both_know() {
        let version = |asked| initialize(&json!({ "protocolVersion": asked }))["protocolVersion"].clone();
        assert_eq!(version("2024-11-05"), "2024-11-05");
        assert_eq!(version("2099-01-01"), VERSIONS[0]);
    }
}
