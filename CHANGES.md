# Changes Summary

## Version 1.2.0 - User Management & Premium Presets (November 18, 2025)

### Major Features

1. **Premium Quality Presets**
   - Added 15 Mbps, 20 Mbps, and 25 Mbps presets for logged-in users
   - Premium presets use slower encoding (p1 NVENC preset / slow CPU preset) for maximum quality
   - Only visible to authenticated users
   - Displayed on separate row in UI

2. **User Authentication System**
   - Session-based authentication with password hashing (PBKDF2)
   - Login/logout functionality
   - Session management using `x-session-id` headers and `localStorage`
   - Default admin user: `admin` / `admin123` (configurable via `DEFAULT_ADMIN_PASSWORD`)

3. **Admin User Management UI**
   - Admin panel visible only to admin users
   - Create new users with username, password, and admin status
   - Edit user folder permissions
   - Delete users (cannot delete own account)
   - List all users with their permissions

4. **Guest Access**
   - Non-logged-in users can browse and compress files in `Files` folder
   - Guest users can access all subdirectories under `Files`
   - Login prompt only appears when trying to access folders outside `Files`

5. **Smart File Naming**
   - Server folder compressed files saved with original filename + mps suffix
   - Format: `original_name_Xmps.ext` (e.g., `video_8mps.mp4`, `视频文件_15mps.MP4`)
   - Supports Chinese characters and Unicode filenames
   - Files saved in same directory as source file

6. **File Explorer UI**
   - Replaced dropdown with breadcrumb-based file explorer
   - Visual folder/file browsing with icons
   - Click to navigate directories
   - Shows file sizes and modification dates

7. **Root Directory Configuration**
   - Configurable `MAIN_ROOT_PATH` environment variable
   - Default: `/mnt/storage/Yungu Photos and Media`
   - All file operations now relative to this root directory

### API Changes

**New Endpoints:**
- `POST /api/auth/login` - User login
- `POST /api/auth/logout` - User logout
- `GET /api/auth/me` - Get current user info
- `GET /api/users` - List users (admin only)
- `POST /api/users` - Create user (admin only)
- `DELETE /api/users/:userId` - Delete user (admin only)
- `GET /api/folders` - List folders under Main (admin only)
- `PATCH /api/users/:userId/permissions` - Update user permissions (admin only)

**Updated Endpoints:**
- `GET /api/server-folder/browse` - Now uses `optionalAuth`, supports guest access
- `GET /api/server-folder` - Now uses `optionalAuth`, filters by permissions
- `GET /api/server-folder/file-info` - Now uses `optionalAuth`
- `POST /api/queue` - Now uses `optionalAuth`, validates preset access
- `GET /api/estimate-size` - Now validates premium preset access

**Middleware:**
- `requireAuth` - Requires authentication, returns 401 if not logged in
- `optionalAuth` - Optional authentication, sets `req.user` if logged in

### Configuration Changes

**New Environment Variables:**
- `MAIN_ROOT_PATH` - Root directory path (default: `/mnt/storage/Yungu Photos and Media`)
- `DEFAULT_ADMIN_PASSWORD` - Default admin password (default: `admin123`)

**Updated Environment Variables:**
- `SERVER_FOLDER_PATH` - Now defaults to `{MAIN_ROOT_PATH}/Files` (legacy support)

### UI Changes

- **Collapsible Instructions**: Instructions section can be collapsed/expanded
- **Premium Presets Row**: Premium presets displayed on separate row
- **Login Modal**: Modal dialog for user login
- **Admin Panel**: User management section visible to admins
- **File Explorer**: Breadcrumb navigation with folder/file listings
- **Breadcrumb**: Shows current path with clickable navigation

### File Naming Changes

**Server Folder Files:**
- Old: `2025-11-06_02-25-19_low.MP4` (timestamp-based)
- New: `original_name_3mps.MP4` (original name + mps suffix)

**Uploaded Files:**
- Still use timestamp-based naming: `2025-11-06_02-25-19_low.MP4`

