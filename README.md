# Video Compressor

A production-ready web-based video compression application with NVIDIA NVENC hardware acceleration, real-time progress tracking, and Nextcloud integration.

![Status](https://img.shields.io/badge/status-production-brightgreen)
![Version](https://img.shields.io/badge/version-1.0.1-blue)

## Features

- 🚀 **NVIDIA NVENC Hardware Acceleration** - Lightning-fast GPU-accelerated video encoding (with automatic CPU fallback)
- 📁 **Dual Input Sources** - Upload files directly (up to 2GB each) or select from server folder
- 🎬 **Quality Presets** - Choose Low (8 Mbps), Medium (12 Mbps), or High (20 Mbps) quality with size estimates
- 📊 **Real-time Progress** - Live progress updates via WebSocket (survives page close)
- 🔄 **Queue Management** - Multi-user queue with drag-and-drop reordering
- ☁️ **Nextcloud Integration** - Automatic file index refresh for server folder files
- 🎯 **Professional UI** - Modern, responsive dark-themed interface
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
   - `SERVER_FOLDER_PATH` - Path to your video folder
   - `NEXTCLOUD_REFRESH_CMD` - (Optional) Command to refresh Nextcloud index

3. **Start the Application**
   ```bash
   docker compose up -d
   ```

4. **Access the UI**
   - Direct: `http://localhost:3021/compressor`
   - Or configure Nginx reverse proxy (see `nginx.compressor.conf`)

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
2. Select a video from the dropdown
3. Choose quality preset
4. Click "Add to Queue"

### Queue Management
- **Reorder**: Drag tasks up/down
- **Remove**: Click trash icon
- **Monitor**: Watch real-time progress
- **Download**: Download completed files

### Important Notes
- ✅ Processing continues even if you close the page
- ✅ Completed files remain available after leaving the page
- ✅ Queue persists across server restarts

## Compression Quality

| Preset | Video Bitrate | Audio Bitrate | Typical Size Reduction | Speed |
|--------|--------------|---------------|----------------------|-------|
| **Low** | 8 Mbps | 160 kbps | ~80% (1/5 original) | ~30s per minute of video |
| **Medium** | 12 Mbps | 160 kbps | ~70% (1/3 original) | ~40s per minute of video |
| **High** | 20 Mbps | 160 kbps | ~50% (1/2 original) | ~50s per minute of video |

*Compression at medium settings can reduce most phone/camera videos to 1/10th the size with little to no visible loss of quality on computer and mobile displays.*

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
- `POST /compressor/api/upload` - Upload video file(s)
- `GET /compressor/api/server-files` - List server folder videos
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

## Security Notes

- **No Authentication**: Designed for trusted/local networks only
- **Upload Limits**: 2GB per file, rate limited (60 requests per 15 min)
- **Path Validation**: Server folder access restricted to configured path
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

**Version**: 1.0.1  
**Last Updated**: November 7, 2025  
**Status**: Production Ready ✅

