use std::{
    fs::{self, DirBuilder, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicUsize, Ordering},
};

use crate::settings::SettingsStore;

const MAX_BYTES: usize = 32 * 1024 * 1024;
const MAX_DOWNLOADS: usize = 2;
const REPOSITORY_CACHE_LIMIT: u64 = 128 * 1024 * 1024;
static DOWNLOADS: AtomicUsize = AtomicUsize::new(0);

#[derive(Clone)]
pub(crate) struct AttachmentCache(PathBuf);

impl AttachmentCache {
    pub(crate) fn new(directory: PathBuf) -> Self {
        Self(directory)
    }

    pub(crate) fn remove_repository(&self, repository_id: u64) -> Result<(), String> {
        let warning = || "Could not remove the cached GitHub attachments.".to_owned();
        match self.0.symlink_metadata() {
            Ok(metadata) if metadata.is_dir() => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            _ => return Err(warning()),
        }
        let directory = self.repository_directory(repository_id);
        match fs::remove_dir_all(directory) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(warning()),
        }
    }

    fn repository_directory(&self, repository_id: u64) -> PathBuf {
        self.0.join(repository_id.to_string())
    }

    fn read(&self, repository_id: u64, id: &AttachmentId) -> Option<Vec<u8>> {
        let directory = self.repository_directory(repository_id);
        if !is_directory(&self.0) || !is_directory(&directory) {
            return None;
        }
        let path = directory.join(&id.0);
        let metadata = path.symlink_metadata().ok()?;
        if !metadata.is_file() || metadata.len() > MAX_BYTES as u64 {
            return None;
        }
        let mut bytes = Vec::new();
        File::open(path)
            .ok()?
            .take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        valid_media(&bytes).then_some(bytes)
    }

    fn write(&self, repository_id: u64, id: &AttachmentId, bytes: &[u8]) -> io::Result<()> {
        let directory = self.repository_directory(repository_id);
        create_private_directory(&self.0)?;
        create_private_directory(&directory)?;
        let mut temporary = tempfile::NamedTempFile::new_in(&directory)?;
        temporary.write_all(bytes)?;
        temporary.persist(directory.join(&id.0))?;
        prune(&directory, id)?;
        Ok(())
    }
}

#[tauri::command]
pub(crate) async fn load_attachment(
    cache: tauri::State<'_, AttachmentCache>,
    store: tauri::State<'_, SettingsStore>,
    id: String,
    full_name: String,
) -> Result<tauri::ipc::Response, String> {
    let id = AttachmentId::parse(&id)?;
    let cache = cache.inner().clone();
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let repository = store.repository(&full_name)?;
        if repository.id == 0 {
            return Err("The tracked repository has no GitHub ID.".to_owned());
        }
        if let Some(bytes) = cache.read(repository.id, &id) {
            confirm_repository(&store, &full_name, repository.id)?;
            return Ok(tauri::ipc::Response::new(bytes));
        }

        let _permit = DownloadPermit::acquire()?;
        let bytes = crate::github::download_attachment(&id.0, MAX_BYTES)?;
        if !valid_media(&bytes) {
            return Err("GitHub returned an unsupported attachment format.".to_owned());
        }

        let lock = store.repository_lock(&full_name)?;
        let _guard = lock
            .lock()
            .map_err(|_| "Could not lock the attachment cache.")?;
        confirm_repository(&store, &full_name, repository.id)?;
        let _ = cache.write(repository.id, &id, &bytes);
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|_| "Could not load the GitHub attachment.".to_owned())?
}

fn confirm_repository(store: &SettingsStore, full_name: &str, id: u64) -> Result<(), String> {
    if id != 0 && store.repository(full_name)?.id == id {
        return Ok(());
    }
    Err("The repository changed while loading the attachment.".to_owned())
}

fn is_directory(path: &Path) -> bool {
    path.symlink_metadata()
        .is_ok_and(|metadata| metadata.is_dir())
}

