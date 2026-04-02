# Video Compression Web App - Specification & Implementation

## 1. Overview

A production-ready web-based video compression application that uses local server resources and ffmpeg with NVIDIA NVENC hardware acceleration to process video compression tasks. The application supports queuing multiple tasks, allows collaborative queue management, and processes tasks sequentially. Users can compress videos from direct uploads (limited to 2GB per file) or from a designated folder within the server file structure.

**Status**: ✅ Fully Implemented and Deployed

## 2. Core Features

### 2.1 Task Management
- ✅ **Single Task Execution**: Only one compression task runs at a time
- ✅ **Queue System**: Users can add tasks to a queue that processes sequentially
- ✅ **Queue Visibility**: All users can view the current queue in real-time
- ✅ **Queue Editing**: All users can modify the queue (add, remove, reorder tasks)
- ✅ **Task Status**: Real-time updates showing:
  - Queued
  - Processing (with progress percentage)
  - Completed (with download link)
  - Failed (with error message)
- ✅ **Persistent Queue**: Queue persists across server restarts
- ✅ **Task History**: Completed and failed tasks saved for 2 days

### 2.2 Compression Capabilities
- ✅ **Video Compression Engine**: ffmpeg with NVIDIA NVENC hardware acceleration
- ✅ **Audio Compression Engine**: ffmpeg `libmp3lame` — mono MP3 with loudness normalization
- ✅ **Compression Mode Toggle**: Switch between Video and Audio mode in the UI
- ✅ **Input Sources**:
  - Direct file upload (maximum 2GB per file, multiple files supported)
  - Files from designated server folder (`/mnt/storage/Yungu Photos and Media/Files`)
- ✅ **Video Compression Presets**:
  - **Low Quality**: 3 Mbps bitrate
  - **Medium Quality**: 8 Mbps bitrate
  - **High Quality**: 12 Mbps bitrate
  - **15/20/25 Mbps** (premium, authenticated users only)
- ✅ **Audio Compression Presets** (MP3, mono, loudnorm):
  - **Meeting-Small**: 32 kbps (~14 MB/hr)
  - **Meeting-Standard**: 64 kbps (~28 MB/hr)
  - **Meeting-High**: 128 kbps (~56 MB/hr)
- ✅ **Supported Input Formats**:
  - Video mode: All video formats supported by ffmpeg
  - Audio mode: All audio formats (MP3, M4A, WAV, OGG, AAC, FLAC, WMA, OPUS) and video files (audio extracted)
- ✅ **Output Formats**: MP4 (H.264) for video, MP3 for audio
- ✅ **File Size Estimation**: Shows estimated output size and compression reduction percentage
- ✅ **Time Estimation**: Shows estimated compression time for each preset

### 2.3 User Interface
- ✅ **Professional Interface**: Modern, dark-themed, responsive design
- ✅ **Real-time Updates**: Live queue status and task progress via WebSocket
- ✅ **File Selection**:
  - Direct upload: File picker with progress bar and upload speed (max 2GB), supports multiple files
  - Server folder: Recursive folder browsing with refresh functionality
- ✅ **Preset Selection**: Radio buttons with estimated size and time for Low/Medium/High quality
- ✅ **Queue Management**: Easy-to-use controls for queue manipulation (reorder, delete)
- ✅ **Output Browser**: Browse and download all compressed files from output directory
- ✅ **Instructions Section**: Step-by-step guide for users
- ✅ **Date/Time Display**: Shows completion date and time for completed tasks

## 3. Architecture

### 3.1 System Components
- ✅ **Frontend**: Single-page application (vanilla JavaScript with Socket.IO client)
- ✅ **Backend**: Node.js with Express
- ✅ **Task Queue**: Persistent queue system using JSON files (`data/queue.json`)
- ✅ **Task History**: JSON-based storage (`data/history.json`) with 2-day retention
- ✅ **File Storage**: 
  - Temporary storage for uploaded files (`./uploads`) - 2-day retention
  - Permanent storage for compressed outputs (`./outputs`) - no limit
  - Server folder access (`/mnt/storage/Yungu Photos and Media/Files`) - read/write access
