const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const crypto = require('crypto');

const TMP_DIR = path.resolve(process.env.TMP_DIR || path.join(__dirname, '..', 'tmp'));
if (!fs.existsSync(TMP_DIR)) {
  fs.mkdirSync(TMP_DIR, { recursive: true });
}

function makeTempPath(ext) {
  const id = crypto.randomBytes(6).toString('hex');
  return path.join(TMP_DIR, `${Date.now()}-${id}.${ext}`);
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (_) {}
}

function runYtDlp(args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile('yt-dlp', args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || 'yt-dlp failed').toString().trim().split('\n').slice(-2).join(' ');
        return reject(new Error(msg));
      }
      resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
    });
  });
}

function runFfmpeg(args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error((stderr || err.message || 'ffmpeg failed').toString().slice(-200)));
      }
      resolve({ stdout, stderr });
    });
  });
}

/**
 * Download video using yt-dlp (supports TikTok, IG, YT, FB, X/Twitter).
 */
async function downloadVideo(url, maxSizeMb = 55) {
  const outTemplate = makeTempPath('%(ext)s');
  const expectedBase = outTemplate.replace('%(ext)s', '');

  try {
    await runYtDlp([
      '--no-playlist',
      '--no-warnings',
      '--max-filesize', `${maxSizeMb}M`,
      '-f', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b',
      '--merge-output-format', 'mp4',
      '-o', outTemplate,
      url
    ]);

    const files = fs.readdirSync(TMP_DIR).filter((f) => path.join(TMP_DIR, f).startsWith(expectedBase));
    if (!files.length) throw new Error('File hasil download tidak ditemukan.');
    const filePath = path.join(TMP_DIR, files[0]);
    const stats = fs.statSync(filePath);
    if (stats.size > maxSizeMb * 1024 * 1024) {
      safeUnlink(filePath);
      throw new Error(`Ukuran file terlalu besar (> ${maxSizeMb}MB).`);
    }
    return {
      filePath,
      sizeMb: (stats.size / (1024 * 1024)).toFixed(2),
      cleanup: () => safeUnlink(filePath)
    };
  } catch (err) {
    // Cleanup any partial files
    try {
      const files = fs.readdirSync(TMP_DIR).filter((f) => path.join(TMP_DIR, f).startsWith(expectedBase));
      files.forEach((f) => safeUnlink(path.join(TMP_DIR, f)));
    } catch (_) {}
    throw err;
  }
}

/**
 * Download audio as MP3 using yt-dlp.
 */
async function downloadAudio(url, maxSizeMb = 25) {
  const outPath = makeTempPath('mp3');
  try {
    await runYtDlp([
      '--no-playlist',
      '--no-warnings',
      '-x',
      '--audio-format', 'mp3',
      '--audio-quality', '5',
      '-o', outPath.replace(/\.mp3$/, '.%(ext)s'),
      url
    ]);

    if (!fs.existsSync(outPath)) {
      throw new Error('File audio hasil konversi tidak ditemukan.');
    }
    const stats = fs.statSync(outPath);
    if (stats.size > maxSizeMb * 1024 * 1024) {
      safeUnlink(outPath);
      throw new Error(`Ukuran audio terlalu besar (> ${maxSizeMb}MB).`);
    }
    return {
      filePath: outPath,
      sizeMb: (stats.size / (1024 * 1024)).toFixed(2),
      cleanup: () => safeUnlink(outPath)
    };
  } catch (err) {
    safeUnlink(outPath);
    throw err;
  }
}

/**
 * Fallback TikTok downloader via tikwm public API (no watermark) when yt-dlp fails.
 */
