import fs from 'fs';
import path from 'path';
import http from 'http';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { Server as SocketIOServer } from 'socket.io';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { spawn } from 'child_process';
import mime from 'mime-types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration (env-driven with defaults)
const PORT = process.env.PORT || 3010;
const BASE_PATH = process.env.BASE_PATH || '/compressor';
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
const OUTPUT_DIR = process.env.OUTPUT_DIR || path.join(__dirname, '..', 'outputs');
const SERVER_FOLDER_PATH = process.env.SERVER_FOLDER_PATH || '/mnt/storage/Yungu Photos and Media/Files';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const NEXTCLOUD_REFRESH_CMD = process.env.NEXTCLOUD_REFRESH_CMD || ''; // e.g., "docker exec nextcloud php occ files:scan" or "/path/to/occ files:scan"

// Ensure directories exist
for (const dir of [UPLOAD_DIR, OUTPUT_DIR, SERVER_FOLDER_PATH]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// Persistence files
const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const QUEUE_FILE = path.join(DATA_DIR, 'queue.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

let queue = readJson(QUEUE_FILE, []);
let history = readJson(HISTORY_FILE, []);

function persist() {
  writeJson(QUEUE_FILE, queue);
  writeJson(HISTORY_FILE, history);
}

// Express app and HTTP server
const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: ALLOWED_ORIGINS.length ? { origin: ALLOWED_ORIGINS } : undefined,
  path: `${BASE_PATH}/socket.io`,
});

// Middleware
app.set('trust proxy', true); // Trust proxy headers from nginx
app.use(express.json({ limit: '10mb' }));
app.use(cors(ALLOWED_ORIGINS.length ? { origin: ALLOWED_ORIGINS } : {}));
// Static files under base path
app.use(`${BASE_PATH}/static`, express.static(path.join(__dirname, '..', 'public')));

// Rate limit for uploads
const uploadLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60 });