- ✅ **Real-time Communication**: Socket.IO for WebSocket updates
- ✅ **Cleanup Service**: Automatic hourly cleanup of old uploaded files and task history

### 3.2 Queue Management
- ✅ **Queue Data Structure**: Ordered array of tasks stored in JSON
- ✅ **Task Model**:
  - Unique ID (UUID)
  - Source type: "upload" or "server_folder"
  - File path/reference
  - Original filename
  - Compression preset (low/medium/high)
  - Status (Queued/Processing/Completed/Failed)
  - Progress percentage (0-100)
  - Original file size
  - Compressed file size (when completed)
  - Output file path
  - Timestamps (createdAt, startedAt, completedAt)
  - Error messages (if failed)
- ✅ **Queue Operations**:
  - ✅ Add task to queue
  - ✅ Remove task from queue
  - ✅ Reorder tasks (move up/down)
  - ✅ Clear completed tasks from history
  - ✅ Automatic processing (no pause/resume needed)

### 3.3 Task Processing
- ✅ **Worker**: Single worker function that:
  - Monitors queue for next task
  - Processes one task at a time using ffmpeg
  - Uses NVIDIA NVENC hardware acceleration when available (with automatic CPU fallback)
  - Executes ffmpeg commands based on preset settings
  - For server folder files: saves output in same directory as input
  - For uploaded files: saves output to `/app/outputs`
  - Parses ffmpeg output for progress (time/percentage)
  - Updates task status and progress via WebSocket
  - Handles errors gracefully (includes NVENC failure retry with CPU encoding)
  - Manages output file naming (timestamp-based)
  - Validates uploaded files are video files before processing
  - Triggers Nextcloud file index refresh for server folder files (when configured)

### 3.4 Output File Management
- ✅ **Output Locations**:
  - Direct uploads: `/app/outputs` (mapped to `./outputs` on host)
  - Server folder files: Same directory as input file
- ✅ **Naming Convention**: 
  - Server folder files: `original_name_Xmps.ext` (e.g., `video_8mps.mp4`, `视频文件_15mps.MP4`)
  - Uploaded files: `YYYY-MM-DD_HH-MM-SS_preset.ext` (e.g., `2025-11-06_02-25-19_low.MP4`)
- ✅ **Output Browser**: Lists all files in output directory with download and delete options
- ✅ **Clear Functionality**: Users can hide files from UI without deleting (uses localStorage)

## 4. Technical Stack

### Frontend
- ✅ **Vanilla JavaScript**: No framework dependencies
- ✅ **Socket.IO Client**: Real-time updates
- ✅ **Modern CSS**: CSS Grid, Flexbox, CSS Variables
- ✅ **Responsive Design**: Mobile-friendly layout

### Backend
- ✅ **Node.js**: Runtime environment
- ✅ **Express**: Web framework
- ✅ **Socket.IO**: WebSocket server for real-time updates
- ✅ **Multer**: File upload handling
- ✅ **express-rate-limit**: Upload rate limiting
- ✅ **UUID**: Task ID generation
- ✅ **mime-types**: File type validation

### Queue Implementation
- ✅ **Persistent Storage**: JSON files (`data/queue.json`, `data/history.json`)
- ✅ **Task History**: Stores completed/failed tasks for 2 days
- ✅ **Queue State**: Saves queue state on every modification