fn create_private_directory(path: &Path) -> io::Result<()> {
    let mut builder = DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    match builder.create(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists && is_directory(path) => Ok(()),
        Err(error) => Err(error),
    }
}

fn prune(directory: &Path, current: &AttachmentId) -> io::Result<()> {
    let mut total = 0u64;
    let mut older_files = Vec::new();
    for entry in fs::read_dir(directory)?.filter_map(Result::ok) {
        if !entry.file_type().is_ok_and(|kind| kind.is_file()) {
            continue;
        }
        let Some(id) = entry
            .file_name()
            .to_str()
            .and_then(|name| AttachmentId::parse(name).ok())
        else {
            continue;
        };
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        total = total.saturating_add(metadata.len());
        if id.0 != current.0 {
            older_files.push((metadata.modified().ok(), entry.path(), metadata.len()));
        }
    }
    older_files.sort_unstable_by_key(|entry| entry.0);
    for (_, path, size) in older_files {
        if total <= REPOSITORY_CACHE_LIMIT {
            break;
        }
        fs::remove_file(path)?;
        total -= size;
    }
    Ok(())
}

struct AttachmentId(String);

impl AttachmentId {
    fn parse(value: &str) -> Result<Self, String> {
        if value.len() == 36
            && value.bytes().enumerate().all(|(index, byte)| {
                if matches!(index, 8 | 13 | 18 | 23) {
                    byte == b'-'
                } else {
                    byte.is_ascii_hexdigit()
                }
            })
        {
            return Ok(Self(value.to_ascii_lowercase()));
        }
        Err("Invalid GitHub attachment ID.".to_owned())
    }
}

struct DownloadPermit;

impl DownloadPermit {
    fn acquire() -> Result<Self, String> {
        DOWNLOADS
            .try_update(Ordering::AcqRel, Ordering::Acquire, |count| {
                (count < MAX_DOWNLOADS).then_some(count + 1)
            })
            .map(|_| Self)
            .map_err(|_| "Too many GitHub attachments are loading. Try again shortly.".to_owned())
    }
}

impl Drop for DownloadPermit {
    fn drop(&mut self) {
        DOWNLOADS.fetch_sub(1, Ordering::Release);
    }
}

fn valid_media(bytes: &[u8]) -> bool {
    if bytes.len() > MAX_BYTES {
        return false;
    }
    bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || bytes.starts_with(b"\xff\xd8\xff")
        || bytes.starts_with(b"GIF87a")
        || bytes.starts_with(b"GIF89a")
        || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"))
        || valid_bmff_video(bytes)
        || (bytes.starts_with(b"\x1a\x45\xdf\xa3")
            && bytes[..bytes.len().min(256)]
                .windows(7)
                .any(|window| window == b"\x42\x82\x84webm"))
}