// Multer storage (disk)
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `${Date.now()}-${uuidv4()}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB
  fileFilter: (req, file, cb) => {
    const mimeType = file.mimetype || mime.lookup(file.originalname) || '';
    if (String(mimeType).startsWith('video/')) return cb(null, true);
    cb(null, false);
  },
});

// Utility: broadcast helpers
function broadcastQueue() {
  io.emit('queue:updated', queue);
}
function broadcastTaskStatus(task) {
  io.emit('task:status', { id: task.id, status: task.status, error: task.error || null });
}
function broadcastTaskProgress(task, progress) {
  io.emit('task:progress', { id: task.id, ...progress });
}

// Router mounted under base path
const router = express.Router();

// API endpoints
router.get('/api/queue', (req, res) => {
  res.json(queue);
});

router.post('/api/queue', (req, res) => {
  const { sourceType, filePath, preset } = req.body || {};
  if (!['upload', 'server_folder'].includes(sourceType)) return res.status(400).json({ error: 'invalid sourceType' });
  if (!filePath || !preset) return res.status(400).json({ error: 'filePath and preset required' });
  if (!['low', 'medium', 'high'].includes(preset)) return res.status(400).json({ error: 'invalid preset' });

  const absolutePath = sourceType === 'upload' ? path.resolve(UPLOAD_DIR, path.basename(filePath)) : path.resolve(SERVER_FOLDER_PATH, filePath);
  if (!absolutePath.startsWith(sourceType === 'upload' ? UPLOAD_DIR : SERVER_FOLDER_PATH)) {
    return res.status(400).json({ error: 'invalid file path' });
  }
  if (!fs.existsSync(absolutePath)) return res.status(404).json({ error: 'file not found' });

  const stat = fs.statSync(absolutePath);
  const id = uuidv4();
  const task = {
    id,
    sourceType,
    filePath: absolutePath,
    originalFilename: path.basename(absolutePath),
    preset,
    status: 'Queued',
    progress: 0,
    originalSize: stat.size,
    outputPath: null,
    createdAt: Date.now(),
    startedAt: null,
    completedAt: null,
    error: null,
  };
  queue.push(task);
  persist();
  broadcastQueue();
  res.json(task);
  maybeStartWorker();
});

router.delete('/api/queue/:taskId', (req, res) => {
  const { taskId } = req.params;
  const idx = queue.findIndex(t => t.id === taskId);
  if (idx === -1) return res.status(404).json({ error: 'task not found' });
  
  const task = queue[idx];
  
  // If task is processing, cancel the ffmpeg process
  if (task.status === 'Processing') {
    const process = activeProcesses.get(taskId);
    if (process) {
      try {
        process.kill('SIGTERM');
        console.log(`[Task ${taskId}] Cancelled processing task`);
      } catch (err) {
        console.error(`[Task ${taskId}] Error killing process:`, err);
      }
      activeProcesses.delete(taskId);
    }
    
    // Clean up partial output file if it exists
    if (task.outputPath && fs.existsSync(task.outputPath)) {
      try {
        fs.unlinkSync(task.outputPath);
      } catch (err) {
        console.error(`[Task ${taskId}] Error cleaning up output file:`, err);
      }
    }
    
    // Mark as cancelled and move to history
    task.status = 'Failed';
    task.error = 'Cancelled by user';
    task.completedAt = Date.now();
    history.unshift(task);
    queue = queue.filter(t => t.id !== taskId);
    workerActive = false; // Reset worker state so next task can start
    maybeStartWorker(); // Start next task if available
  } else if (task.status === 'Queued') {
    // Simple removal for queued tasks
    queue.splice(idx, 1);
  } else {
    return res.status(400).json({ error: 'task cannot be deleted in current state' });
  }
  
  persist();
  broadcastQueue();
  res.json(task);
});

router.patch('/api/queue/reorder', (req, res) => {
  const { fromIndex, toIndex } = req.body || {};
  if (typeof fromIndex !== 'number' || typeof toIndex !== 'number') return res.status(400).json({ error: 'invalid indices' });
  if (fromIndex < 0 || fromIndex >= queue.length || toIndex < 0 || toIndex >= queue.length) return res.status(400).json({ error: 'out of bounds' });
  const [item] = queue.splice(fromIndex, 1);
  queue.splice(toIndex, 0, item);
  persist();
  broadcastQueue();
  res.json(queue);
});

router.get('/api/tasks/:taskId', (req, res) => {
  const task = queue.find(t => t.id === req.params.taskId) || history.find(t => t.id === req.params.taskId);
  if (!task) return res.status(404).json({ error: 'not found' });
  res.json(task);
});

router.get('/api/tasks/:taskId/download', (req, res) => {
  const task = queue.find(t => t.id === req.params.taskId) || history.find(t => t.id === req.params.taskId);
  if (!task || task.status !== 'Completed' || !task.outputPath || !fs.existsSync(task.outputPath)) return res.status(404).json({ error: 'not available' });
  res.download(task.outputPath, path.basename(task.outputPath));
});

// History APIs
router.get('/api/history', (req, res) => {
  res.json(history);
});

router.delete('/api/history/:taskId', (req, res) => {
  const idx = history.findIndex(t => t.id === req.params.taskId);
  if (idx === -1) return res.status(404).json({ error: 'not found' });
  const [removed] = history.splice(idx, 1);
  persist();
  broadcastQueue();
  res.json(removed);
});

function listVideosRecursive(rootDir, relativeDir = '') {
  const results = [];
  const dir = path.join(rootDir, relativeDir);
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    console.error(`[listVideosRecursive] Error reading directory ${dir}:`, e.message);
    return results;
  }
  for (const entry of entries) {
    const rel = path.join(relativeDir, entry.name);
    const full = path.join(rootDir, rel);
    try {
      if (entry.isDirectory()) {
        results.push(...listVideosRecursive(rootDir, rel));
      } else if (entry.isFile()) {
        const mimeType = mime.lookup(entry.name) || '';
        if (String(mimeType).startsWith('video/')) {
          const s = fs.statSync(full);
          results.push({ name: entry.name, size: s.size, path: rel });
        }
      }
    } catch (e) {
      console.error(`[listVideosRecursive] Error processing entry ${entry.name}:`, e.message);
    }
  }
  return results;
}

router.get('/api/server-folder', (req, res) => {
  // Recursively list video files under SERVER_FOLDER_PATH
  try {
    console.log(`[server-folder] Listing videos in: ${SERVER_FOLDER_PATH}`);
    const files = listVideosRecursive(SERVER_FOLDER_PATH, '');
    console.log(`[server-folder] Found ${files.length} video file(s)`);
    res.json(files);
  } catch (e) {
    console.error('[server-folder] Error:', e.message, e.stack);
    res.status(500).json({ error: e.message });
  }
});

function resolveServerFolderPath(relativePath) {
  if (!relativePath || typeof relativePath !== 'string') throw new Error('file path required');
  const normalized = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/g, '');
  const absolutePath = path.join(SERVER_FOLDER_PATH, normalized);
  if (!absolutePath.startsWith(SERVER_FOLDER_PATH)) {
    throw new Error('invalid path');
  }
  return { absolutePath, normalized };
}

async function getVideoMetadata(videoPath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,codec_long_name,profile,width,height,bit_rate,avg_frame_rate',
      '-show_entries', 'format=duration,bit_rate,size,format_name',
      '-of', 'json',
      videoPath,
    ];
    const probe = spawn('ffprobe', args);
    let output = '';
    let errorOutput = '';

    probe.stdout.on('data', (data) => { output += data.toString(); });
    probe.stderr.on('data', (data) => { errorOutput += data.toString(); });

    probe.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(errorOutput.trim() || 'ffprobe failed'));
      }
      try {
        const parsed = JSON.parse(output || '{}');
        const stream = Array.isArray(parsed.streams) ? parsed.streams[0] : null;
        const format = parsed.format || {};
        const durationSeconds = format.duration ? parseFloat(format.duration) : null;
        const formatBitrate = format.bit_rate ? parseInt(format.bit_rate, 10) : null;
        const streamBitrate = stream && stream.bit_rate ? parseInt(stream.bit_rate, 10) : null;
        const bitRate = formatBitrate || streamBitrate || null;
        let frameRate = null;
        if (stream && stream.avg_frame_rate && stream.avg_frame_rate.includes('/')) {
          const [num, den] = stream.avg_frame_rate.split('/').map(v => parseFloat(v));
          if (num && den) frameRate = num / den;
        }
        resolve({
          durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : null,
          bitRate: Number.isFinite(bitRate) ? bitRate : null,
          codecName: stream?.codec_name || null,
          codecLongName: stream?.codec_long_name || null,
          profile: stream?.profile || null,
          width: stream?.width || null,
          height: stream?.height || null,
          frameRate: Number.isFinite(frameRate) ? frameRate : null,
          formatName: format?.format_name || null,
          size: format?.size ? parseInt(format.size, 10) : null,
        });
      } catch (err) {
        reject(err);
      }
    });

    probe.on('error', (err) => {
      reject(err);
    });
  });
}

router.get('/api/server-folder/file-info', async (req, res) => {
  try {
    const { filePath } = req.query;
    if (!filePath) return res.status(400).json({ error: 'filePath required' });
    const { absolutePath, normalized } = resolveServerFolderPath(filePath);
    if (!fs.existsSync(absolutePath)) return res.status(404).json({ error: 'file not found' });
    const stats = fs.statSync(absolutePath);
    const metadata = await getVideoMetadata(absolutePath);
    res.json({
      path: normalized,
      name: path.basename(absolutePath),
      size: stats.size,
      durationSeconds: metadata.durationSeconds,
      bitRate: metadata.bitRate,
      codecName: metadata.codecName,
      codecLongName: metadata.codecLongName,
      profile: metadata.profile,
      width: metadata.width,
      height: metadata.height,
      frameRate: metadata.frameRate,
      formatName: metadata.formatName,
    });
  } catch (err) {
    console.error('[server-folder/file-info] Error:', err.message);
    res.status(500).json({ error: err.message || 'failed to read file info' });
  }
});

// Diagnostics for server folder path (non-breaking addition)
router.get('/api/server-folder-info', (req, res) => {
  const info = { path: SERVER_FOLDER_PATH, exists: false, readable: false, fileCount: 0 };
  try {
    const entries = fs.readdirSync(SERVER_FOLDER_PATH);
    info.exists = true;
    info.readable = true;
    info.fileCount = entries.length;
  } catch (e) {
    try {
      info.exists = fs.existsSync(SERVER_FOLDER_PATH);
    } catch {}
  }
  res.json(info);
});

// Outputs browser
router.get('/api/outputs', (req, res) => {
  try {
    const entries = fs.readdirSync(OUTPUT_DIR);
    const files = entries.map(name => {
      const full = path.join(OUTPUT_DIR, name);
      const s = fs.statSync(full);
      return s.isFile() ? { name, size: s.size } : null;
    }).filter(Boolean);
    res.json(files);
  } catch {
    res.json([]);
  }
});

router.get('/api/outputs/download', (req, res) => {
  const { file } = req.query;
  if (!file || typeof file !== 'string') return res.status(400).json({ error: 'file required' });
  const full = path.resolve(OUTPUT_DIR, file);
  if (!full.startsWith(OUTPUT_DIR)) return res.status(400).json({ error: 'invalid path' });
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'not found' });
  res.download(full, path.basename(full));
});

router.get('/api/estimate-size', (req, res) => {
  const { originalSize, preset, duration, bitRate } = req.query;
  if (!originalSize || !preset) return res.status(400).json({ error: 'originalSize and preset required' });
  const size = parseInt(originalSize, 10);
  if (isNaN(size)) return res.status(400).json({ error: 'invalid size' });
  if (!['low', 'medium', 'high'].includes(preset)) return res.status(400).json({ error: 'invalid preset' });
  
  // If we have duration and bitrate, calculate more accurate estimates
  let estimated, estimatedDuration, estimatedTimeSeconds;
  
  if (duration && bitRate) {
    const durationSec = parseFloat(duration);
    const originalBitrate = parseFloat(bitRate);
    const targetBitrates = { low: 3 * 1024 * 1024, medium: 8 * 1024 * 1024, high: 12 * 1024 * 1024 }; // in bits per second
    const targetBitrate = targetBitrates[preset];
    
    // Calculate estimated size based on target bitrate and duration
    estimated = Math.round((targetBitrate * durationSec) / 8); // Add audio ~160kbps
    const audioSize = Math.round((160 * 1024 * durationSec) / 8);
    estimated += audioSize;
    
    estimatedDuration = durationSec;
  } else {
    // Fallback: use generic estimates based on file size
    const estimates = { low: 0.2, medium: 0.5, high: 0.75 };
    estimated = Math.round(size * estimates[preset]);
    
    // Estimate duration from file size (assuming average bitrate of ~12 Mbps)
    const estimatedBitrate = 12 * 1024 * 1024;
    estimatedDuration = (size * 8) / estimatedBitrate;
  }
  
  // NVENC encoding time estimates (fraction of video duration)
  const encodingSpeedMultipliers = { low: 0.15, medium: 0.2, high: 0.25 };
  estimatedTimeSeconds = estimatedDuration * encodingSpeedMultipliers[preset];
  
  const reduction = ((1 - (estimated / size)) * 100).toFixed(0);
  
  res.json({ 
    estimated, 
    original: size, 
    reduction,
    estimatedTimeSeconds: Math.max(5, Math.round(estimatedTimeSeconds))
  });
});

router.delete('/api/outputs/:file', (req, res) => {
  const { file } = req.params;
  if (!file || typeof file !== 'string') return res.status(400).json({ error: 'file required' });
  const full = path.resolve(OUTPUT_DIR, file);
  if (!full.startsWith(OUTPUT_DIR)) return res.status(400).json({ error: 'invalid path' });
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'not found' });
  try {
    fs.unlinkSync(full);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'failed to delete' });
  }
});

router.post('/api/upload', uploadLimiter, upload.array('files', 20), async (req, res) => {
  const files = [];
  for (const f of req.files || []) {
    const filePath = path.join(UPLOAD_DIR, f.filename);
    const fileInfo = { storedPath: f.filename, originalname: f.originalname, size: f.size };
    
    // Extract metadata for each uploaded file
    try {
      const metadata = await getVideoMetadata(filePath);
      fileInfo.metadata = {
        durationSeconds: metadata.durationSeconds,
        bitRate: metadata.bitRate,
        codecName: metadata.codecName,
        codecLongName: metadata.codecLongName,
        profile: metadata.profile,
        width: metadata.width,
        height: metadata.height,
        frameRate: metadata.frameRate,
      };
    } catch (err) {
      console.warn(`[Upload] Failed to extract metadata for ${f.filename}:`, err.message);
      // Continue without metadata - estimates will use file size only
    }
    
    files.push(fileInfo);
  }
  res.json({ files });
});

// Homepage under base path
router.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.use(BASE_PATH, router);

// Worker state
let workerActive = false;
// Track active ffmpeg processes for cancellation
const activeProcesses = new Map();

// Check NVENC availability (async check on startup)
let nvencAvailable = false;
(async () => {
  try {
    const check = spawn('ffmpeg', ['-hide_banner', '-encoders']);
    let output = '';
    check.stdout.on('data', d => { output += d.toString(); });
    check.stderr.on('data', d => { output += d.toString(); });
    await new Promise((resolve) => {
      check.on('close', () => {
        nvencAvailable = output.includes('h264_nvenc');
        // eslint-disable-next-line no-console
        console.log(`NVENC available: ${nvencAvailable}`);
        resolve();
      });
    });
  } catch {}
})();

function maybeStartWorker() {
  if (workerActive) return;
  const next = queue.find(t => t.status === 'Queued');
  if (!next) return;
  workerActive = true;
  processTask(next).finally(() => {
    workerActive = false;
    // chain next tasks
    setImmediate(() => {
      maybeStartWorker();
    });
  });
}

function ffmpegPresetArgs(preset, useNvencOverride = null) {
  // Common params
  // useNvencOverride allows forcing CPU encoding even if NVENC is detected
  const useNvenc = useNvencOverride !== null ? useNvencOverride : 
                    (String(process.env.USE_NVENC || 'true').toLowerCase() !== 'false' && nvencAvailable);
  const common = useNvenc ? [
    '-c:v', 'h264_nvenc',
    '-preset', 'p4',          // balanced quality/speed
    '-rc', 'vbr',             // variable bitrate (using newer API)
    '-tune', 'hq',            // high quality tuning
    '-multipass', 'fullres',  // two-pass encoding for better quality
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-ac', '2',
  ] : [
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-profile:v', 'high',
    '-level', '4.1',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-ac', '2',
  ];
  if (preset === 'low') {
    return useNvenc ? [...common, '-b:v', '3M', '-maxrate', '4.5M', '-bufsize', '9M'] : [...common, '-b:v', '3M', '-maxrate', '4.5M', '-bufsize', '9M'];
  }
  if (preset === 'medium') {
    return useNvenc ? [...common, '-b:v', '8M', '-maxrate', '12M', '-bufsize', '24M'] : [...common, '-b:v', '8M', '-maxrate', '12M', '-bufsize', '24M'];
  }
  return useNvenc ? [...common, '-b:v', '12M', '-maxrate', '18M', '-bufsize', '36M'] : [...common, '-b:v', '12M', '-maxrate', '18M', '-bufsize', '36M'];
}

function parseFfmpegProgress(line) {
  // Parse standard ffmpeg progress lines
  // Example keys: frame=, fps=, q=, size=, time=00:00:10.12, bitrate=, speed=1.25x
  const timeMatch = /time=(\d+):(\d+):(\d+\.\d+)/.exec(line);
  const speedMatch = /speed=([^\s]+)/.exec(line);
  let currentTimeSec = null;
  if (timeMatch) {
    const h = parseInt(timeMatch[1], 10);
    const m = parseInt(timeMatch[2], 10);
    const s = parseFloat(timeMatch[3]);
    currentTimeSec = h * 3600 + m * 60 + s;
  }
  const speed = speedMatch ? speedMatch[1] : null;
  return { currentTimeSec, speed };
}

async function triggerNextcloudRefresh(filePath) {
  if (!NEXTCLOUD_REFRESH_CMD) {
    console.log('[Nextcloud] Refresh command not configured, skipping');
    return;
  }

  // Extract the relative path from SERVER_FOLDER_PATH for Nextcloud scan
  // SERVER_FOLDER_PATH maps to /Main/Files in Nextcloud external storage
  // Nextcloud path format: /username/files/Main/Files/[relative_path]
  let relativePath = filePath;
  if (filePath.startsWith(SERVER_FOLDER_PATH)) {
    relativePath = filePath.slice(SERVER_FOLDER_PATH.length).replace(/^\//, '');
  }

  // Construct Nextcloud path format
  // External storage is mounted at /Main for user "benny"
  // So path becomes: /benny/files/Main/Files/[filename]
  const NEXTCLOUD_USER = process.env.NEXTCLOUD_USER || 'benny';
  const nextcloudPath = `/${NEXTCLOUD_USER}/files/Main/Files/${relativePath}`;

  // If NEXTCLOUD_REFRESH_CMD contains "files:scan", append the path
  // Otherwise, assume it's a full command with path already included
  const cmdParts = NEXTCLOUD_REFRESH_CMD.trim().split(/\s+/);
  const hasScanCommand = cmdParts.some(part => part.includes('files:scan'));
  
  let commandToRun;
  if (hasScanCommand && !cmdParts.some(part => part === '--path' || part.startsWith('--path='))) {
    // Command like "docker exec nextcloud php occ files:scan" - append --path
    commandToRun = `${NEXTCLOUD_REFRESH_CMD} --path="${nextcloudPath}"`;
  } else {
    // Full command provided (may already include --path or be a custom script)
    commandToRun = NEXTCLOUD_REFRESH_CMD;
  }

  return new Promise((resolve) => {
    console.log(`[Nextcloud] Triggering refresh for: ${relativePath}`);
    console.log(`[Nextcloud] Nextcloud path: ${nextcloudPath}`);
    console.log(`[Nextcloud] Command: ${commandToRun}`);
    // Use shell execution to handle complex commands like "docker exec container cmd"
    const child = spawn(commandToRun, [], { shell: true });
    let stdout = '';
    let stderr = '';
    
    child.stdout.on('data', (data) => { stdout += data.toString(); });
    child.stderr.on('data', (data) => { stderr += data.toString(); });
    
    child.on('close', (code) => {
      if (code === 0) {
        console.log(`[Nextcloud] Refresh completed successfully`);
        if (stdout.trim()) console.log(`[Nextcloud] Output: ${stdout.trim()}`);
      } else {
        console.warn(`[Nextcloud] Refresh command exited with code ${code}`);
        if (stderr) console.warn(`[Nextcloud] stderr: ${stderr}`);
      }
      resolve();
    });
    
    child.on('error', (err) => {
      console.warn(`[Nextcloud] Failed to execute refresh command: ${err.message}`);
      resolve(); // Don't fail the compression task if Nextcloud refresh fails
    });
  });
}

async function processTask(task) {
  task.status = 'Processing';
  task.startedAt = Date.now();
  broadcastTaskStatus(task);
  persist();

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hour = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const sec = String(now.getSeconds()).padStart(2, '0');
  const dateStr = `${year}-${month}-${day}_${hour}-${min}-${sec}`;
  const ext = path.extname(task.originalFilename) || '.mp4';
  
  // For server folder files, save in the same directory as the input file
  // For uploaded files, save to OUTPUT_DIR
  let outPath;
  if (task.sourceType === 'server_folder') {
    const inputDir = path.dirname(task.filePath);
    outPath = path.join(inputDir, `${dateStr}_${task.preset}${ext}`);
  } else {
    // Direct upload - save to OUTPUT_DIR
    outPath = path.join(OUTPUT_DIR, `${dateStr}_${task.preset}${ext}`);
  }
  
  // Store output path for cancellation cleanup
  task.outputPath = outPath;

  // Determine duration using ffprobe for better progress percentage
  let totalDurationSec = null;
  try {
    await new Promise((resolve, reject) => {
      const probe = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', task.filePath]);
      let out = '';
      probe.stdout.on('data', d => { out += d.toString(); });
      probe.on('close', (code) => {
        if (code === 0) {
          const val = parseFloat((out || '').trim());
          if (!Number.isNaN(val)) totalDurationSec = val;
          resolve();
        } else {
          resolve();
        }
      });
      probe.on('error', reject);
    });
  } catch {}

  // Try encoding with fallback to CPU if NVENC fails
  const tryEncode = async (useNvencAttempt) => {
    return new Promise((resolve) => {
      // Force CPU encoding if this is a retry after NVENC failure
      const originalUseNvenc = String(process.env.USE_NVENC || 'true').toLowerCase() !== 'false' && nvencAvailable;
      const useNvenc = useNvencAttempt && originalUseNvenc;
      
      const args = ['-y', '-i', task.filePath, ...ffmpegPresetArgs(task.preset, useNvenc), outPath];
      const child = spawn('ffmpeg', args);
      
      // Store process for cancellation
      activeProcesses.set(task.id, child);
      
      let stderrOutput = '';
      child.stderr.on('data', (data) => {
        const line = data.toString();
        stderrOutput += line;
        const { currentTimeSec, speed } = parseFfmpegProgress(line);
        if (currentTimeSec != null && totalDurationSec) {
          const percent = Math.max(0, Math.min(100, Math.round((currentTimeSec / totalDurationSec) * 100)));
          task.progress = percent;
          broadcastTaskProgress(task, { percent, currentTimeSec, totalDurationSec, speed });
        }
      });
      child.on('close', async (code) => {
        // Clean up process tracking
        activeProcesses.delete(task.id);
        
        if (code === 0 && fs.existsSync(outPath)) {
          const outStat = fs.statSync(outPath);
          task.status = 'Completed';
          task.outputPath = outPath;
          task.compressedSize = outStat.size;
          task.completedAt = Date.now();
          broadcastTaskStatus(task);
          // Move to history
          history.unshift(task);
          // Remove from queue
          queue = queue.filter(t => t.id !== task.id);
          broadcastQueue();
          
          // Trigger Nextcloud refresh for server folder files
          if (task.sourceType === 'server_folder') {
            await triggerNextcloudRefresh(outPath);
          }
          persist();
          resolve({ success: true });
        } else {
          // Check if it's a CUDA initialization error and we haven't retried yet
          // Look for CUDA errors or encoder errors when using NVENC
          const isCudaError = useNvencAttempt && (
            stderrOutput.includes('CUDA_ERROR_NOT_INITIALIZED') || 
            (stderrOutput.includes('Error while opening encoder') && stderrOutput.includes('h264_nvenc')) ||
            (stderrOutput.includes('cuInit') && stderrOutput.includes('failed'))
          );
          
          if (isCudaError && originalUseNvenc) {
            console.warn(`[Task ${task.id}] NVENC failed with CUDA error, retrying with CPU encoding...`);
            // Clean up failed output file if it exists
            if (fs.existsSync(outPath)) {
              try { fs.unlinkSync(outPath); } catch {}
            }
            // Retry with CPU encoding
            task.progress = 0;
            broadcastTaskStatus(task);
            resolve({ success: false, retry: true });
          } else {
            task.status = 'Failed';
            const errorMsg = `ffmpeg exited with code ${code}`;
            task.error = errorMsg;
            task.completedAt = Date.now();
            console.error(`[Task ${task.id}] Processing failed:`, errorMsg);
            console.error(`[Task ${task.id}] ffmpeg command:`, args.join(' '));
            console.error(`[Task ${task.id}] ffmpeg stderr (last 500 chars):`, stderrOutput.slice(-500));
            broadcastTaskStatus(task);
            // Keep failed task in history
            history.unshift(task);
            queue = queue.filter(t => t.id !== task.id);
            broadcastQueue();
            persist();
            resolve({ success: false, retry: false });
          }
        }
      });
      child.on('error', (err) => {
        // Clean up process tracking
        activeProcesses.delete(task.id);
        
        task.status = 'Failed';
        const errorMsg = `Failed to spawn ffmpeg: ${err.message}`;
        task.error = errorMsg;
        task.completedAt = Date.now();
        console.error(`[Task ${task.id}] Spawn error:`, err);
        broadcastTaskStatus(task);
        history.unshift(task);
        queue = queue.filter(t => t.id !== task.id);
        persist();
        broadcastQueue();
        resolve({ success: false, retry: false });
      });
    });
  };

  // First attempt with NVENC if available
  const useNvenc = String(process.env.USE_NVENC || 'true').toLowerCase() !== 'false' && nvencAvailable;
  let result = await tryEncode(useNvenc);
  
  // If NVENC failed with CUDA error, retry with CPU
  if (!result.success && result.retry) {
    result = await tryEncode(false);
  }
}

// Cleanup job: every hour
setInterval(() => {
  const now = Date.now();
  const twoDaysMs = 2 * 24 * 60 * 60 * 1000;
  // Uploaded files cleanup
  for (const name of fs.readdirSync(UPLOAD_DIR)) {
    const p = path.join(UPLOAD_DIR, name);
    try {
      const st = fs.statSync(p);
      if (st.isFile() && now - st.mtimeMs > twoDaysMs) fs.unlinkSync(p);
    } catch {}
  }
  // History cleanup (older than 2 days)
  history = history.filter(t => (now - (t.completedAt || now)) <= twoDaysMs);
  persist();
}, 60 * 60 * 1000);

io.on('connection', () => {
  // No-op; clients receive broadcasts
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Server listening on port ${PORT}`);
});