### Video Compression
- ✅ **ffmpeg**: Included in Docker image with NVIDIA NVENC support
- ✅ **NVENC Hardware Acceleration**: NVIDIA GPU encoding (RTX 3080)
- ✅ **Preset Definitions (H.264 MP4 with NVENC):**
  - Common parameters (all presets):
    - Video codec: `h264_nvenc` (with fallback to `libx264` if NVENC unavailable)
    - Container: `mp4` with `-movflags +faststart`
    - Pixel format: `yuv420p`
    - Encoder preset: `-preset p4` (balanced quality/speed)
    - Rate control: `-rc vbr -tune hq -multipass fullres`
    - Profile: `-profile:v high`
    - Audio: `-c:a aac -b:a 160k -ac 2`
  - Low quality:
    - Target video bitrate: `-b:v 8M`
    - Max rate / buffer: `-maxrate 12M -bufsize 24M`
    - Encoding speed: ~0.15x realtime
  - Medium quality:
    - Target video bitrate: `-b:v 12M`
    - Max rate / buffer: `-maxrate 18M -bufsize 36M`
    - Encoding speed: ~0.2x realtime
  - High quality:
    - Target video bitrate: `-b:v 20M`
    - Max rate / buffer: `-maxrate 30M -bufsize 60M`
    - Encoding speed: ~0.25x realtime

## 5. API Design

### REST Endpoints
- ✅ `GET /api/queue` - Get current queue
- ✅ `POST /api/queue` - Add task to queue
  - Body: `{ sourceType: "upload" | "server_folder", filePath: string, preset: "low" | "medium" | "high" }`
- ✅ `DELETE /api/queue/:taskId` - Remove task from queue
- ✅ `PATCH /api/queue/reorder` - Reorder tasks
  - Body: `{ fromIndex: number, toIndex: number }`
- ✅ `GET /api/tasks/:taskId` - Get task details
- ✅ `GET /api/tasks/:taskId/download` - Download compressed video file
- ✅ `GET /api/server-folder` - Recursively list video files in designated server folder
  - Returns: Array of video files with metadata (name, size, path)
- ✅ `GET /api/server-folder-info` - Get server folder diagnostics
- ✅ `POST /api/upload` - Upload video file(s) for compression (max 2GB each; supports multiple files)
  - Returns: File reference/path(s) for queue submission
- ✅ `GET /api/history` - Get task history
- ✅ `DELETE /api/history/:taskId` - Remove task from history
- ✅ `GET /api/outputs` - List files in output directory
- ✅ `GET /api/outputs/download?file=<name>` - Download output file
- ✅ `DELETE /api/outputs/:file` - Delete output file
- ✅ `GET /api/estimate-size?originalSize=<bytes>&preset=<preset>` - Estimate output size and compression time

### WebSocket Events (Socket.IO)
- ✅ `queue:updated` - Queue structure changed
- ✅ `task:status` - Task status changed
- ✅ `task:progress` - Task progress update (percentage, current time, speed)

## 6. User Interface Design

### Current Implementation
- ✅ **Header**: Logo, app name, server folder status indicator
- ✅ **Instructions Section**: Step-by-step guide at the top
- ✅ **Source & Upload Card**: 
  - Tab interface for Upload Files / Server Folder
  - File upload with progress bar and speed display
  - Server folder browsing with refresh button
  - Quality preset selection (Low/Medium/High) with estimates
  - "Add to Queue" button
- ✅ **Queue Card**: 
  - Current queue with reorder/delete controls
  - Progress bars for processing tasks
  - Completed tasks section with download links and date/time
- ✅ **Output Files Card**: 
  - List of all compressed files
  - Download, Clear (hide), and Delete buttons
  - Refresh button

### Design Features
- ✅ Dark theme with modern color palette
- ✅ Responsive grid layout (1 column mobile, 2 columns desktop)
- ✅ Prominent tabs for source selection
- ✅ Real-time status badges with color coding
- ✅ Smooth animations and transitions
- ✅ Empty states with helpful messages

## 7. Security Considerations

