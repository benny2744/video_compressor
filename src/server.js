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
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration (env-driven with defaults)
const PORT = process.env.PORT || 3010;
const BASE_PATH = process.env.BASE_PATH || '/compressor';
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
const OUTPUT_DIR = process.env.OUTPUT_DIR || path.join(__dirname, '..', 'outputs');
// Root directory - all content under this path is accessible
const MAIN_ROOT_PATH = process.env.MAIN_ROOT_PATH || '/mnt/storage/Yungu Photos and Media';
// Legacy: SERVER_FOLDER_PATH kept for backward compatibility but not used for browsing
const SERVER_FOLDER_PATH = process.env.SERVER_FOLDER_PATH || path.join(MAIN_ROOT_PATH, 'Files');
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const NEXTCLOUD_REFRESH_CMD = process.env.NEXTCLOUD_REFRESH_CMD || ''; // e.g., "docker exec nextcloud php occ files:scan" or "/path/to/occ files:scan"

// Ensure directories exist
for (const dir of [UPLOAD_DIR, OUTPUT_DIR, MAIN_ROOT_PATH]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// Persistence files
const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const QUEUE_FILE = path.join(DATA_DIR, 'queue.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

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
let users = readJson(USERS_FILE, []);
let sessions = readJson(SESSIONS_FILE, {});

function persist() {
  writeJson(QUEUE_FILE, queue);
  writeJson(HISTORY_FILE, history);
  writeJson(USERS_FILE, users);
  writeJson(SESSIONS_FILE, sessions);
}

// Initialize default admin user if no users exist
if (users.length === 0) {
  const defaultPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'admin123';
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(defaultPassword, salt, 10000, 64, 'sha512').toString('hex');
  users.push({
    id: uuidv4(),
    username: 'admin',
    passwordHash: hash,
    salt: salt,
    createdAt: Date.now(),
    isAdmin: true,
    allowedFolders: ['*'] // Admin can access all folders
  });
  persist();
  console.log('Created default admin user: username=admin, password=' + defaultPassword);
}

// Helper function to check if user can access a folder
function canAccessFolder(user, folderPath) {
  if (!user) return false; // Must be logged in
  
  // Admins can access everything
  if (user.isAdmin) return true;
  
  // Normalize folder path relative to MAIN_ROOT_PATH
  const normalizedPath = path.normalize(folderPath).replace(/\\/g, '/');
  const relativeToMain = normalizedPath.startsWith(MAIN_ROOT_PATH) 
    ? normalizedPath.slice(MAIN_ROOT_PATH.length).replace(/^\/+/, '')
    : normalizedPath;
  
  // Get allowed folders (default to ['Files'] for normal users)
  const allowedFolders = user.allowedFolders || ['Files'];
  
  // Check if user has access to all folders
  if (allowedFolders.includes('*')) return true;
  
  // At root level (empty relative path), show all folders user has access to
  if (relativeToMain === '') {
    return true; // Allow seeing root, filtering happens at display level
  }
  
  // Extract first folder name from path
  const firstFolder = relativeToMain.split('/')[0];
  
  // Check if path is under Main/Files (default access for normal users)
  if (firstFolder === 'Files' || relativeToMain.startsWith('Files/')) {
    return true;
  }
  
  // Check if user has explicit permission for this folder
  for (const allowedFolder of allowedFolders) {
    const normalizedAllowed = allowedFolder.replace(/\\/g, '/').replace(/^\/+/, '');
    if (firstFolder === normalizedAllowed || relativeToMain === normalizedAllowed || relativeToMain.startsWith(normalizedAllowed + '/')) {
      return true;
    }
  }
  
  return false;
}

// Helper function to get relative path from MAIN_ROOT_PATH
function getRelativePathFromMain(absolutePath) {
  const normalized = path.normalize(absolutePath);
  if (normalized.startsWith(MAIN_ROOT_PATH)) {
    return normalized.slice(MAIN_ROOT_PATH.length).replace(/^\/+/, '').replace(/\\/g, '/');
  }
  return null;
}

// Session management
function createSession(userId) {
  const sessionId = uuidv4();
  sessions[sessionId] = {
    userId,
    createdAt: Date.now(),
    expiresAt: Date.now() + (7 * 24 * 60 * 60 * 1000) // 7 days
  };
  persist();
  return sessionId;
}

function getSession(sessionId) {
  const session = sessions[sessionId];
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    delete sessions[sessionId];
    persist();
    return null;
  }
  return session;
}

function deleteSession(sessionId) {
  if (sessions[sessionId]) {
    delete sessions[sessionId];
    persist();
  }
}

// Cleanup expired sessions periodically
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [sessionId, session] of Object.entries(sessions)) {
    if (now > session.expiresAt) {
      delete sessions[sessionId];
      changed = true;
    }
  }
  if (changed) persist();
}, 60 * 60 * 1000); // Every hour

