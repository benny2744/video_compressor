# Video Compressor

A production-ready web-based video compression application with NVIDIA NVENC hardware acceleration, real-time progress tracking, and Nextcloud integration.

![Status](https://img.shields.io/badge/status-production-brightgreen)
![Version](https://img.shields.io/badge/version-1.1.0-blue)

## Features

- 🚀 **NVIDIA NVENC Hardware Acceleration** - Lightning-fast GPU-accelerated video encoding (with automatic CPU fallback)
- 📁 **Dual Input Sources** - Upload files directly (up to 2GB each) or select from server folder
- 🎬 **Quality Presets** - Choose Low (3 Mbps), Medium (8 Mbps), High (12 Mbps), or Premium (15/20/25 Mbps) quality with dynamic size estimates
- 👥 **User Management** - Admin UI for creating users and managing folder permissions
- 🔐 **Authentication** - Login/logout with session management
- 👤 **Guest Access** - Non-logged-in users can access Files folder
- 📝 **Smart Naming** - Server folder files saved with original name + mps suffix (e.g., `video_8mps.mp4`)
- 📊 **Real-time Progress** - Live progress updates via WebSocket (survives page close)
- 🔄 **Queue Management** - Multi-user queue with drag-and-drop reordering, delete queued tasks, cancel processing tasks
- 📈 **Dynamic Size Estimates** - Accurate compression estimates based on actual file encoding (bitrate, duration, codec)
- 🎞️ **File Metadata Display** - View codec, resolution, bitrate, duration, and frame rate for selected files
- ☁️ **Nextcloud Integration** - Automatic file index refresh for server folder files
- 🎯 **Professional UI** - Modern, responsive dark-themed interface with improved preset selection
- 💾 **Persistent State** - Queue survives server restarts
- 🧹 **Auto Cleanup** - Automatic cleanup of old files and task history

## Quick Start

### Prerequisites

- Docker with NVIDIA Container Toolkit
- NVIDIA GPU with NVENC support (e.g., RTX 3080)
- NVIDIA Driver 535+ with `nvidia-persistenced` properly configured

### Installation

1. **Clone and Build**
   ```bash
   git clone <repo-url>
   cd Compressor
   docker build -t video-compressor:latest .
   ```

2. **Configure Environment**
   Edit `docker-compose.yml` to set:
   - `MAIN_ROOT_PATH` - Root directory path (default: `/mnt/storage/Yungu Photos and Media`)
   - `SERVER_FOLDER_PATH` - Legacy path (default: `{MAIN_ROOT_PATH}/Files`)
   - `NEXTCLOUD_REFRESH_CMD` - (Optional) Command to refresh Nextcloud index
   - `DEFAULT_ADMIN_PASSWORD` - (Optional) Default admin password (default: `admin123`)

3. **Start the Application**
   ```bash
   docker compose up -d
   ```

4. **Access the UI**
   - Production (this host): `https://hsapp.yungu.org/compressor/`
   - Loopback probe: `http://127.0.0.1:4070/compressor`
   - Nextcloud upload links in the UI are same-origin HTTPS (`/nextcloud/`)

## Configuration

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3010` | Server port |
| `BASE_PATH` | `/compressor` | Base path for reverse proxy |
| `SERVER_FOLDER_PATH` | Required | Path to server video folder |
| `OUTPUT_DIR` | `/app/outputs` | Directory for compressed videos |
| `UPLOAD_DIR` | `/app/uploads` | Directory for uploaded files |
| `USE_NVENC` | `true` | Enable NVENC hardware acceleration |
| `NEXTCLOUD_REFRESH_CMD` | Optional | Command to refresh Nextcloud index |
| `ALLOWED_ORIGINS` | Empty | CORS allowed origins (empty = same-origin) |
| `NVIDIA_VISIBLE_DEVICES` | `all` | GPU devices to use |
| `NVIDIA_DRIVER_CAPABILITIES` | `compute,video,utility` | GPU capabilities |

### Nextcloud Integration

To enable automatic Nextcloud file index refresh after compression:

1. Mount Docker socket in `docker-compose.yml`:
   ```yaml
   volumes:
     - /var/run/docker.sock:/var/run/docker.sock
   ```

2. Set `NEXTCLOUD_REFRESH_CMD`:
   ```yaml
   environment:
     - NEXTCLOUD_REFRESH_CMD=docker exec nextcloud php occ files:scan
   ```

## Usage

### Upload Files
1. Click "Upload Files" tab
2. Select video files (max 2GB each, multiple files supported)
3. Click "Upload Files" button
4. Choose quality preset (Low/Medium/High)
5. Click "Add to Queue"

### Server Folder
1. Click "Server Folder" tab
2. Browse folders using the file explorer interface (breadcrumb navigation)
3. **Guest users**: Can access Files folder and subdirectories
4. **Logged-in users**: Can access folders based on permissions
5. Select a video file to view metadata (codec, resolution, bitrate, duration, frame rate)
6. Choose quality preset (estimates update dynamically based on file encoding)
7. Click "Add to Queue"

**Note**: Compressed files are saved in the same directory as the source file with naming: `original_name_Xmps.ext` (e.g., `video_8mps.mp4`)

### Queue Management
- **Reorder**: Drag tasks up/down (queued items only)
- **Delete**: Remove queued tasks with "🗑 Delete" button
- **Cancel**: Stop processing tasks with "⏹ Cancel" button (kills encoding process)
- **Monitor**: Watch real-time progress with percentage and speed
- **Download**: Download completed files

### Important Notes
- ✅ Processing continues even if you close the page
- ✅ Completed files remain available after leaving the page
- ✅ Queue persists across server restarts

## Compression Quality

| Preset | Video Bitrate | Audio Bitrate | Typical Size Reduction | Speed | Access |
|--------|--------------|---------------|----------------------|-------|--------|
| **Low** | 3 Mbps | 160 kbps | ~80% (1/5 original) | ~15s per minute | All users |
| **Medium** | 8 Mbps | 160 kbps | ~50% (1/2 original) | ~20s per minute | All users |
| **High** | 12 Mbps | 160 kbps | ~25% reduction | ~25s per minute | All users |
| **15 Mbps** | 15 Mbps | 160 kbps | ~20% reduction | ~35s per minute | Logged-in only |
| **20 Mbps** | 20 Mbps | 160 kbps | ~15% reduction | ~40s per minute | Logged-in only |
| **25 Mbps** | 25 Mbps | 160 kbps | ~10% reduction | ~45s per minute | Logged-in only |

**Premium Presets** (15/20/25 Mbps) use slower encoding for maximum quality and are only available to logged-in users.

*Size estimates are calculated dynamically based on actual file encoding (bitrate, duration, codec). Compression at medium settings provides excellent quality for sharing while significantly reducing file size.*

### Dynamic Size Estimates

The application automatically extracts video metadata (codec, bitrate, duration, resolution, frame rate) from uploaded and server folder files. Size estimates are calculated using:
- **Actual file bitrate** - More accurate than generic assumptions
- **Video duration** - Precise time-based calculations
- **Target preset bitrate** - Shows exact bitrate reduction (e.g., "45 Mbps → 8 Mbps")
- **Estimated encode time** - Based on NVENC performance

This ensures estimates reflect the actual compression results you'll achieve.

## Technical Architecture

### Stack
- **Frontend**: Vanilla JavaScript, Socket.IO client
- **Backend**: Node.js, Express, Socket.IO
- **Compression**: FFmpeg with NVENC (h264_nvenc) / CPU fallback (libx264)
- **Storage**: JSON-based queue and history
- **Container**: Docker with NVIDIA runtime

### File Structure
```
Compressor/
├── Dockerfile                 # Docker image definition
├── docker-compose.yml         # Docker Compose config
├── nginx.compressor.conf      # Nginx config snippet
├── package.json               # Node.js dependencies
├── .gitignore                 # Git ignore rules
├── spec.md                    # Full specification
├── README.md                  # This file
├── src/
│   └── server.js              # Backend server
├── public/
│   └── index.html             # Frontend UI
├── data/                      # Persistent data (queue, history)
├── uploads/                   # Upload storage (auto-cleanup after 2 days)
└── outputs/                   # Output storage (permanent)
```

## Troubleshooting

### CUDA Initialization Errors

If you see `CUDA_ERROR_NOT_INITIALIZED` errors:

1. **Check nvidia-persistenced service**
   ```bash
   systemctl status nvidia-persistenced
   ```
   
2. **Ensure it's NOT running with `--no-persistence-mode`**
   ```bash
   # Check service file
   cat /usr/lib/systemd/system/nvidia-persistenced.service
   
   # If it has --no-persistence-mode, remove it:
   sudo systemctl edit --full nvidia-persistenced.service
   # Remove --no-persistence-mode from ExecStart line
   
   # Reload and restart
   sudo systemctl daemon-reload
   sudo systemctl restart nvidia-persistenced
   sudo systemctl restart docker
   ```

3. **Reboot server** (may be required for CUDA to fully initialize)

4. **Verify GPU access in container**
   ```bash
   docker exec video-compressor nvidia-smi
   ```

### NVENC Not Working

The app includes automatic fallback to CPU encoding (libx264) if NVENC fails. Check logs:

```bash
docker logs video-compressor
```

Look for:
- `NVENC available: true` - NVENC detected
- `NVENC available: false` - Using CPU encoding
- `retrying with CPU encoding` - NVENC failed, auto-falling back

## API Documentation

See `spec.md` for complete API documentation.

### Key Endpoints

- `GET /compressor/api/queue` - Get current queue
- `POST /compressor/api/queue` - Add task to queue
- `DELETE /compressor/api/queue/:taskId` - Delete queued task or cancel processing task
- `POST /compressor/api/upload` - Upload video file(s) (returns metadata)
- `GET /compressor/api/server-folder` - List server folder videos
- `GET /compressor/api/server-folder/file-info` - Get metadata for server folder file
- `GET /compressor/api/estimate-size` - Get size estimate (supports duration/bitrate params)
- `GET /compressor/api/tasks/:id/download` - Download compressed video

### WebSocket Events

- `queue:updated` - Queue structure changed
- `task:status` - Task status changed
- `task:progress` - Task progress update

## Performance

### NVENC Hardware Acceleration
- **RTX 3080**: Compresses 4K 30fps video at ~0.2x realtime (medium preset)
- **CPU Fallback**: Compresses same video at ~0.05x realtime (much slower)

### Example Results
- **Original**: 301.7 MB drone video (4K)
- **Compressed (Medium)**: 47.6 MB
- **Reduction**: 84% size reduction
- **Time**: ~40 seconds with NVENC

## User Management & Access Control

### Authentication
- **Default Admin**: Username `admin`, password `admin123` (change via `DEFAULT_ADMIN_PASSWORD`)
- **Session Management**: Uses session IDs stored in `localStorage` and server-side sessions
- **Guest Access**: Non-logged-in users can browse and compress files in the Files folder

### Admin Features
- **User Management UI**: Create, edit, and delete users
- **Folder Permissions**: Assign specific folders to users
- **Admin Panel**: Visible only to admin users

### Access Levels
- **Guests**: Can access `Files` folder and all subdirectories
- **Normal Users**: Default access to `Files` folder, can be granted additional folders
- **Admins**: Full access to all folders under Main directory

## Security Notes

- **Authentication**: Session-based authentication with password hashing (PBKDF2)
- **Access Control**: Folder-based permissions enforced at API level
- **Upload Limits**: 2GB per file, rate limited (60 requests per 15 min)
- **Path Validation**: Server folder access restricted to configured path, prevents directory traversal
- **File Validation**: Validates uploaded files are actual videos
- **CORS**: Configurable via `ALLOWED_ORIGINS`

## Development

### Building from Source

```bash
docker build -t video-compressor:latest .
```

### Running Development Server

```bash
npm install
npm start
```

### Environment Setup

Copy `.env.example` to `.env` and configure:
```bash
PORT=3010
BASE_PATH=/compressor
SERVER_FOLDER_PATH=/path/to/videos
USE_NVENC=true
```

## License

See LICENSE file for details.

## Support

For issues, questions, or contributions, please refer to the project repository.

---

**Version**: 1.2.0  
**Last Updated**: November 18, 2025  
**Status**: Production Ready ✅

### Recent Updates (v1.2.0)

- ✨ **Premium Quality Presets**: Added 15, 20, and 25 Mbps options for logged-in users (slower encoding, higher quality)
- 👥 **User Management System**: Admin UI for creating users and managing folder permissions
- 🔐 **Authentication System**: Login/logout with session management
- 👤 **Guest Access**: Non-logged-in users can access Files folder and subdirectories
- 📝 **Smart File Naming**: Server folder files saved as `original_name_Xmps.ext` (e.g., `video_8mps.mp4`)
- 📂 **File Explorer UI**: Replaced dropdown with breadcrumb-based file explorer
- 🎯 **Root Directory Configuration**: Configurable `MAIN_ROOT_PATH` for flexible directory structure
- 📖 **Collapsible Instructions**: Instructions section can be collapsed to save space

### Previous Updates (v1.1.0)

- ✨ **Updated Quality Presets**: Low (3 Mbps), Medium (8 Mbps), High (12 Mbps)
- 📊 **Dynamic Size Estimates**: Estimates now based on actual file encoding metadata
- 🎞️ **File Metadata Display**: Shows codec, resolution, bitrate, duration, and frame rate
- 🗑️ **Enhanced Queue Management**: Delete queued tasks, cancel processing tasks
- 🎨 **Improved UI**: Better preset selection layout, enhanced server folder dropdown
- 🔧 **NVENC Device Support**: Fixed NVENC access with proper device mounting