### Implemented:
- ✅ **File Size Limits**: Direct uploads limited to 2GB per file (enforced by multer)
- ✅ **Server Folder Access**: Restricted to designated folder only (prevents directory traversal)
- ✅ **Authentication**: No authentication required - local/trusted network only
- ✅ **File Validation**: Validates uploaded files are actual video files (mime type check)
- ✅ **Rate Limiting**: Rate limits applied to direct uploads (60 requests per 15 minutes)
- ✅ **Cleanup Policies**: Automatic cleanup prevents storage bloat
- ✅ **Path Validation**: All file paths validated to prevent directory traversal

### Configuration:
- ✅ **Server Folder Path**: Configurable via `SERVER_FOLDER_PATH` environment variable
- ✅ **CORS**: Configurable via `ALLOWED_ORIGINS` environment variable (empty = same-origin)
- ✅ **Base Path**: Configurable via `BASE_PATH` for reverse proxy support (`/compressor`)

## 8. Data Persistence

### Queue Persistence:
- ✅ **Queue State**: Queue persists across server restarts (stored in `data/queue.json`)
- ✅ **Queue Recovery**: On startup, loads queue state and resumes processing

### Task History:
- ✅ **Retention Period**: Keep completed/failed tasks for 2 days
- ✅ **Automatic Cleanup**: Hourly job removes tasks older than 2 days from history
- ✅ **Storage**: Task history stored in `data/history.json`

### File Retention:
- ✅ **Uploaded Files**: Retain for 2 days, then automatically delete
- ✅ **Compressed Output Files**: No limit - keep indefinitely
- ✅ **Cleanup Strategy**: 
  - Automatic background job runs every hour
  - Deletes uploaded files older than 2 days from `./uploads`
  - Deletes task history entries older than 2 days
  - Compressed outputs are never auto-deleted

### Server Folder Processing:
- ✅ **Output Location**: Compressed files saved in same directory as input file
- ✅ **File Preservation**: Original files are never modified or deleted

## 9. Deployment

### Current Deployment
- ✅ **Docker**: Application containerized using Docker
- ✅ **Base Image**: Multi-stage build using `ubuntu:22.04` and `jrottenberg/ffmpeg:6.1-nvidia`
- ✅ **NVENC Support**: NVIDIA CUDA libraries included in Docker image
- ✅ **Volume Mounts**:
  - `./uploads:/app/uploads` - Upload storage
  - `./outputs:/app/outputs` - Output storage
  - `./data:/app/data` - Queue and history persistence
  - `/mnt/storage/Yungu Photos and Media/Files` - Server folder (read/write)
- ✅ **GPU Access**: NVIDIA runtime enabled (`runtime: nvidia`)
- ✅ **Reverse Proxy**: Configured for Nginx subpath (`/compressor`)

### Configuration (Environment Variables):
- ✅ `PORT`: Server port (default: 3010)
- ✅ `BASE_PATH`: Base path for reverse proxy (default: `/compressor`)
- ✅ `SERVER_FOLDER_PATH`: Path to server folder for video files
- ✅ `OUTPUT_DIR`: Directory for compressed outputs (default: `/app/outputs`)
- ✅ `UPLOAD_DIR`: Directory for uploaded files (default: `/app/uploads`)
- ✅ `USE_NVENC`: Enable NVENC hardware acceleration (default: `true`)
- ✅ `ALLOWED_ORIGINS`: CORS allowed origins (empty = same-origin)
- ✅ `NVIDIA_VISIBLE_DEVICES`: GPU access (default: `all`)
- ✅ `NVIDIA_DRIVER_CAPABILITIES`: GPU capabilities (default: `compute,video,utility`)
- ✅ `NEXTCLOUD_REFRESH_CMD`: Command to refresh Nextcloud file index (optional, e.g., `docker exec nextcloud php occ files:scan`)