// Authentication middleware
function requireAuth(req, res, next) {
  const sessionId = req.headers['x-session-id'] || req.cookies?.sessionId;
  if (!sessionId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const session = getSession(sessionId);
  if (!session) {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
  req.userId = session.userId;
  req.user = users.find(u => u.id === session.userId);
  next();
}

function optionalAuth(req, res, next) {
  const sessionId = req.headers['x-session-id'] || req.cookies?.sessionId;
  if (sessionId) {
    const session = getSession(sessionId);
    if (session) {
      req.userId = session.userId;
      req.user = users.find(u => u.id === session.userId);
    }
  }
  next();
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
app.use(cors(ALLOWED_ORIGINS.length ? { origin: ALLOWED_ORIGINS, credentials: true } : { credentials: true }));
// Static files under base path
app.use(`${BASE_PATH}/static`, express.static(path.join(__dirname, '..', 'public')));

// Rate limit for uploads
const uploadLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60 });

// Multer storage (disk)
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const mimeType = String(file.mimetype || mime.lookup(file.originalname) || '');
    const defaultExt = mimeType.startsWith('audio/') ? '.mp3' : '.mp4';
    const ext = path.extname(file.originalname) || defaultExt;
    cb(null, `${Date.now()}-${uuidv4()}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB
  fileFilter: (req, file, cb) => {
    const mimeType = file.mimetype || mime.lookup(file.originalname) || '';
    const mt = String(mimeType);
    if (mt.startsWith('video/') || mt.startsWith('audio/') || mt === 'application/mxf') return cb(null, true);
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

router.post('/api/queue', optionalAuth, (req, res) => {
  const { sourceType, filePath, preset } = req.body || {};
  const user = req.user;
  
  if (!['upload', 'server_folder'].includes(sourceType)) return res.status(400).json({ error: 'invalid sourceType' });
  if (!filePath || !preset) return res.status(400).json({ error: 'filePath and preset required' });
  const validPresets = ['low', 'medium', 'high', '15mbps', '20mbps', '25mbps', 'audio_32kbps', 'audio_64kbps', 'audio_128kbps'];
  if (!validPresets.includes(preset)) return res.status(400).json({ error: 'invalid preset' });
  
  // High-quality presets (15mbps, 20mbps, 25mbps) require authentication
  if (['15mbps', '20mbps', '25mbps'].includes(preset) && !req.user) {
    return res.status(401).json({ error: 'Authentication required for high-quality presets' });
  }

  let absolutePath;
  if (sourceType === 'upload') {
    absolutePath = path.resolve(UPLOAD_DIR, path.basename(filePath));
    if (!absolutePath.startsWith(UPLOAD_DIR)) {
      return res.status(400).json({ error: 'invalid file path' });
    }
  } else {
    // Server folder - resolve relative to MAIN_ROOT_PATH
    const normalized = path.normalize(filePath).replace(/^(\.\.(\/|\\|$))+/g, '').replace(/^[\/\\]+/, '');
    absolutePath = path.join(MAIN_ROOT_PATH, normalized);
    if (!absolutePath.startsWith(MAIN_ROOT_PATH)) {
      return res.status(400).json({ error: 'invalid file path' });
    }
    // Check if user has permission to access this file
    if (!user) {
      // Non-logged-in users can only access Files folder
      if (normalized && normalized !== 'Files' && !normalized.startsWith('Files/')) {
        return res.status(403).json({ error: 'Authentication required to access files outside Files folder' });
      }
    } else if (!canAccessFolder(user, absolutePath)) {
      return res.status(403).json({ error: 'Access denied to this file' });
    }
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
    userId: req.userId || null,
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

function listVideosRecursive(rootDir, relativeDir = '', maxDepth = Infinity, currentDepth = 0, includeAudio = false) {
  if (currentDepth >= maxDepth) return [];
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
        results.push(...listVideosRecursive(rootDir, rel, maxDepth, currentDepth + 1, includeAudio));
      } else if (entry.isFile()) {
        const mimeType = String(mime.lookup(entry.name) || '');
        const isMedia = includeAudio
          ? (mimeType.startsWith('video/') || mimeType.startsWith('audio/') || mimeType === 'application/mxf')
          : (mimeType.startsWith('video/') || mimeType === 'application/mxf');
        if (isMedia) {
          const s = fs.statSync(full);
          results.push({ name: entry.name, size: s.size, path: rel, isAudio: mimeType.startsWith('audio/') });
        }
      }
    } catch (e) {
      console.error(`[listVideosRecursive] Error processing entry ${entry.name}:`, e.message);
    }
  }
  return results;
}

// Authentication endpoints
router.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  
  const user = users.find(u => u.username === username);
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  
  const hash = crypto.pbkdf2Sync(password, user.salt, 10000, 64, 'sha512').toString('hex');
  if (hash !== user.passwordHash) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  
  const sessionId = createSession(user.id);
  res.json({ 
    sessionId, 
    user: { 
      id: user.id, 
      username: user.username, 
      isAdmin: user.isAdmin || false 
    } 
  });
});

router.post('/api/auth/logout', (req, res) => {
  const sessionId = req.headers['x-session-id'] || req.cookies?.sessionId;
  if (sessionId) {
    deleteSession(sessionId);
  }
  res.json({ success: true });
});

router.get('/api/auth/me', optionalAuth, (req, res) => {
  if (req.user) {
    res.json({ 
      user: { 
        id: req.user.id, 
        username: req.user.username, 
        isAdmin: req.user.isAdmin || false,
        allowedFolders: req.user.allowedFolders || ['Files']
      } 
    });
  } else {
    res.json({ user: null });
  }
});

// User management endpoints (admin only)
router.get('/api/users', requireAuth, (req, res) => {
  if (!req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  res.json(users.map(u => ({ 
    id: u.id, 
    username: u.username, 
    createdAt: u.createdAt, 
    isAdmin: u.isAdmin || false,
    allowedFolders: u.allowedFolders || ['Files']
  })));
});

// Get list of folders under Main directory
router.get('/api/folders', requireAuth, (req, res) => {
  if (!req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  
  try {
    if (!fs.existsSync(MAIN_ROOT_PATH)) {
      return res.status(404).json({ error: 'Main directory not found' });
    }
    
    const entries = fs.readdirSync(MAIN_ROOT_PATH, { withFileTypes: true });
    const folders = entries
      .filter(entry => entry.isDirectory())
      .map(entry => ({
        name: entry.name,
        path: entry.name
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    
    res.json(folders);
  } catch (e) {
    console.error('[folders] Error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Update user folder permissions
router.patch('/api/users/:userId/permissions', requireAuth, (req, res) => {
  if (!req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  
  const { userId } = req.params;
  const { allowedFolders } = req.body || {};
  
  if (!Array.isArray(allowedFolders)) {
    return res.status(400).json({ error: 'allowedFolders must be an array' });
  }
  
  const user = users.find(u => u.id === userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  
  // Admins always have access to all folders
  if (user.isAdmin) {
    user.allowedFolders = ['*'];
  } else {
    user.allowedFolders = allowedFolders.length > 0 ? allowedFolders : ['Files'];
  }
  
  persist();
  res.json({ 
    id: user.id, 
    username: user.username, 
    allowedFolders: user.allowedFolders 
  });
});

router.post('/api/users', requireAuth, (req, res) => {
  if (!req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  const { username, password, isAdmin, allowedFolders } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  if (users.some(u => u.username === username)) {
    return res.status(400).json({ error: 'Username already exists' });
  }
  
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
  const user = {
    id: uuidv4(),
    username,
    passwordHash: hash,
    salt,
    createdAt: Date.now(),
    isAdmin: Boolean(isAdmin),
    allowedFolders: isAdmin ? ['*'] : (allowedFolders || ['Files']) // Default normal users to Files folder
  };
  users.push(user);
  persist();
  res.json({ 
    id: user.id, 
    username: user.username, 
    createdAt: user.createdAt, 
    isAdmin: user.isAdmin,
    allowedFolders: user.allowedFolders
  });
});

router.delete('/api/users/:userId', requireAuth, (req, res) => {
  if (!req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  const { userId } = req.params;
  if (userId === req.user.id) {
    return res.status(400).json({ error: 'Cannot delete your own account' });
  }
  const idx = users.findIndex(u => u.id === userId);
  if (idx === -1) {
    return res.status(404).json({ error: 'User not found' });
  }
  users.splice(idx, 1);
  persist();
  res.json({ success: true });
});

// Directory browsing endpoint
router.get('/api/server-folder/browse', optionalAuth, (req, res) => {
  try {
    const { dir = '' } = req.query;
    const user = req.user;
    
    // Non-logged-in users can only access Files folder
    if (!user) {
      const normalized = dir ? path.normalize(dir).replace(/^(\.\.(\/|\\|$))+/g, '').replace(/^[\/\\]+/, '') : '';
      if (normalized && normalized !== 'Files' && !normalized.startsWith('Files/')) {
        return res.status(403).json({ error: 'Authentication required to access folders outside Files' });
      }
    }
    
    // Determine base path - if dir is empty, start from Main root, otherwise resolve relative to Main
    let basePath = MAIN_ROOT_PATH;
    let relativePath = '';
    
    if (dir && dir !== '' && dir !== '/') {
      const normalized = path.normalize(dir).replace(/^(\.\.(\/|\\|$))+/g, '').replace(/^[\/\\]+/, '');
      relativePath = normalized;
      basePath = path.join(MAIN_ROOT_PATH, normalized);
    }
    
    // Check if path is within Main directory
    if (!basePath.startsWith(MAIN_ROOT_PATH)) {
      return res.status(400).json({ error: 'Invalid path - must be under Main directory' });
    }
    
    // Check if user has permission to access this folder
    if (!user) {
      // Non-logged-in users can only access Files folder
      if (relativePath && relativePath !== 'Files' && !relativePath.startsWith('Files/')) {
        return res.status(403).json({ error: 'Authentication required to access folders outside Files' });
      }
    } else if (!canAccessFolder(user, basePath)) {
      return res.status(403).json({ error: 'Access denied to this folder' });
    }
    
    if (!fs.existsSync(basePath)) {
      return res.status(404).json({ error: 'Directory not found' });
    }
    
    const entries = fs.readdirSync(basePath, { withFileTypes: true });
    const result = {
      path: relativePath || '/',
      directories: [],
      files: []
    };
    
    for (const entry of entries) {
      const fullPath = path.join(basePath, entry.name);
      try {
        const stats = fs.statSync(fullPath);
        if (entry.isDirectory()) {
          const dirPath = relativePath ? path.join(relativePath, entry.name) : entry.name;
          const normalizedDirPath = dirPath.replace(/\\/g, '/');
          
          // At root level, show folders based on user permissions
          if (relativePath === '') {
            if (!user) {
              // Non-logged-in users can only see Files folder
              if (entry.name === 'Files') {
                result.directories.push({
                  name: entry.name,
                  path: normalizedDirPath
                });
              }
            } else {
              // Root level - show folders user has access to
              const allowedFolders = user.allowedFolders || ['Files'];
              if (user.isAdmin || allowedFolders.includes('*')) {
                // Admin or full access - show all folders
                result.directories.push({
                  name: entry.name,
                  path: normalizedDirPath
                });
              } else {
                // Normal user - only show folders they have permission for
                if (allowedFolders.includes(entry.name)) {
                  result.directories.push({
                    name: entry.name,
                    path: normalizedDirPath
                  });
                }
              }
            }
          } else {
            // Subdirectory - check if user can access
            if (!user) {
              // Non-logged-in users can access Files and subdirectories
              if (relativePath === 'Files' || relativePath.startsWith('Files/')) {
                result.directories.push({
                  name: entry.name,
                  path: normalizedDirPath
                });
              }
            } else if (canAccessFolder(user, fullPath)) {
              result.directories.push({
                name: entry.name,
                path: normalizedDirPath
              });
            }
          }
        } else if (entry.isFile()) {
          const mimeType = String(mime.lookup(entry.name) || '');
          const isAudioMode = req.query.mode === 'audio';
          const isMedia = isAudioMode
            ? (mimeType.startsWith('video/') || mimeType.startsWith('audio/') || mimeType === 'application/mxf')
            : (mimeType.startsWith('video/') || mimeType === 'application/mxf');
          if (isMedia) {
            const filePath = relativePath ? path.join(relativePath, entry.name) : entry.name;
            result.files.push({
              name: entry.name,
              path: filePath.replace(/\\/g, '/'),
              size: stats.size,
              modified: stats.mtimeMs,
              isAudio: mimeType.startsWith('audio/'),
            });
          }
        }
      } catch (e) {
        console.warn(`[browse] Error reading ${entry.name}:`, e.message);
      }
    }
    
    // Sort directories and files
    result.directories.sort((a, b) => a.name.localeCompare(b.name));
    result.files.sort((a, b) => a.name.localeCompare(b.name));
    
    res.json(result);
  } catch (e) {
    console.error('[browse] Error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.get('/api/server-folder', optionalAuth, (req, res) => {
  // Recursively list video (and optionally audio) files - filtered by user permissions
  try {
    const user = req.user;
    const includeAudio = req.query.mode === 'audio';
    
    // Non-logged-in users can only access Files folder
    const isGuest = !user;
    
    console.log(`[server-folder] Listing media for user: ${isGuest ? 'guest' : user.username}, includeAudio: ${includeAudio}`);
    
    // Get all accessible folders for this user
    const accessibleFolders = [];
    
    if (isGuest) {
      // Guests can only access Files folder
      const filesPath = path.join(MAIN_ROOT_PATH, 'Files');
      if (fs.existsSync(filesPath)) {
        accessibleFolders.push(filesPath);
      }
    } else {
      const allowedFolders = user.allowedFolders || ['Files'];
      
      if (user.isAdmin || allowedFolders.includes('*')) {
        // Admin or full access - list all folders under Main
        if (fs.existsSync(MAIN_ROOT_PATH)) {
          const entries = fs.readdirSync(MAIN_ROOT_PATH, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.isDirectory()) {
              accessibleFolders.push(path.join(MAIN_ROOT_PATH, entry.name));
            }
          }
        }
      } else {
        // Normal users - only access allowed folders
        for (const folder of allowedFolders) {
          const folderPath = path.join(MAIN_ROOT_PATH, folder);
          if (fs.existsSync(folderPath)) {
            accessibleFolders.push(folderPath);
          }
        }
      }
    }
    
    // Collect files from all accessible folders
    const allFiles = [];
    for (const folderPath of accessibleFolders) {
      const files = listVideosRecursive(folderPath, '', Infinity, 0, includeAudio);
      for (const file of files) {
        const fullPath = path.join(folderPath, file.path);
        const relativePath = path.relative(MAIN_ROOT_PATH, fullPath).replace(/\\/g, '/');
        allFiles.push({
          ...file,
          path: relativePath
        });
      }
    }
    
    console.log(`[server-folder] Found ${allFiles.length} media file(s) for user ${isGuest ? 'guest' : user.username}`);
    res.json(allFiles);
  } catch (e) {
    console.error('[server-folder] Error:', e.message, e.stack);
    res.status(500).json({ error: e.message });
  }
});

function resolveServerFolderPath(relativePath) {
  if (!relativePath || typeof relativePath !== 'string') throw new Error('file path required');
  const normalized = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/g, '').replace(/^[\/\\]+/, '');
  const absolutePath = path.join(MAIN_ROOT_PATH, normalized);
  if (!absolutePath.startsWith(MAIN_ROOT_PATH)) {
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

router.get('/api/server-folder/file-info', optionalAuth, async (req, res) => {
  try {
    const { filePath } = req.query;
    const user = req.user;
    
    // Non-logged-in users can only access Files folder
    if (!user) {
      const normalized = path.normalize(filePath).replace(/^(\.\.(\/|\\|$))+/g, '').replace(/^[\/\\]+/, '');
      if (normalized && normalized !== 'Files' && !normalized.startsWith('Files/')) {
        return res.status(403).json({ error: 'Authentication required to access files outside Files folder' });
      }
    }
    
    if (!filePath) return res.status(400).json({ error: 'filePath required' });
    
    // Resolve path relative to MAIN_ROOT_PATH
    const normalized = path.normalize(filePath).replace(/^(\.\.(\/|\\|$))+/g, '').replace(/^[\/\\]+/, '');
    const absolutePath = path.join(MAIN_ROOT_PATH, normalized);
    
    // Check if path is within Main directory
    if (!absolutePath.startsWith(MAIN_ROOT_PATH)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    
    // Check if user has permission to access this file
    if (!canAccessFolder(user, absolutePath)) {
      return res.status(403).json({ error: 'Access denied to this file' });
    }
    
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
  const info = { 
    rootPath: MAIN_ROOT_PATH, 
    legacyPath: SERVER_FOLDER_PATH,
    exists: false, 
    readable: false, 
    fileCount: 0,
    folderCount: 0
  };
  try {
    if (fs.existsSync(MAIN_ROOT_PATH)) {
      const entries = fs.readdirSync(MAIN_ROOT_PATH, { withFileTypes: true });
      info.exists = true;
      info.readable = true;
      info.fileCount = entries.filter(e => e.isFile()).length;
      info.folderCount = entries.filter(e => e.isDirectory()).length;
    }
  } catch (e) {
    try {
      info.exists = fs.existsSync(MAIN_ROOT_PATH);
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
  const validPresets = ['low', 'medium', 'high', '15mbps', '20mbps', '25mbps', 'audio_32kbps', 'audio_64kbps', 'audio_128kbps'];
  if (!validPresets.includes(preset)) return res.status(400).json({ error: 'invalid preset' });
  
  // High-quality presets (15mbps, 20mbps, 25mbps) require authentication
  if (['15mbps', '20mbps', '25mbps'].includes(preset) && !req.user) {
    return res.status(401).json({ error: 'Authentication required for high-quality presets' });
  }

  // Audio preset estimation
  const audioPresetBitrates = { audio_32kbps: 32, audio_64kbps: 64, audio_128kbps: 128 };
  if (audioPresetBitrates[preset] !== undefined) {
    const bitrateKbps = audioPresetBitrates[preset];
    let estimated, estimatedDuration;
    if (duration) {
      const durationSec = parseFloat(duration);
      estimated = Math.round((bitrateKbps * 1000 * durationSec) / 8);
      estimatedDuration = durationSec;
    } else {
      // Assume source ~128kbps average audio when no duration info
      estimated = Math.round(size * (bitrateKbps / 128));
      estimatedDuration = (size * 8) / (128 * 1000);
    }
    // Audio encoding is very fast (~0.05x realtime for libmp3lame)
    const estimatedTimeSeconds = Math.max(3, Math.round(estimatedDuration * 0.05));
    const reduction = ((1 - (estimated / size)) * 100).toFixed(0);
    return res.json({ estimated, original: size, reduction, estimatedTimeSeconds });
  }
  
  // If we have duration and bitrate, calculate more accurate estimates
  let estimated, estimatedDuration, estimatedTimeSeconds;
  
  if (duration && bitRate) {
    const durationSec = parseFloat(duration);
    const targetBitrates = { 
      low: 3 * 1024 * 1024, 
      medium: 8 * 1024 * 1024, 
      high: 12 * 1024 * 1024,
      '15mbps': 15 * 1024 * 1024,
      '20mbps': 20 * 1024 * 1024,
      '25mbps': 25 * 1024 * 1024
    }; // in bits per second
    const targetBitrate = targetBitrates[preset];
    
    // Calculate estimated size based on target bitrate and duration
    estimated = Math.round((targetBitrate * durationSec) / 8);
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
  const encodingSpeedMultipliers = { 
    low: 0.15, 
    medium: 0.2, 
    high: 0.25,
    '15mbps': 0.35,
    '20mbps': 0.4,
    '25mbps': 0.45
  };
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
  // Audio-only presets — output MP3 mono, normalized
  const audioPresetBitrates = { audio_32kbps: '32k', audio_64kbps: '64k', audio_128kbps: '128k' };
  if (audioPresetBitrates[preset]) {
    return [
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', audioPresetBitrates[preset],
      '-ac', '1',
      '-af', 'loudnorm',
    ];
  }

  // Common params
  // useNvencOverride allows forcing CPU encoding even if NVENC is detected
  const useNvenc = useNvencOverride !== null ? useNvencOverride : 
                    (String(process.env.USE_NVENC || 'true').toLowerCase() !== 'false' && nvencAvailable);
  
  // High-quality presets use slower encoding for better quality
  const isHighQualityPreset = ['15mbps', '20mbps', '25mbps'].includes(preset);
  
  const common = useNvenc ? [
    '-c:v', 'h264_nvenc',
    '-preset', isHighQualityPreset ? 'p1' : 'p4',  // p1 = slowest/best quality, p4 = balanced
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
    '-preset', isHighQualityPreset ? 'slow' : 'medium',  // slow = better quality, medium = balanced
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
  if (preset === 'high') {
    return useNvenc ? [...common, '-b:v', '12M', '-maxrate', '18M', '-bufsize', '36M'] : [...common, '-b:v', '12M', '-maxrate', '18M', '-bufsize', '36M'];
  }
  if (preset === '15mbps') {
    return useNvenc ? [...common, '-b:v', '15M', '-maxrate', '22.5M', '-bufsize', '45M'] : [...common, '-b:v', '15M', '-maxrate', '22.5M', '-bufsize', '45M'];
  }
  if (preset === '20mbps') {
    return useNvenc ? [...common, '-b:v', '20M', '-maxrate', '30M', '-bufsize', '60M'] : [...common, '-b:v', '20M', '-maxrate', '30M', '-bufsize', '60M'];
  }
  if (preset === '25mbps') {
    return useNvenc ? [...common, '-b:v', '25M', '-maxrate', '37.5M', '-bufsize', '75M'] : [...common, '-b:v', '25M', '-maxrate', '37.5M', '-bufsize', '75M'];
  }
  return common;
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

  // Extract the relative path from MAIN_ROOT_PATH for Nextcloud scan
  // Files can be saved anywhere under MAIN_ROOT_PATH (e.g., /mnt/storage/Yungu Photos and Media/)
  // Nextcloud path format: /username/files/Main/[relative_path]
  let relativePath = '';
  if (filePath.startsWith(MAIN_ROOT_PATH)) {
    relativePath = filePath.slice(MAIN_ROOT_PATH.length).replace(/^\//, '').replace(/\\/g, '/');
  } else {
    // Fallback: if path doesn't start with MAIN_ROOT_PATH, try SERVER_FOLDER_PATH
    if (filePath.startsWith(SERVER_FOLDER_PATH)) {
      relativePath = filePath.slice(SERVER_FOLDER_PATH.length).replace(/^\//, '').replace(/\\/g, '/');
    } else {
      console.warn(`[Nextcloud] File path ${filePath} is not under MAIN_ROOT_PATH or SERVER_FOLDER_PATH`);
      return;
    }
  }
  
  // Construct Nextcloud path format
  // External storage is mounted at /Main for user "benny"
  // So path becomes: /benny/files/Main/[relative_path]
  const NEXTCLOUD_USER = process.env.NEXTCLOUD_USER || 'benny';
  const nextcloudPath = `/${NEXTCLOUD_USER}/files/Main/${relativePath}`;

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

  // Map preset to filename suffix
  const isAudioPreset = ['audio_32kbps', 'audio_64kbps', 'audio_128kbps'].includes(task.preset);
  const presetToSuffix = {
    'low': '3mps',
    'medium': '8mps',
    'high': '12mps',
    '15mbps': '15mps',
    '20mbps': '20mps',
    '25mbps': '25mps',
    'audio_32kbps': '32kbps',
    'audio_64kbps': '64kbps',
    'audio_128kbps': '128kbps',
  };
  const suffix = presetToSuffix[task.preset] || task.preset;

  const srcExt = path.extname(task.originalFilename) || (isAudioPreset ? '.mp3' : '.mp4');
  const outExt = isAudioPreset ? '.mp3' : srcExt;
  const originalNameWithoutExt = path.basename(task.originalFilename, srcExt);
  
  // For server folder files, save in the same directory as the input file with original name + suffix
  // For uploaded files, save to OUTPUT_DIR with timestamp
  let outPath;
  if (task.sourceType === 'server_folder') {
    const inputDir = path.dirname(task.filePath);
    const outputFilename = `${originalNameWithoutExt}_${suffix}${outExt}`;
    outPath = path.join(inputDir, outputFilename);
  } else {
    // Direct upload - save to OUTPUT_DIR with timestamp
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hour = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    const sec = String(now.getSeconds()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}_${hour}-${min}-${sec}`;
    outPath = path.join(OUTPUT_DIR, `${dateStr}_${task.preset}${outExt}`);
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