async function downloadTikTokFallback(url) {
  const res = await axios.get('https://www.tikwm.com/api/', {
    params: { url },
    timeout: 20000
  });
  const data = res.data && res.data.data;
  if (!data || !data.play) {
    throw new Error('TikTok API fallback gagal mengambil video.');
  }
  const videoRes = await axios.get(data.play, { responseType: 'arraybuffer', timeout: 30000 });
  const filePath = makeTempPath('mp4');
  fs.writeFileSync(filePath, Buffer.from(videoRes.data));
  return {
    filePath,
    title: data.title || 'TikTok Video',
    author: data.author?.nickname || '',
    sizeMb: (videoRes.data.byteLength / (1024 * 1024)).toFixed(2),
    cleanup: () => safeUnlink(filePath)
  };
}

/**
 * Convert an image or short video buffer into a WhatsApp WebP sticker (512x512).
 */
async function bufferToSticker(buffer, isVideo = false) {
  const inPath = makeTempPath(isVideo ? 'mp4' : 'jpg');
  const outPath = makeTempPath('webp');
  fs.writeFileSync(inPath, buffer);

  try {
    const vf = isVideo
      ? 'scale=512:512:force_original_aspect_ratio=decrease,fps=12,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000'
      : 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000';

    const args = isVideo
      ? ['-y', '-i', inPath, '-t', '7', '-vcodec', 'libwebp', '-vf', vf, '-loop', '0', '-an', '-vsync', '0', '-q:v', '60', outPath]
      : ['-y', '-i', inPath, '-vcodec', 'libwebp', '-vf', vf, '-q:v', '80', outPath];

    await runFfmpeg(args);
    const webpBuffer = fs.readFileSync(outPath);
    return webpBuffer;
  } finally {
    safeUnlink(inPath);
    safeUnlink(outPath);
  }
}

/**
 * Fallback TikTok audio (MP3) downloader via tikwm public API.
 */
async function downloadTikTokAudioFallback(url) {
  const res = await axios.get('https://www.tikwm.com/api/', {
    params: { url },
    timeout: 20000
  });
  const data = res.data && res.data.data;
  const audioUrl = data?.music || data?.music_info?.play;
  if (!audioUrl) {
    throw new Error('TikTok audio tidak ditemukan.');
  }
  const audioRes = await axios.get(audioUrl, { responseType: 'arraybuffer', timeout: 30000 });
  const filePath = makeTempPath('mp3');
  fs.writeFileSync(filePath, Buffer.from(audioRes.data));
  return {
    filePath,
    title: data.music_info?.title || data.title || 'TikTok Audio',
    sizeMb: (audioRes.data.byteLength / (1024 * 1024)).toFixed(2),
    cleanup: () => safeUnlink(filePath)
  };
}

/**
 * Convert a WhatsApp WebP sticker buffer back into a PNG image buffer.
 */
async function stickerToImage(buffer) {
  const inPath = makeTempPath('webp');
  const outPath = makeTempPath('png');
  fs.writeFileSync(inPath, buffer);
  try {
    await runFfmpeg(['-y', '-i', inPath, outPath]);
    return fs.readFileSync(outPath);
  } finally {
    safeUnlink(inPath);
    safeUnlink(outPath);
  }
}

/**
 * Convert an audio buffer (MP3/OGG/M4A/voice note) into an animated waveform WebP sticker (512x512, max 7s).
 */
async function audioToSticker(buffer) {
  const inPath = makeTempPath('ogg');
  const outPath = makeTempPath('webp');
  fs.writeFileSync(inPath, buffer);
  try {
    await runFfmpeg([
      '-y',
      '-i', inPath,
      '-t', '7',
      '-filter_complex',
      '[0:a]showwaves=s=512x512:mode=line:rate=12:colors=0x16a34a[v]',
      '-map', '[v]',
      '-vcodec', 'libwebp',
      '-loop', '0',
      '-an',
      '-vsync', '0',
      '-q:v', '60',
      outPath
    ]);
    return fs.readFileSync(outPath);
  } finally {
    safeUnlink(inPath);
    safeUnlink(outPath);
  }
}

module.exports = {
  downloadVideo,
  downloadAudio,
  downloadTikTokFallback,
  downloadTikTokAudioFallback,
  bufferToSticker,
  stickerToImage,
  audioToSticker
};
