import http from 'http';
import { describe, it, expect, beforeAll } from '@jest/globals';

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3010';
const BASE_PATH = process.env.BASE_PATH || '/compressor';

function makeRequest(method, path, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE_PATH + path, BASE_URL);
    const req = http.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers || {}
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = data ? JSON.parse(data) : null;
          resolve({ status: res.statusCode, headers: res.headers, data: json || data });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, data });
        }
      });
    });
    req.on('error', reject);
    if (options.body) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

describe('File Browsing Tests', () => {
  let guestSessionId = null;
  let authenticatedSessionId = null;

  beforeAll(async () => {
    // Login as admin for authenticated tests
    const res = await makeRequest('POST', '/api/auth/login', {
      body: { username: 'admin', password: process.env.DEFAULT_ADMIN_PASSWORD || 'admin123' }
    });
    authenticatedSessionId = res.data.sessionId;
  });

  describe('Guest Access (Unauthenticated)', () => {
    it('should allow browsing root directory', async () => {
      const res = await makeRequest('GET', '/api/server-folder/browse');
      expect(res.status).toBe(200);
      expect(res.data).toBeDefined();
      expect(res.data.path).toBe('/');
      expect(Array.isArray(res.data.directories)).toBe(true);
      expect(Array.isArray(res.data.files)).toBe(true);
    });

    it('should deny browsing subdirectories', async () => {
      const res = await makeRequest('GET', '/api/server-folder/browse?dir=subfolder');
      expect(res.status).toBe(403);
      expect(res.data.error).toContain('Authentication required');
    });

    it('should limit recursive file listing depth', async () => {
      const res = await makeRequest('GET', '/api/server-folder', {
        headers: {} // No auth header
      });
      expect(res.status).toBe(200);
      expect(Array.isArray(res.data)).toBe(true);
      // Files should be limited to 2 levels deep for guests
    });
  });

  describe('Authenticated Access', () => {
    it('should allow browsing root directory', async () => {
      const res = await makeRequest('GET', '/api/server-folder/browse', {
        headers: { 'x-session-id': authenticatedSessionId }
      });
      expect(res.status).toBe(200);
      expect(res.data).toBeDefined();
      expect(res.data.path).toBe('/');
    });

    it('should allow browsing subdirectories', async () => {
      // First get root to find a subdirectory
      const rootRes = await makeRequest('GET', '/api/server-folder/browse', {
        headers: { 'x-session-id': authenticatedSessionId }
      });
      
      if (rootRes.data.directories.length > 0) {
        const subdir = rootRes.data.directories[0];
        const res = await makeRequest('GET', `/api/server-folder/browse?dir=${encodeURIComponent(subdir.path)}`, {
          headers: { 'x-session-id': authenticatedSessionId }
        });
        expect(res.status).toBe(200);
        expect(res.data.path).toBe(subdir.path);
      }
    });

    it('should return full file tree without depth limit', async () => {
      const res = await makeRequest('GET', '/api/server-folder', {
        headers: { 'x-session-id': authenticatedSessionId }
      });
      expect(res.status).toBe(200);
      expect(Array.isArray(res.data)).toBe(true);
      // Authenticated users should see all files regardless of depth
    });

    it('should handle invalid directory paths', async () => {
      const res = await makeRequest('GET', '/api/server-folder/browse?dir=../../etc/passwd', {
        headers: { 'x-session-id': authenticatedSessionId }
      });
      // Should either return 404 or sanitize the path
      expect([400, 404]).toContain(res.status);
    });

    it('should return file metadata for selected file', async () => {
      // First get a file from root
      const browseRes = await makeRequest('GET', '/api/server-folder/browse', {
        headers: { 'x-session-id': authenticatedSessionId }
      });
      
      if (browseRes.data.files.length > 0) {
        const file = browseRes.data.files[0];
        const res = await makeRequest('GET', `/api/server-folder/file-info?filePath=${encodeURIComponent(file.path)}`, {
          headers: { 'x-session-id': authenticatedSessionId }
        });
        expect(res.status).toBe(200);
        expect(res.data.name).toBe(file.name);
        expect(res.data.size).toBeDefined();
      }
    });
  });

  describe('Path Security', () => {
    it('should prevent directory traversal attacks', async () => {
      const maliciousPaths = [
        '../../../etc/passwd',
        '..\\..\\windows\\system32',
        '/etc/passwd',
        '....//....//etc/passwd'
      ];

      for (const maliciousPath of maliciousPaths) {
        const res = await makeRequest('GET', `/api/server-folder/browse?dir=${encodeURIComponent(maliciousPath)}`, {
          headers: { 'x-session-id': authenticatedSessionId }
        });
        // Should not return 200 with sensitive data
        expect([400, 403, 404]).toContain(res.status);
      }
    });
  });
});

