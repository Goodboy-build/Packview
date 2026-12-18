use serde::de::DeserializeOwned;
use std::{
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{ChildStdout, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

pub(super) struct Cli {
    program: PathBuf,
    timeout: Duration,
}

#[derive(Debug)]
pub(super) struct IncludedPage<T> {
    pub(super) items: Option<Vec<T>>,
    pub(super) etag: Option<String>,
    pub(super) links: Vec<String>,
}

#[derive(Debug)]
pub(super) enum RequestError {
    AlertsDisabled,
    Inaccessible(String),
    Other(String),
}

impl RequestError {
    pub(super) fn into_message(self) -> String {
        match self {
            Self::AlertsDisabled => "Dependabot alerts are disabled for this repository.".into(),
            Self::Inaccessible(message) | Self::Other(message) => message,
        }
    }

    fn from_diagnostic(stderr: &[u8]) -> Self {
        let diagnostic = String::from_utf8_lossy(stderr).to_ascii_lowercase();
        let message = request_error(stderr);
        if diagnostic.contains("rate limit")
            || diagnostic.contains("http 429")
            || diagnostic.contains("http 401")
            || diagnostic.contains("gh auth login")
        {
            return Self::Other(message);
        }
        for line in diagnostic.lines() {
            if let Some(message) = line
                .strip_prefix("gh: ")
                .and_then(|line| line.trim_end().strip_suffix(" (http 403)"))
            {
                if message.trim_end_matches('.')
                    == "dependabot alerts are disabled for this repository"
                {
                    return Self::AlertsDisabled;
                }
            }
        }
        if diagnostic.lines().any(|line| {
            let Some(line) = line.strip_prefix("gh: ").map(str::trim_end) else {
                return false;
            };
            matches!(line, "http 403" | "http 404")
                || line.ends_with(" (http 403)")
                || line.ends_with(" (http 404)")
        }) {
            Self::Inaccessible(message)
        } else {
            Self::Other(message)
        }
    }
}

impl From<String> for RequestError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}

impl<T> IncludedPage<T> {
    pub(super) fn map<U>(self, convert: impl FnMut(T) -> U) -> IncludedPage<U> {
        IncludedPage {
            items: self
                .items
                .map(|items| items.into_iter().map(convert).collect()),
            etag: self.etag,
            links: self.links,
        }
    }
}

enum Input {
    None,
    Attachment,
    Query(Vec<u8>),
    Comment(Vec<u8>),
}

impl Cli {
    pub(super) fn find() -> Result<Self, String> {
        let path = env::var_os("PATH").unwrap_or_default();
        let fallback = [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/opt/local/bin",
            "/usr/bin",
        ];
        let program = env::split_paths(&path)
            .chain(fallback.into_iter().map(PathBuf::from))
            .filter(|directory| directory.is_absolute())
            .map(|directory| directory.join(if cfg!(windows) { "gh.exe" } else { "gh" }))
            .find(|candidate| executable(candidate))
            .ok_or("GitHub CLI (gh) was not found. Install it and run `gh auth login --hostname github.com`.")?;

        Ok(Self {
            program,
            timeout: Duration::from_secs(180),
        })
    }

    pub(super) fn set_timeout(&mut self, timeout: Duration) {
        self.timeout = timeout;
    }

    pub(super) fn version(&self) -> Result<String, String> {
        let line = self
            .run(
                &["--version"],
                Input::None,
                |_| false,
                |reader| {
                    let mut line = String::new();
                    reader
                        .take(4096)
                        .read_line(&mut line)
                        .map_err(|_| invalid_response())?;
                    Ok(line)
                },
            )
            .map_err(RequestError::into_message)?;
        let line = line.trim_end();
        if !line.starts_with("gh version ") {
            return Err("The GitHub CLI returned an unrecognized version.".into());
        }
        Ok(line.to_owned())
    }

    pub(super) fn get<T: DeserializeOwned + Send + 'static>(
        &self,
        endpoint: &str,
    ) -> Result<T, String> {
        self.api(
            endpoint,
            &["--method", "GET"],
            Input::None,
            |_| false,
            read_json,
        )
        .map_err(RequestError::into_message)
    }

    pub(super) fn pages<T: DeserializeOwned + Send + 'static>(
        &self,
        endpoint: &str,
    ) -> Result<Vec<T>, String> {
        self.api(
            endpoint,
            &["--method", "GET", "--paginate"],
            Input::None,
            |_| false,
            |reader| {
                // gh prints each REST page as a separate JSON document.
                let mut pages = serde_json::Deserializer::from_reader(reader).into_iter::<Vec<T>>();
                let mut results = pages
                    .next()
                    .ok_or_else(invalid_response)?
                    .map_err(|_| invalid_response())?;
                for page in pages {
                    results.extend(page.map_err(|_| invalid_response())?);
                }
                Ok(results)
            },
        )
        .map_err(RequestError::into_message)
    }

    pub(super) fn included_page<T: DeserializeOwned + Send + 'static>(
        &self,
        endpoint: &str,
        etag: Option<&str>,
    ) -> Result<IncludedPage<T>, RequestError> {
        let header = etag
            .filter(|etag| valid_etag(etag))
            .map(|etag| format!("If-None-Match: {etag}"));
        let mut flags = vec!["--method", "GET", "--include"];
        if let Some(header) = &header {
            flags.extend(["--header", header]);
        }
        let conditional = header.is_some();
        self.api(
            endpoint,
            &flags,
            Input::None,
            |page: &IncludedPage<T>| page.items.is_none(),
            move |reader| read_included_page(reader, conditional),
        )
    }

    pub(super) fn graphql<T: DeserializeOwned + Send + 'static>(
        &self,
        query: &str,
        variables: serde_json::Value,
    ) -> Result<T, String> {
        let body =
            serde_json::to_vec(&serde_json::json!({ "query": query, "variables": variables }))
                .map_err(|_| "Could not encode the GitHub query.")?;
        let response = self
            .api(
                "graphql",
                &["--method", "POST", "--input", "-"],
                Input::Query(body),
                |response: &serde_json::Value| {
                    response["data"].is_object()
                        && response["errors"]
                            .as_array()
                            .is_some_and(|errors| !errors.is_empty())
                },
                read_json,
            )
            .map_err(RequestError::into_message)?;
        serde_json::from_value(response).map_err(|_| invalid_response())
    }

    pub(super) fn post<T: DeserializeOwned + Send + 'static>(
        &self,
        endpoint: &str,
        body: Vec<u8>,
    ) -> Result<T, String> {
        self.api(
            endpoint,
            &["--method", "POST", "--input", "-"],
            Input::Comment(body),
            |_| false,
            read_json,
        )
        .map_err(RequestError::into_message)
    }

    pub(super) fn attachment(&self, id: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
        let endpoint = format!("https://github.com/user-attachments/assets/{id}");
        let (bytes, overflow) = self
            .run(
                &[
                    "api",
                    "--hostname",
                    "github.com",
                    "--method",
                    "GET",
                    "--allow-escape-sequences",
                    "--",
                    &endpoint,
                ],
                Input::Attachment,
                |(_, overflow)| *overflow,
                move |reader| {
                    let mut bytes = Vec::new();
                    reader
                        .take(max_bytes as u64)
                        .read_to_end(&mut bytes)
                        .map_err(|_| "Could not read the GitHub attachment.".to_owned())?;
                    let overflow = match reader.read_exact(&mut [0]) {
                        Ok(()) => true,
                        Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => false,
                        Err(_) => return Err("Could not read the GitHub attachment.".to_owned()),
                    };
                    Ok((bytes, overflow))
                },
            )
            .map_err(|_| "GitHub attachment unavailable.".to_owned())?;
        if overflow {
            return Err("The GitHub attachment exceeds the playback size limit.".to_owned());
        }
        Ok(bytes)
    }

    fn api<T: Send + 'static>(
        &self,
        endpoint: &str,
        flags: &[&str],
        input: Input,
        accept_failure: impl FnOnce(&T) -> bool,
        read: impl FnOnce(&mut BufReader<ChildStdout>) -> Result<T, String> + Send + 'static,
    ) -> Result<T, RequestError> {
        let mut args = vec![
            "api",
            "--hostname",
            "github.com",
            "--header",
            "Accept: application/vnd.github+json",
            "--header",
            "X-GitHub-Api-Version: 2022-11-28",
        ];
        args.extend_from_slice(flags);
        args.extend(["--", endpoint]);
        self.run(&args, input, accept_failure, read)
    }

    fn run<T: Send + 'static>(
        &self,
        args: &[&str],
        input: Input,
        accept_failure: impl FnOnce(&T) -> bool,
        read: impl FnOnce(&mut BufReader<ChildStdout>) -> Result<T, String> + Send + 'static,
    ) -> Result<T, RequestError> {
        let posting = matches!(&input, Input::Comment(_));
        let attachment = matches!(&input, Input::Attachment);
        let body = match input {
            Input::None | Input::Attachment => None,
            Input::Query(body) | Input::Comment(body) => Some(body),
        };
        let mut child = Command::new(&self.program)
            .args(args)
            .env("GH_PROMPT_DISABLED", "1")
            .env("NO_COLOR", "1")
            .env_remove("CLICOLOR_FORCE")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("GH_NO_EXTENSION_UPDATE_NOTIFIER", "1")
            .env_remove("GH_DEBUG")
            .env_remove("DEBUG")
            .env_remove("GH_FORCE_TTY")
            .stdin(if body.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "Could not start the GitHub CLI.".to_owned())?;

        let stdout = child.stdout.take().expect("piped stdout");
        let mut stderr = child.stderr.take().expect("piped stderr");
        let output = thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let result = read(&mut reader);
            // JSON decoding can stop early. An attachment reader finishing early
            // has reached the size limit and should close stdout immediately.
            if !attachment {
                let _ = std::io::copy(&mut reader, &mut std::io::sink());
            }
            result
        });
        let diagnostic = thread::spawn(move || {
            let mut bytes = Vec::new();
            // Retain a small prefix for status classification, then drain the rest.
            stderr.by_ref().take(8192).read_to_end(&mut bytes)?;
            std::io::copy(&mut stderr, &mut std::io::sink())?;
            Ok::<_, std::io::Error>(bytes)
        });
        let input = body.map(|bytes| {
            let mut stdin = child.stdin.take().expect("piped stdin");
            thread::spawn(move || stdin.write_all(&bytes))
        });

        let start = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if start.elapsed() < self.timeout => {
                    thread::sleep(Duration::from_millis(20));
                }
                result => {
                    let _ = child.kill();
                    let _ = child.wait();
                    if posting {
                        let reason = if result.is_ok() {
                            "The GitHub CLI request timed out."
                        } else {
                            "Packview could not monitor the GitHub CLI request."
                        };
                        return Err(unconfirmed_comment(reason).into());
                    }
                    return Err(match result {
                        Ok(_) => {
                            "The GitHub CLI request timed out. Check your connection and try again."
                        }
                        Err(_) => "Could not monitor the GitHub CLI request.",
                    }
                    .to_owned()
                    .into());
                }
            }
        };

        let result = output
            .join()
            .ok()
            .ok_or_else(invalid_response)
            .and_then(|result| result);
        if !status.success() && !result.as_ref().is_ok_and(accept_failure) {
            let stderr = diagnostic
                .join()
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
            return Err(if posting && !confirmed_rejection(&stderr) {
                unconfirmed_comment("The GitHub CLI request failed.").into()
            } else {
                RequestError::from_diagnostic(&stderr)
            });
        }

        if let Some(input) = input {
            input.join().ok().and_then(Result::ok).ok_or_else(|| {
                if posting {
                    unconfirmed_comment("The comment could not be sent to the GitHub CLI.")
                } else {
                    "The query could not be sent to the GitHub CLI.".into()
                }
            })?;
        }
        if posting {
            result.map_err(|error| unconfirmed_comment(&error).into())
        } else {
            result.map_err(Into::into)
        }
    }
}