### Docker Compose:
- ✅ **Service**: `compressor`
- ✅ **Image**: `video-compressor:latest`
- ✅ **Ports**: `3021:3010` (host:container)
- ✅ **Restart Policy**: `unless-stopped`
- ✅ **Runtime**: `nvidia` for GPU access
- ✅ **GPU Reservation**: Explicit GPU device reservation with compute/video/utility capabilities
- ✅ **Docker Socket**: Mounted for Nextcloud integration (optional)

### Nginx Configuration:
- ✅ **Subpath**: `/compressor`
- ✅ **WebSocket Support**: Configured for Socket.IO
- ✅ **Large File Uploads**: `client_max_body_size 2g`
- ✅ **Proxy Settings**: Proper timeout and buffering configuration

## 10. Implementation Details

### File Naming:
- ✅ **Output Files**: `YYYY-MM-DD_HH-MM-SS_preset.ext`
  - Example: `2025-11-06_02-25-19_low.MP4`
  - No original filename included

### Processing Behavior:
- ✅ **Background Processing**: Tasks continue processing even if users leave the page
- ✅ **Independent Execution**: ffmpeg processes run independently of client connections
- ✅ **Persistent State**: All progress saved to disk

### Error Handling:
- ✅ **File Validation**: Files validated before processing
- ✅ **Error Logging**: Detailed error messages logged to console
- ✅ **Graceful Failure**: Failed tasks marked as "Failed" with error message
- ✅ **NVENC Fallback**: Automatic fallback to CPU encoding (libx264) if NVENC fails or CUDA initialization errors occur
- ✅ **Retry Logic**: Tasks that fail with NVENC errors are automatically retried with CPU encoding

### Performance:
- ✅ **NVENC Hardware Acceleration**: Significantly faster than CPU encoding
- ✅ **Progress Tracking**: Real-time progress updates via ffmpeg output parsing
- ✅ **Estimated Times**: Time estimates shown for each preset

## 11. Success Criteria

✅ **All Criteria Met:**
- Users can upload video files (max 2GB) and add them to a queue
- Users can select video files from designated server folder and add them to queue
- Users can choose compression preset (Low/Medium/High quality) with size/time estimates
- Only one video compression task processes at a time using ffmpeg
- All users see the same queue in real-time via WebSocket
- Users can modify queue order and remove tasks
- Progress updates shown during compression (percentage, time, speed)
- Completed tasks show original and compressed file sizes
- Completed tasks show completion date and time
- Failed tasks show error information
- Users can download compressed video files from history or output browser
- Professional, intuitive interface
- Direct uploads are limited to 2GB per file
- Queue persists across server restarts
- Uploaded files automatically cleaned up after 2 days
- Compressed outputs retained indefinitely
- Server folder files processed with output in same directory
- File validation ensures uploaded files are actual videos
- Rate limiting prevents upload abuse
- Application runs in Docker container with NVIDIA GPU support
- Users can select multiple files from local storage per upload
- Output files use timestamp-based naming
- UI is responsive and works on modern browsers
- Users can leave page and processing continues
- Output files can be hidden from UI without deletion

## 12. Features Implemented

### Core Features:
- ✅ Video compression with ffmpeg and NVENC
- ✅ Queue management with persistence
- ✅ Real-time progress tracking
- ✅ Multiple input sources (upload/server folder)
- ✅ Quality presets with estimates
- ✅ Task history and output browser
- ✅ Automatic cleanup jobs

### UI Features:
- ✅ Modern, professional design
- ✅ Responsive layout
- ✅ Real-time updates
- ✅ Progress indicators
- ✅ Upload speed display
- ✅ Instructions section
- ✅ Date/time display for completed tasks
- ✅ Prominent source selection tabs

### Advanced Features:
- ✅ NVIDIA NVENC hardware acceleration with CPU fallback
- ✅ Recursive server folder browsing
- ✅ File size and time estimation
- ✅ Background processing (survives page close)
- ✅ Output file management (hide/delete)
- ✅ Multiple file upload support
- ✅ Nextcloud file index auto-refresh (for server folder files)
- ✅ User instructions in UI (informing users processing continues when they leave)

