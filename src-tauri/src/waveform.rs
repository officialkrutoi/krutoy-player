use serde::{Deserialize, Serialize};
use std::{
    collections::hash_map::DefaultHasher,
    env, fs,
    hash::{Hash, Hasher},
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
use tauri::{AppHandle, Manager, State};

const BAR_COUNT: usize = 900;
const SAMPLES_PER_WINDOW: usize = 800;
const WINDOW_BYTES: usize = SAMPLES_PER_WINDOW * 4;

#[derive(Default)]
pub struct WaveformJobs {
    latest: AtomicU64,
    decoder: Mutex<()>,
    recap_decoder: Mutex<()>,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackAnalysis {
    peaks: Vec<u8>,
    integrated_lufs: Option<f32>,
    true_peak_db: Option<f32>,
    loudness_blocks: Vec<u32>,
    album_lufs: Option<f32>,
    album_peak_db: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pcm_hash: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSample {
    peaks: Vec<u8>,
    pcm_hash: Option<String>,
}

#[tauri::command]
pub async fn track_waveform(
    app: AppHandle,
    jobs: State<'_, WaveformJobs>,
    path: String,
    album_paths: Option<Vec<String>>,
) -> Result<TrackAnalysis, String> {
    let path = PathBuf::from(path);
    if !path.is_absolute() || !app.asset_protocol_scope().is_allowed(&path) {
        return Err("Файл вне подключённой медиатеки.".to_owned());
    }
    let request = jobs.latest.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let jobs = app.state::<WaveformJobs>();
        let _decoder = jobs.decoder.lock().map_err(|error| error.to_string())?;
        let cancelled = || jobs.latest.load(Ordering::Relaxed) != request;
        if cancelled() {
            return Ok(TrackAnalysis::default());
        }

        let mut analysis = cached_analysis(&app, &path, &cancelled, false)?;
        let mut blocks = vec![0u64; 1001];
        let mut peak = analysis.true_peak_db;
        if let Some(paths) = album_paths.filter(|paths| !paths.is_empty()) {
            let mut complete = true;
            for source in std::iter::once(path.clone())
                .chain(paths.into_iter().map(PathBuf::from))
                .collect::<std::collections::HashSet<_>>()
            {
                if cancelled() {
                    return Ok(TrackAnalysis::default());
                }
                let entry = if source == path {
                    None
                } else if source.is_absolute() && app.asset_protocol_scope().is_allowed(&source) {
                    match cached_analysis(&app, &source, &cancelled, false) {
                        Ok(entry) => Some(entry),
                        Err(_) => {
                            complete = false;
                            break;
                        }
                    }
                } else {
                    complete = false;
                    break;
                };
                let entry = entry.as_ref().unwrap_or(&analysis);
                if let Some(value) = entry.true_peak_db {
                    peak = Some(peak.map_or(value, |old| old.max(value)));
                }
                for (total, count) in blocks.iter_mut().zip(&entry.loudness_blocks) {
                    *total += u64::from(*count);
                }
            }
            if complete {
                analysis.album_lufs = album_loudness(&blocks);
                analysis.album_peak_db = peak;
            }
        }
        analysis.loudness_blocks.clear();
        Ok(analysis)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn recap_accents(app: AppHandle, path: String) -> Result<Vec<f64>, String> {
    let path = PathBuf::from(path);
    if !path.is_absolute() || !app.asset_protocol_scope().is_allowed(&path) {
        return Err("Файл вне подключённой медиатеки.".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let jobs = app.state::<WaveformJobs>();
        let _decoder = jobs
            .recap_decoder
            .lock()
            .map_err(|error| error.to_string())?;
        let cache = cache_path(&app, &path, "recap-accents-v1");
        if let Some(accents) = cache
            .as_ref()
            .and_then(|path| fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<Vec<f64>>(&bytes).ok())
        {
            return Ok(accents);
        }
        let accents = find_recap_accents(&recap_levels(&path)?);
        if let Some((cache, bytes)) = cache.zip(serde_json::to_vec(&accents).ok()) {
            let _ = fs::write(cache, bytes);
        }
        Ok(accents)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn recap_levels(path: &Path) -> Result<Vec<(f32, f32)>, String> {
    let executable = ffmpeg().ok_or("FFmpeg недоступен.")?;
    let mut command = Command::new(executable);
    command
        .args([
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
        ])
        .arg(path)
        .args([
            "-map", "0:a:0", "-vn", "-sn", "-dn", "-t", "96", "-ac", "1", "-ar", "8000", "-f",
            "s16le", "pipe:1",
        ])
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let result = command.output().map_err(|error| error.to_string())?;
    if !result.status.success() {
        return Ok(Vec::new());
    }
    let mut low = 0.0f32;
    let mut levels = Vec::new();
    for frame in result.stdout.chunks_exact(1600) {
        let mut energy = 0.0;
        let mut bass = 0.0;
        for value in frame.chunks_exact(2) {
            let sample = f32::from(i16::from_le_bytes([value[0], value[1]])) / 32768.0;
            low += 0.098 * (sample - low);
            energy += sample * sample;
            bass += low * low;
        }
        levels.push(((energy / 800.0).sqrt(), (bass / 800.0).sqrt()));
    }
    Ok(levels)
}

fn find_recap_accents(levels: &[(f32, f32)]) -> Vec<f64> {
    if levels.len() < 42 {
        return Vec::new();
    }
    let mean = |start: usize, end: usize| {
        let (energy, bass) = levels[start..end]
            .iter()
            .fold((0.0, 0.0), |(sum, low), &(level, sub)| {
                (sum + level, low + sub)
            });
        (energy / (end - start) as f32, bass / (end - start) as f32)
    };
    let mut sorted = levels.iter().map(|frame| frame.0).collect::<Vec<_>>();
    sorted.sort_unstable_by(f32::total_cmp);
    let reference = sorted[sorted.len() * 9 / 10].max(0.004);
    let mut candidates = Vec::new();
    for frame in 20..levels.len().saturating_sub(15) {
        let (before, bass_before) = mean(frame - 9, frame);
        let (after, bass_after) = mean(frame, frame + 7);
        let energy_rise = (after - before) / reference;
        let bass_rise = (bass_after - bass_before) / reference;
        let onset = (levels[frame].0 - levels[frame - 1].0
            + (levels[frame].1 - levels[frame - 1].1) * 0.6)
            / reference;
        if onset < 0.045 || after < reference * 0.32 || energy_rise + bass_rise < 0.075 {
            continue;
        }
        let score = (energy_rise + bass_rise * 0.8 + onset * 0.4) / (1.0 + frame as f32 / 2200.0);
        candidates.push((frame, score));
    }
    candidates.sort_unstable_by(|a, b| b.1.total_cmp(&a.1));
    let mut picks = Vec::<usize>::new();
    for (frame, _) in candidates {
        if picks.iter().all(|other| other.abs_diff(frame) >= 70) {
            picks.push(frame);
            if picks.len() == 3 {
                break;
            }
        }
    }
    picks.into_iter().map(|frame| frame as f64 / 10.0).collect()
}

#[cfg(test)]
mod recap_tests {
    use super::find_recap_accents;

    #[test]
    fn recap_picks_the_start_of_a_sustained_rise() {
        let mut levels = vec![(0.031, 0.006); 270];
        levels[101..].fill((0.42, 0.28));
        levels[73] = (0.25, 0.025);
        assert_eq!(find_recap_accents(&levels).first(), Some(&10.1));
    }

    #[test]
    fn recap_uses_no_onset_when_a_track_stays_level() {
        assert!(find_recap_accents(&[(0.22, 0.1); 440]).is_empty());
        assert!(find_recap_accents(&[(0.0, 0.0); 300]).is_empty());
    }
}

#[tauri::command]
pub async fn album_waveforms(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
) -> Result<std::collections::HashMap<String, RecordingSample>, String> {
    if window.label() != "main" || paths.len() > 64 {
        return Err("Недопустимый запрос сравнения треков.".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let jobs = app.state::<WaveformJobs>();
        let request = jobs.latest.load(Ordering::Relaxed);
        let mut result = std::collections::HashMap::new();
        for path in paths {
            let file = Path::new(&path);
            if !file.is_absolute() || !app.asset_protocol_scope().is_allowed(file) {
                continue;
            }
            let _decoder = jobs.decoder.lock().map_err(|error| error.to_string())?;
            let interrupted = || jobs.latest.load(Ordering::Relaxed) != request;
            if interrupted() {
                return Err("Сравнение прервано воспроизведением.".into());
            }
            let analysis = cached_analysis(&app, file, interrupted, true);
            if interrupted() {
                return Err("Сравнение прервано воспроизведением.".into());
            }
            if let Ok(analysis) = analysis {
                if !analysis.peaks.is_empty() {
                    result.insert(
                        path,
                        RecordingSample {
                            peaks: analysis.peaks,
                            pcm_hash: analysis.pcm_hash,
                        },
                    );
                }
            }
        }
        Ok(result)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn cached_analysis(
    app: &AppHandle,
    path: &Path,
    cancelled: impl Fn() -> bool,
    require_hash: bool,
) -> Result<TrackAnalysis, String> {
    let cache = cache_path(app, path, "track-analysis-v4");
    if let Some(analysis) = cache
        .as_ref()
        .and_then(|path| fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice::<TrackAnalysis>(&bytes).ok())
    {
        if !analysis.peaks.is_empty()
            && analysis.peaks.len() <= BAR_COUNT
            && (!require_hash || analysis.pcm_hash.is_some())
        {
            return Ok(analysis);
        }
    }
    let analysis = decode(path, cancelled)?;
    if !analysis.peaks.is_empty() {
        if let Some((path, bytes)) = cache.zip(serde_json::to_vec(&analysis).ok()) {
            let temp = path.with_extension(format!("{}.tmp", std::process::id()));
            if fs::write(&temp, bytes).is_ok() && fs::rename(&temp, path).is_err() {
                let _ = fs::remove_file(temp);
            }
        }
    }
    Ok(analysis)
}

fn album_loudness(blocks: &[u64]) -> Option<f32> {
    let average = |gate: f64| {
        let (sum, count) = blocks
            .iter()
            .enumerate()
            .filter_map(|(bin, count)| {
                let lufs = bin as f64 / 10.0 - 70.0;
                (*count > 0 && lufs >= gate)
                    .then(|| (10f64.powf(lufs / 10.0) * *count as f64, *count))
            })
            .fold((0.0, 0), |(sum, count), (energy, blocks)| {
                (sum + energy, count + blocks)
            });
        (count > 0).then(|| 10.0 * (sum / count as f64).log10())
    };
    average(-70.0)
        .and_then(|absolute| average(absolute - 10.0))
        .map(|lufs| lufs as f32)
}

fn cache_path(app: &AppHandle, path: &Path, namespace: &str) -> Option<PathBuf> {
    let metadata = fs::metadata(path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    let mut hash = DefaultHasher::new();
    path.hash(&mut hash);
    metadata.len().hash(&mut hash);
    metadata.modified().ok()?.hash(&mut hash);
    let directory = app.path().app_cache_dir().ok()?.join(namespace);
    fs::create_dir_all(&directory).ok()?;
    Some(directory.join(format!("{:016x}.json", hash.finish())))
}

pub(crate) fn ffmpeg() -> Option<PathBuf> {
    if let Some(bundled) = env::current_exe()
        .ok()
        .and_then(|path| {
            path.parent()
                .map(|directory| directory.join("ffmpeg").join("ffmpeg.exe"))
        })
        .filter(|path| path.is_file())
    {
        return Some(bundled);
    }
    let paths = env::var_os("PATH")?;
    env::split_paths(&paths)
        .filter(|directory| directory.is_absolute())
        .map(|directory| {
            directory.join(if cfg!(windows) {
                "ffmpeg.exe"
            } else {
                "ffmpeg"
            })
        })
        .find(|path| path.is_file())
}

fn decode(path: &Path, cancelled: impl Fn() -> bool) -> Result<TrackAnalysis, String> {
    let executable = ffmpeg().ok_or("Для построения формы волны нужен FFmpeg в PATH.")?;
    let mut command = Command::new(executable);
    command
        .args([
            "-nostdin",
            "-nostats",
            "-v",
            "info",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
        ])
        .arg(path)
        .args([
            "-map",
            "0:a:0",
            "-vn",
            "-sn",
            "-dn",
            "-af",
            "ebur128=peak=true:framelog=info",
            "-ac",
            "2",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let mut output = child.stdout.take().expect("piped FFmpeg stdout");
    let log = child.stderr.take().expect("piped FFmpeg stderr");
    let measurements = std::thread::spawn(move || read_measurements(log));
    let levels = read_levels(&mut output, &cancelled);
    if cancelled() || levels.is_err() {
        let _ = child.kill();
    }
    drop(output);
    let status = child.wait().map_err(|error| error.to_string())?;
    let (integrated_lufs, true_peak_db, loudness_blocks) = measurements.join().unwrap_or_default();
    if cancelled() {
        return Ok(TrackAnalysis::default());
    }
    let (levels, pcm_hash) = levels.map_err(|error| error.to_string())?;
    if !status.success() || levels.is_empty() {
        return Err("Не удалось построить волну из звуковой дорожки.".to_owned());
    }
    Ok(TrackAnalysis {
        peaks: compact(&levels),
        integrated_lufs,
        true_peak_db,
        loudness_blocks,
        pcm_hash: Some(format!("{pcm_hash:016x}")),
        ..Default::default()
    })
}

fn read_measurements(log: impl Read) -> (Option<f32>, Option<f32>, Vec<u32>) {
    let mut integrated = None;
    let mut peak = None;
    let mut blocks = vec![0u32; 1001];
    for line in BufReader::new(log).split(b'\n').map_while(Result::ok) {
        let line = String::from_utf8_lossy(&line);
        if let Some(value) = line
            .split_once(" M:")
            .and_then(|(_, text)| text.split_whitespace().next())
            .and_then(|value| value.parse::<f32>().ok())
            .filter(|v| (-70.0..=30.0).contains(v))
        {
            blocks[((value + 70.0) * 10.0).round() as usize] += 1;
        }
        let parse = |label| {
            line.trim()
                .strip_prefix(label)?
                .split_whitespace()
                .next()?
                .parse::<f32>()
                .ok()
                .filter(|value| value.is_finite())
        };
        if let Some(value) = parse("I:").filter(|value| *value > -70.0) {
            integrated = Some(value);
        }
        if let Some(value) = parse("Peak:") {
            peak = Some(value);
        }
    }
    (integrated, peak, blocks)
}

fn read_levels(
    input: &mut impl Read,
    cancelled: impl Fn() -> bool,
) -> std::io::Result<(Vec<f32>, u64)> {
    let mut levels = Vec::new();
    let mut hash = DefaultHasher::new();
    let mut window = [0u8; WINDOW_BYTES];
    while !cancelled() {
        let mut filled = 0;
        while filled < window.len() {
            let read = input.read(&mut window[filled..])?;
            if read == 0 {
                break;
            }
            filled += read;
        }
        if filled < 2 {
            break;
        }
        hash.write(&window[..filled]);
        let mut peak = 0.0f32;
        let mut energy = 0.0;
        for bytes in window[..filled].chunks_exact(2) {
            let sample = f32::from(i16::from_le_bytes([bytes[0], bytes[1]])) / 32768.0;
            peak = peak.max(sample.abs());
            energy += sample * sample;
        }
        let rms = (energy / (filled / 2) as f32).sqrt();
        levels.push(0.55 * peak + 0.45 * rms);
        if filled < window.len() {
            break;
        }
    }
    Ok((levels, hash.finish()))
}

fn compact(levels: &[f32]) -> Vec<u8> {
    let count = levels.len().min(BAR_COUNT);
    let mut sorted = levels.to_vec();
    sorted.sort_unstable_by(f32::total_cmp);
    let ceiling = sorted[(sorted.len() - 1) * 98 / 100].max(0.005);
    (0..count)
        .map(|index| {
            let start = index * levels.len() / count;
            let end = (index + 1) * levels.len() / count;
            let peak = levels[start..end].iter().copied().fold(0.0f32, f32::max);
            ((peak / ceiling).min(1.0).powf(0.75) * 255.0).round() as u8
        })
        .collect()
}