pub(super) fn unconfirmed_comment(reason: &str) -> String {
    format!(
        "{reason} GitHub may have received your comment. Check the issue thread before retrying."
    )
}

fn confirmed_rejection(stderr: &[u8]) -> bool {
    let diagnostic = String::from_utf8_lossy(stderr);
    diagnostic.lines().any(|line| {
        line.starts_with("gh: ")
            && [
                "(HTTP 401)",
                "(HTTP 403)",
                "(HTTP 404)",
                "(HTTP 422)",
                "(HTTP 429)",
            ]
            .iter()
            .any(|status| line.trim_end().ends_with(status))
    })
}

fn valid_etag(etag: &str) -> bool {
    let quoted = etag.strip_prefix("W/").unwrap_or(etag);
    quoted.len() <= 256
        && quoted
            .strip_prefix('"')
            .and_then(|value| value.strip_suffix('"'))
            .is_some_and(|value| value.bytes().all(|byte| matches!(byte, b'!' | b'#'..=b'~')))
}

fn read_included_page<T: DeserializeOwned>(
    reader: &mut BufReader<ChildStdout>,
    conditional: bool,
) -> Result<IncludedPage<T>, String> {
    let mut line = String::new();
    let mut headers = reader.take(64 * 1024);
    headers
        .read_line(&mut line)
        .map_err(|_| invalid_response())?;
    let status = line
        .strip_prefix("HTTP/")
        .and_then(|line| line.split_ascii_whitespace().nth(1))
        .ok_or_else(invalid_response)?;
    let modified = match status {
        "200" => true,
        "304" if conditional => false,
        _ => return Err(invalid_response()),
    };
    let mut etag = None;
    let mut links = Vec::new();
    loop {
        line.clear();
        headers
            .read_line(&mut line)
            .map_err(|_| invalid_response())?;
        if matches!(line.as_str(), "\n" | "\r\n") {
            break;
        }
        let (name, value) = line.split_once(':').ok_or_else(invalid_response)?;
        let value = value.trim_matches([' ', '\t', '\r', '\n']);
        if name.eq_ignore_ascii_case("etag") && valid_etag(value) {
            etag = Some(value.to_owned());
        } else if name.eq_ignore_ascii_case("link") {
            links.push(value.to_owned());
        }
    }

    let items = modified.then(|| read_json(reader)).transpose()?;
    Ok(IncludedPage { items, etag, links })
}