### Preset Mapping

| Preset Name | Mbps Value | Suffix | Access Level |
|-------------|------------|--------|--------------|
| low | 3 Mbps | 3mps | All users |
| medium | 8 Mbps | 8mps | All users |
| high | 12 Mbps | 12mps | All users |
| 15mbps | 15 Mbps | 15mps | Logged-in only |
| 20mbps | 20 Mbps | 20mps | Logged-in only |
| 25mbps | 25 Mbps | 25mps | Logged-in only |

### Access Control

**Guest Users:**
- Can browse `Files` folder and all subdirectories
- Can compress files using standard presets (low/medium/high)
- Cannot access premium presets
- Cannot access folders outside `Files`

**Normal Users:**
- Default access to `Files` folder
- Can be granted access to additional folders by admin
- Can use all presets including premium
- Folder access enforced at API level

**Admin Users:**
- Full access to all folders under Main directory
- Can create, edit, and delete users
- Can assign folder permissions
- Can use all presets

### Nextcloud Integration

- Updated `triggerNextcloudRefresh()` to handle files saved anywhere under `MAIN_ROOT_PATH`
- Correctly constructs Nextcloud paths for all subdirectories
- Still triggers automatically after server folder compression jobs

### Backward Compatibility

- Existing admin user automatically gets `allowedFolders: ["*"]`
- New normal users default to `allowedFolders: ["Files"]`
- Existing users without `allowedFolders` field default to `["Files"]`
- `SERVER_FOLDER_PATH` still supported for legacy compatibility

---

## Version 1.1.0 - Folder-Based Access Control

### Changes Made

1. **Access Control Logic**
   - Normal users can only access `Main/Files` and all its subdirectories
   - Admin users can access all folders under `Main`
   - Users can be assigned custom folder permissions by admins

2. **User Model Updates**
   - Added `allowedFolders` field to user objects
   - Default normal users: `allowedFolders: ["Files"]`
   - Admin users: `allowedFolders: ["*"]` (all folders)
   - Custom permissions: Array of folder names user can access

3. **New API Endpoints**
   - `GET /api/folders` - List all folders under Main (admin only)
   - `PATCH /api/users/:userId/permissions` - Update user folder permissions (admin only)
   - Updated `POST /api/users` - Can now set `allowedFolders` when creating users

4. **Updated Endpoints**
   - `GET /api/server-folder/browse` - Now requires authentication and checks folder permissions
   - `GET /api/server-folder` - Requires authentication, filters by user permissions
   - `GET /api/server-folder/file-info` - Requires authentication, checks permissions
   - `POST /api/queue` - Requires authentication, checks file permissions before queuing

5. **Helper Functions**
   - `canAccessFolder(user, folderPath)` - Checks if user can access a folder
   - `getRelativePathFromMain(absolutePath)` - Gets relative path from Main root

### Security Improvements

- All file browsing operations now require authentication
- Folder access is strictly enforced based on user permissions
- Path traversal attacks are prevented
- Users can only see folders they have permission to access

### Backward Compatibility

- Existing admin user automatically gets `allowedFolders: ["*"]`
- New normal users default to `allowedFolders: ["Files"]`
- Existing users without `allowedFolders` field will default to `["Files"]`

### Usage Examples

#### Create Normal User (Default - Files folder only)
```json
POST /api/users
{
  "username": "user1",
  "password": "pass123",
  "isAdmin": false
}
```

#### Create User with Custom Folder Access
```json
POST /api/users
{
  "username": "user2",
  "password": "pass123",
  "isAdmin": false,
  "allowedFolders": ["Files", "Videos"]
}
```

#### Update User Permissions
```json
PATCH /api/users/:userId/permissions
{
  "allowedFolders": ["Files", "Photos", "Videos"]
}
```

### Testing

The system has been tested and verified:
- Normal users can only access Main/Files
- Admins can access all folders
- Folder permissions are properly enforced
- API endpoints work correctly