## 13. File Structure

```
Compressor/
├── Dockerfile                 # Docker image definition
├── docker-compose.yml         # Docker Compose configuration
├── nginx.compressor.conf     # Nginx configuration snippet
├── package.json              # Node.js dependencies
├── .gitignore               # Git ignore rules
├── spec.md                  # This specification document
├── src/
│   └── server.js            # Backend server application
├── public/
│   └── index.html           # Frontend UI (single-page app)
├── data/                    # Persistent data (gitignored)
│   ├── queue.json           # Queue state
│   └── history.json         # Task history
├── uploads/                 # Upload storage (gitignored)
└── outputs/                 # Output storage (gitignored)
```

## 14. Future Enhancements (Optional)

- Custom preset settings (advanced users)
- Video thumbnail preview
- Email notifications on completion
- Batch selection for server folder
- Scheduled tasks
- Multiple quality outputs per task
- Stereo audio option for audio mode
- Speaker diarization / transcription integration

---

**Status**: Production Ready ✅
**Last Updated**: April 2, 2026
**Version**: 1.3.0

## 16. Recent Updates (v1.3.0)

### Audio Compression Mode
- ✅ Added Video / Audio mode toggle to Source & Upload card
- ✅ Three audio presets: Meeting-Small (32 kbps), Meeting-Standard (64 kbps), Meeting-High (128 kbps)
- ✅ Output: mono MP3 with `loudnorm` loudness normalization via `libmp3lame`
- ✅ Upload accepts `audio/*` MIME types (MP3, M4A, WAV, OGG, AAC, FLAC, WMA, OPUS) + all video formats
- ✅ Server folder browser shows audio files when in audio mode (`?mode=audio`)
- ✅ Accurate size estimates using `duration × bitrateKbps × 1000 / 8`
- ✅ Output named `original_32kbps.mp3` (server folder) or `YYYY-MM-DD_audio_32kbps.mp3` (upload)
- ✅ Queue and history entries show 🎵 prefix for audio tasks
- ✅ Premium video presets hidden when in audio mode

## 15. Recent Updates (v1.0.1)

### NVENC/CUDA Fixes
- ✅ Fixed CUDA initialization issues by ensuring `nvidia-persistenced` runs without `--no-persistence-mode` flag
- ✅ Implemented automatic NVENC fallback: if NVENC fails with CUDA errors, tasks automatically retry with CPU encoding (libx264)
- ✅ Built FFmpeg from source with NVENC API 12.1 headers (compatible with NVIDIA driver 535.274.02)
- ✅ Added proper GPU device reservation in Docker Compose with explicit capabilities
- ✅ Configured `NVIDIA_DRIVER_CAPABILITIES=compute,video,utility` for optimal GPU access
- ✅ Created symlink for `libcuda.so` to ensure FFmpeg can find CUDA libraries

### Nextcloud Integration
- ✅ Added `NEXTCLOUD_REFRESH_CMD` environment variable for automatic file index refresh
- ✅ Implemented automatic Nextcloud `occ files:scan` trigger after server folder file compression
- ✅ Mounted Docker socket to container for executing Nextcloud commands
- ✅ Properly constructs Nextcloud-specific paths (`/username/files/Main/Files/[relative_path]`)

### UI Improvements
- ✅ Fixed Socket.IO path to work with BASE_PATH (`/compressor/socket.io`)
- ✅ Added user instructions informing them processing continues when they leave the page
- ✅ Added tip that completed files remain available after leaving the page

### System Requirements
- NVIDIA GPU with NVENC support (tested with RTX 3080)
- NVIDIA Driver 535.274.02 or compatible
- `nvidia-persistenced` service running without `--no-persistence-mode`
- Docker with NVIDIA Container Toolkit
- For Nextcloud integration: Docker socket access and Nextcloud running in accessible container