fn read_json<T: DeserializeOwned>(reader: &mut BufReader<ChildStdout>) -> Result<T, String> {
    serde_json::from_reader(reader).map_err(|_| invalid_response())
}

fn executable(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    metadata.is_file()
}

fn invalid_response() -> String {
    "The GitHub CLI returned an unexpected response.".into()
}

fn request_error(stderr: &[u8]) -> String {
    let error = String::from_utf8_lossy(stderr);
    if error.contains("HTTP 401") || error.contains("gh auth login") {
        "GitHub authentication is required. Run `gh auth login --hostname github.com`.".into()
    } else if error.to_ascii_lowercase().contains("rate limit") || error.contains("HTTP 429") {
        "The GitHub API rate limit was reached. Try again later.".into()
    } else if error.contains("HTTP 403") {
        "GitHub denied access. Check your account and repository permissions.".into()
    } else if error.contains("HTTP 404") {
        "GitHub could not find this resource or your account cannot access it.".into()
    } else if error.contains("HTTP 422") {
        "GitHub rejected the request.".into()
    } else if error.contains("dial tcp")
        || error.contains("i/o timeout")
        || error.contains("network is unreachable")
        || error.contains("error connecting to")
    {
        "Could not connect to GitHub. Check your network connection and try again.".into()
    } else {
        "The GitHub CLI request failed.".into()
    }
}

#[cfg(test)]
mod tests;

#[cfg(all(test, unix))]
mod attachment_tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn attachment_uses_only_the_fixed_web_route_and_preserves_binary_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let program = directory.path().join("gh");
        let id = "550e8400-e29b-41d4-a716-446655440000";
        fs::write(
            &program,
            format!(
                "#!/bin/sh\n[ \"$*\" = \"api --hostname github.com --method GET --allow-escape-sequences -- https://github.com/user-attachments/assets/{id}\" ] || exit 1\nprintf '\\000\\033\\377'"
            ),
        )
        .unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
        let cli = Cli {
            program,
            timeout: Duration::from_secs(2),
        };
        assert_eq!(cli.attachment(id, 3).unwrap(), [0, 27, 255]);
        assert!(cli.attachment(id, 2).unwrap_err().contains("size limit"));
    }
}
