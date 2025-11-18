# Admin UI for Folder Permissions

## API Endpoints for Admin

### Get List of Folders Under Main
```
GET /api/folders
Headers: x-session-id: <admin-session-id>
```

Returns list of folders under Main directory.

### Get All Users
```
GET /api/users
Headers: x-session-id: <admin-session-id>
```

Returns list of all users with their folder permissions.

### Update User Folder Permissions
```
PATCH /api/users/:userId/permissions
Headers: x-session-id: <admin-session-id>
Body: {
  "allowedFolders": ["Files", "OtherFolder"]  // Array of folder names
}
```

### Create User with Folder Permissions
```
POST /api/users
Headers: x-session-id: <admin-session-id>
Body: {
  "username": "newuser",
  "password": "password123",
  "isAdmin": false,
  "allowedFolders": ["Files"]  // Optional, defaults to ["Files"]
}
```

## Folder Permission Rules

1. **Admin users**: Always have `allowedFolders: ["*"]` - access to all folders
2. **Normal users**: Default to `allowedFolders: ["Files"]` - can only access Main/Files and subdirectories
3. **Custom permissions**: Admin can assign specific folders to users via `allowedFolders` array

## Examples

### Normal User (Default)
- Can access: `Main/Files` and all subdirectories
- Cannot access: Other folders under Main

### User with Custom Permissions
- `allowedFolders: ["Files", "Videos"]`
- Can access: `Main/Files` and `Main/Videos` and their subdirectories
- Cannot access: Other folders

### Admin User
- `allowedFolders: ["*"]`
- Can access: All folders under Main

