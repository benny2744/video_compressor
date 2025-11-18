import http from 'http';
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';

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

describe('Authentication Tests', () => {
  let sessionId = null;
  let adminSessionId = null;

  describe('User Login', () => {
    it('should fail with invalid credentials', async () => {
      const res = await makeRequest('POST', '/api/auth/login', {
        body: { username: 'nonexistent', password: 'wrong' }
      });
      expect(res.status).toBe(401);
      expect(res.data.error).toBeDefined();
    });

    it('should login with default admin credentials', async () => {
      const res = await makeRequest('POST', '/api/auth/login', {
        body: { username: 'admin', password: process.env.DEFAULT_ADMIN_PASSWORD || 'admin123' }
      });
      expect(res.status).toBe(200);
      expect(res.data.sessionId).toBeDefined();
      expect(res.data.user).toBeDefined();
      expect(res.data.user.username).toBe('admin');
      expect(res.data.user.isAdmin).toBe(true);
      adminSessionId = res.data.sessionId;
      sessionId = res.data.sessionId;
    });

    it('should fail with wrong password', async () => {
      const res = await makeRequest('POST', '/api/auth/login', {
        body: { username: 'admin', password: 'wrongpassword' }
      });
      expect(res.status).toBe(401);
    });
  });

  describe('Session Management', () => {
    it('should get current user when authenticated', async () => {
      const res = await makeRequest('GET', '/api/auth/me', {
        headers: { 'x-session-id': sessionId }
      });
      expect(res.status).toBe(200);
      expect(res.data.user).toBeDefined();
      expect(res.data.user.username).toBe('admin');
    });

    it('should return null user when not authenticated', async () => {
      const res = await makeRequest('GET', '/api/auth/me');
      expect(res.status).toBe(200);
      expect(res.data.user).toBeNull();
    });

    it('should logout successfully', async () => {
      const res = await makeRequest('POST', '/api/auth/logout', {
        headers: { 'x-session-id': sessionId }
      });
      expect(res.status).toBe(200);
      expect(res.data.success).toBe(true);
    });

    it('should invalidate session after logout', async () => {
      const res = await makeRequest('GET', '/api/auth/me', {
        headers: { 'x-session-id': sessionId }
      });
      expect(res.status).toBe(200);
      expect(res.data.user).toBeNull();
    });
  });

  describe('User Management (Admin Only)', () => {
    beforeAll(async () => {
      // Re-login to get fresh session
      const res = await makeRequest('POST', '/api/auth/login', {
        body: { username: 'admin', password: process.env.DEFAULT_ADMIN_PASSWORD || 'admin123' }
      });
      adminSessionId = res.data.sessionId;
    });

    it('should list users as admin', async () => {
      const res = await makeRequest('GET', '/api/users', {
        headers: { 'x-session-id': adminSessionId }
      });
      expect(res.status).toBe(200);
      expect(Array.isArray(res.data)).toBe(true);
      expect(res.data.length).toBeGreaterThan(0);
      expect(res.data.some(u => u.username === 'admin')).toBe(true);
    });

    it('should create new user', async () => {
      const res = await makeRequest('POST', '/api/users', {
        headers: { 'x-session-id': adminSessionId },
        body: { username: 'testuser', password: 'testpass123', isAdmin: false }
      });
      expect(res.status).toBe(200);
      expect(res.data.username).toBe('testuser');
      expect(res.data.isAdmin).toBe(false);
    });

    it('should fail to create duplicate user', async () => {
      const res = await makeRequest('POST', '/api/users', {
        headers: { 'x-session-id': adminSessionId },
        body: { username: 'testuser', password: 'testpass123', isAdmin: false }
      });
      expect(res.status).toBe(400);
      expect(res.data.error).toContain('already exists');
    });

    it('should fail to access user management without auth', async () => {
      const res = await makeRequest('GET', '/api/users');
      expect(res.status).toBe(401);
    });

    it('should delete user', async () => {
      // First get user list to find testuser ID
      const listRes = await makeRequest('GET', '/api/users', {
        headers: { 'x-session-id': adminSessionId }
      });
      const testUser = listRes.data.find(u => u.username === 'testuser');
      expect(testUser).toBeDefined();

      const res = await makeRequest('DELETE', `/api/users/${testUser.id}`, {
        headers: { 'x-session-id': adminSessionId }
      });
      expect(res.status).toBe(200);
      expect(res.data.success).toBe(true);
    });

    it('should prevent deleting own account', async () => {
      const listRes = await makeRequest('GET', '/api/users', {
        headers: { 'x-session-id': adminSessionId }
      });
      const adminUser = listRes.data.find(u => u.username === 'admin');
      
      const res = await makeRequest('DELETE', `/api/users/${adminUser.id}`, {
        headers: { 'x-session-id': adminSessionId }
      });
      expect(res.status).toBe(400);
      expect(res.data.error).toContain('Cannot delete your own account');
    });
  });
});