fn valid_bmff_video(bytes: &[u8]) -> bool {
    let Some(header) = bytes.get(..16) else {
        return false;
    };
    if &header[4..8] != b"ftyp" {
        return false;
    }
    let size = u32::from_be_bytes(header[..4].try_into().expect("four-byte box size")) as usize;
    if size < 16 || size > bytes.len() || !size.is_multiple_of(4) {
        return false;
    }
    let video_brand = |brand: &[u8]| {
        matches!(
            brand,
            b"isom" | b"mp41" | b"mp42" | b"avc1" | b"qt  " | b"M4V " | b"MSNV" | b"dash"
        ) || (brand.starts_with(b"iso") && brand[3].is_ascii_digit())
    };
    video_brand(&header[8..12])
        || bytes[16..size]
            .as_chunks::<4>()
            .0
            .iter()
            .any(|brand| video_brand(brand))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_the_asset_id_and_normalizes_hex() {
        let id = "550E8400-E29B-41D4-A716-446655440000";
        assert_eq!(
            AttachmentId::parse(id).ok().unwrap().0,
            "550e8400-e29b-41d4-a716-446655440000"
        );
        for value in [
            "",
            "-",
            "550e8400-e29b-41d4-a716-44665544000g",
            "550e8400-e29b-41d4-a716-446655440000?foo=bar",
            "https://github.com/user-attachments/assets/550e8400-e29b-41d4-a716-446655440000",
        ] {
            assert!(AttachmentId::parse(value).is_err());
        }
    }

    #[test]
    fn accepts_supported_signatures_and_rejects_non_media() {
        for bytes in [
            &b"\x00\x00\x00\x14ftypmp42\x00\x00\x00\x00isom"[..],
            b"\x00\x00\x00\x10ftypqt  \x00\x00\x00\x00",
            b"\x1a\x45\xdf\xa3\x42\x82\x84webm",
            b"\x89PNG\r\n\x1a\n",
            b"\xff\xd8\xff",
            b"GIF89a",
            b"RIFF\x04\x00\x00\x00WEBP",
        ] {
            assert!(valid_media(bytes));
        }
        for bytes in [
            &b"<html>not authorized</html>"[..],
            b"<svg></svg>",
            b"{\"message\":\"Not found\"}",
            b"\x00\x00\x00\x10ftypavif\x00\x00\x00\x00",
            b"\x00\x00\x00\x24ftypmp42\x00\x00\x00\x00isom",
            b"\x1a\x45\xdf\xa3\x42\x82\x88matroska",
        ] {
            assert!(!valid_media(bytes));
        }
    }

    #[test]
    fn rejects_attachment_data_above_the_playback_limit() {
        let mut bytes = vec![0; MAX_BYTES + 1];
        bytes[..6].copy_from_slice(b"GIF89a");
        assert!(!valid_media(&bytes));
    }

    #[test]
    fn caches_media_per_repository_and_removes_only_that_repository() {
        let root = tempfile::tempdir().unwrap();
        let cache = AttachmentCache::new(root.path().join("attachments"));
        let id = AttachmentId::parse("550e8400-e29b-41d4-a716-446655440000").unwrap();
        let media = b"GIF89a";
        cache.write(11, &id, media).unwrap();
        assert_eq!(cache.read(11, &id).as_deref(), Some(media.as_slice()));
        assert!(cache.read(22, &id).is_none());
        cache.write(22, &id, media).unwrap();
        cache.remove_repository(11).unwrap();
        assert!(cache.read(11, &id).is_none());
        assert_eq!(cache.read(22, &id).as_deref(), Some(media.as_slice()));
    }

    #[test]
    fn bounds_repository_cache_and_retains_the_current_attachment() {
        let root = tempfile::tempdir().unwrap();
        let cache = AttachmentCache::new(root.path().join("attachments"));
        let current = AttachmentId::parse("550e8400-e29b-41d4-a716-446655440000").unwrap();
        let old = "550e8400-e29b-41d4-a716-446655440001";
        cache.write(11, &current, b"GIF89a").unwrap();
        let directory = cache.repository_directory(11);
        let old_path = directory.join(old);
        File::create(&old_path)
            .unwrap()
            .set_len(REPOSITORY_CACHE_LIMIT)
            .unwrap();
        prune(&directory, &current).unwrap();
        assert!(!old_path.exists());
        assert!(cache.read(11, &current).is_some());
    }

    #[cfg(unix)]
    #[test]
    fn ignores_symbolic_link_cache_directories() {
        let root = tempfile::tempdir().unwrap();
        let cache = AttachmentCache::new(root.path().join("attachments"));
        std::os::unix::fs::symlink(root.path(), &cache.0).unwrap();
        let id = AttachmentId::parse("550e8400-e29b-41d4-a716-446655440000").unwrap();
        assert!(cache.write(11, &id, b"GIF89a").is_err());
        assert!(cache.read(11, &id).is_none());
        assert!(cache.remove_repository(11).is_err());
    }

    #[test]
    fn limits_simultaneous_downloads() {
        let first = DownloadPermit::acquire().ok().unwrap();
        let second = DownloadPermit::acquire().ok().unwrap();
        assert!(DownloadPermit::acquire().is_err());
        drop(first);
        assert!(DownloadPermit::acquire().is_ok());
        drop(second);
    }
}
