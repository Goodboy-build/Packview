use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

const HOST: &str = "https://avatars.githubusercontent.com";
const MAX_BYTES: usize = 128 * 1024;
const CACHE_LIFETIME: Duration = Duration::from_secs(7 * 24 * 60 * 60);

pub(crate) struct AvatarCache(pub(crate) PathBuf);

#[tauri::command]
pub(crate) async fn load_avatar(
    cache: tauri::State<'_, AvatarCache>,
    login: String,
    avatar_url: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let directory = cache.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let avatar = Avatar::new(&login, avatar_url.as_deref())?;
        load(&directory, &avatar, download).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|_| unavailable())?
}

struct Avatar {
    key: String,
    url: String,
}

impl Avatar {
    fn new(login: &str, avatar_url: Option<&str>) -> Result<Self, String> {
        let login = login.to_ascii_lowercase();
        let slug = login.strip_suffix("[bot]").unwrap_or(&login);
        if slug.is_empty()
            || slug.len() > 100
            || !slug
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        {
            return Err(unavailable());
        }

        // GitHub REST uses numeric avatar paths, including for bot accounts.
        // Recreate the request with our fixed host, path and requested size.
        if let Some((kind, id)) = avatar_url.and_then(avatar_id) {
            return Ok(Self {
                key: format!("{kind}-{id}"),
                url: format!("{HOST}/{kind}/{id}?s=64"),
            });
        }

        let path = if slug == login {
            login.clone()
        } else {
            format!("{slug}%5Bbot%5D")
        };
        Ok(Self {
            key: format!("login-{login}"),
            url: format!("{HOST}/{path}?s=64"),
        })
    }
}

fn avatar_id(url: &str) -> Option<(&str, u64)> {
    let suffix = url.strip_prefix(HOST)?.strip_prefix('/')?;
    let (kind, suffix) = suffix.split_once('/')?;
    let id = suffix.split_once('?').map_or(suffix, |(id, _)| id);
    if !matches!(kind, "u" | "in") || id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    id.parse().ok().filter(|id| *id != 0).map(|id| (kind, id))
}

fn load(
    directory: &Path,
    avatar: &Avatar,
    download: impl FnOnce(&str) -> Option<Vec<u8>>,
) -> Result<Vec<u8>, String> {
    let path = directory.join(format!("{}.avatar", avatar.key));
    let cached = read_cached(&path);
    if let Some((bytes, true)) = cached {
        return Ok(bytes);
    }

    if let Some(bytes) = download(&avatar.url).filter(|bytes| valid_image(bytes)) {
        let _ = write_cached(directory, &path, &bytes);
        return Ok(bytes);
    }
    cached.map(|(bytes, _)| bytes).ok_or_else(unavailable)
}

fn read_cached(path: &Path) -> Option<(Vec<u8>, bool)> {
    let metadata = path.symlink_metadata().ok()?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES as u64 {
        return None;
    }
    let fresh = metadata
        .modified()
        .ok()
        .and_then(|modified| modified.elapsed().ok())
        .is_some_and(|age| age < CACHE_LIFETIME);
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    valid_image(&bytes).then_some((bytes, fresh))
}

fn write_cached(directory: &Path, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    fs::create_dir_all(directory)?;
    let mut temporary = tempfile::NamedTempFile::new_in(directory)?;
    temporary.write_all(bytes)?;
    temporary.persist(path)?;
    Ok(())
}

fn download(url: &str) -> Option<Vec<u8>> {
    // Use macOS's bundled curl with no config, auth, proxy, or redirect following.
    let mut child = Command::new("/usr/bin/curl")
        .env_clear()
        .args([
            "--disable",
            "--silent",
            "--fail",
            "--globoff",
            "--proto",
            "=https",
            "--connect-timeout",
            "3",
            "--max-time",
            "8",
            "--max-filesize",
            &MAX_BYTES.to_string(),
            "--write-out",
            "\n%{http_code}",
            "--url",
            url,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut bytes = Vec::new();
    const STATUS: &[u8] = b"\n200";
    let result = child
        .stdout
        .take()
        .expect("piped stdout")
        .take((MAX_BYTES + STATUS.len() + 1) as u64)
        .read_to_end(&mut bytes);
    if result.is_err() || bytes.len() > MAX_BYTES + STATUS.len() {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }
    if !child.wait().ok()?.success() || !bytes.ends_with(STATUS) {
        return None;
    }
    bytes.truncate(bytes.len() - STATUS.len());
    Some(bytes)
}

fn valid_image(bytes: &[u8]) -> bool {
    bytes.len() <= MAX_BYTES
        && (bytes.starts_with(b"\x89PNG\r\n\x1a\n")
            || bytes.starts_with(b"\xff\xd8\xff")
            || bytes.starts_with(b"GIF87a")
            || bytes.starts_with(b"GIF89a")
            || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")))
}

fn unavailable() -> String {
    "GitHub avatar unavailable.".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rebuilds_urls_for_rest_bots_and_legacy_logins() {
        let avatar = Avatar::new(
            "example[bot]",
            Some("https://avatars.githubusercontent.com/u/123?v=4"),
        )
        .unwrap();
        assert_eq!(avatar.key, "u-123");
        assert_eq!(avatar.url, format!("{HOST}/u/123?s=64"));

        let avatar = Avatar::new(
            "example[bot]",
            Some("https://avatars.githubusercontent.com/in/123?v=4"),
        )
        .unwrap();
        assert_eq!(avatar.key, "in-123");
        assert_eq!(avatar.url, format!("{HOST}/in/123?s=64"));

        let avatar = Avatar::new("OcToCaT", None).unwrap();
        assert_eq!(avatar.key, "login-octocat");
        assert_eq!(avatar.url, format!("{HOST}/octocat?s=64"));
    }

    #[test]
    fn rejects_path_components_and_ignores_untrusted_avatar_urls() {
        for login in ["../example", "example/name", "--?q", "x%2fa", "a[b]", ""] {
            assert!(Avatar::new(login, None).is_err(), "{login}");
        }
        for url in [
            "https://avatars.githubusercontent.com.example/u/123",
            "https://avatars.githubusercontent.com@elsewhere.example/u/123",
            "https://avatars.githubusercontent.com/u/123/../../other",
            "http://avatars.githubusercontent.com/u/123",
        ] {
            let avatar = Avatar::new("octocat", Some(url)).unwrap();
            assert_eq!(avatar.url, format!("{HOST}/octocat?s=64"), "{url}");
        }
    }

    #[test]
    fn serves_cached_images_offline_and_rejects_non_images() {
        let directory = tempfile::tempdir().unwrap();
        let avatar = Avatar::new("octocat", None).unwrap();
        assert!(load(directory.path(), &avatar, |_| Some(b"<html>".to_vec())).is_err());
        assert!(load(directory.path(), &avatar, |_| None).is_err());

        let png = b"\x89PNG\r\n\x1a\n";
        assert_eq!(
            load(directory.path(), &avatar, |_| Some(png.to_vec())).unwrap(),
            png
        );
        assert_eq!(
            load(directory.path(), &avatar, |_| panic!("unexpected fetch")).unwrap(),
            png
        );

        let path = directory.path().join("login-octocat.avatar");
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - CACHE_LIFETIME - Duration::from_secs(60))
            .unwrap();
        let mut attempted = false;
        assert_eq!(
            load(directory.path(), &avatar, |_| {
                attempted = true;
                None
            })
            .unwrap(),
            png
        );
        assert!(attempted);
    }
}
