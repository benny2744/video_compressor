#!/usr/bin/env node

import http from 'http';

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

const tests = [];
let passed = 0;
let failed = 0;

function test(name, fn) {
  tests.push({ name, fn });
}

async function runTests() {
  console.log('🧪 Running tests...\n');
  
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`✅ ${name}`);
      passed++;
    } catch (error) {
      console.error(`❌ ${name}`);
      console.error(`   Error: ${error.message}`);
      if (error.stack) {
        console.error(`   ${error.stack.split('\n')[1]}`);
      }
      failed++;
    }
  }
  
  console.log(`\n📊 Results: ${passed} passed, ${failed} failed, ${tests.length} total`);
  process.exit(failed > 0 ? 1 : 0);
}

// Test helper functions
function expect(actual) {
  return {
    toBe(expected) {
      if (actual !== expected) {
        throw new Error(`Expected ${expected}, got ${actual}`);
      }
    },
    toBeDefined() {
      if (actual === undefined || actual === null) {
        throw new Error(`Expected value to be defined, got ${actual}`);
      }
    },
    toContain(substring) {
      if (typeof actual === 'string' && !actual.includes(substring)) {
        throw new Error(`Expected "${actual}" to contain "${substring}"`);
      }
      if (Array.isArray(actual) && !actual.includes(substring)) {
        throw new Error(`Expected array to contain ${substring}`);
      }
    },
    toBeGreaterThan(value) {
      if (actual <= value) {
        throw new Error(`Expected ${actual} to be greater than ${value}`);
      }
    }
  };
}

// Authentication Tests
let sessionId = null;
let adminSessionId = null;

test('Login with invalid credentials should fail', async () => {
  const res = await makeRequest('POST', '/api/auth/login', {
    body: { username: 'nonexistent', password: 'wrong' }
  });
  expect(res.status).toBe(401);
  expect(res.data.error).toBeDefined();
});

test('Login with default admin credentials should succeed', async () => {
  const res = await makeRequest('POST', '/api/auth/login', {
    body: { username: 'admin', password: process.env.DEFAULT_ADMIN_PASSWORD || 'admin123' }
  });
  expect(res.status).toBe(200);
  expect(res.data.sessionId).toBeDefined();
  expect(res.data.user.username).toBe('admin');
  expect(res.data.user.isAdmin).toBe(true);
  adminSessionId = res.data.sessionId;
  sessionId = res.data.sessionId;
});

test('Get current user when authenticated', async () => {
  const res = await makeRequest('GET', '/api/auth/me', {
    headers: { 'x-session-id': sessionId }
  });
  expect(res.status).toBe(200);
  expect(res.data.user).toBeDefined();
  expect(res.data.user.username).toBe('admin');
});

test('Get current user when not authenticated returns null', async () => {
  const res = await makeRequest('GET', '/api/auth/me');
  expect(res.status).toBe(200);
  expect(res.data.user).toBe(null);
});

test('Logout should succeed', async () => {
  const res = await makeRequest('POST', '/api/auth/logout', {
    headers: { 'x-session-id': sessionId }
  });
  expect(res.status).toBe(200);
  expect(res.data.success).toBe(true);
});

test('Session should be invalidated after logout', async () => {
  const res = await makeRequest('GET', '/api/auth/me', {
    headers: { 'x-session-id': sessionId }
  });
  expect(res.status).toBe(200);
  expect(res.data.user).toBe(null);
});

// Re-login for remaining tests
test('Re-login for admin tests', async () => {
  const res = await makeRequest('POST', '/api/auth/login', {
    body: { username: 'admin', password: process.env.DEFAULT_ADMIN_PASSWORD || 'admin123' }
  });
  adminSessionId = res.data.sessionId;
  sessionId = res.data.sessionId;
});

test('List users as admin', async () => {
  const res = await makeRequest('GET', '/api/users', {
    headers: { 'x-session-id': adminSessionId }
  });
  expect(res.status).toBe(200);
  expect(Array.isArray(res.data)).toBe(true);
  expect(res.data.length).toBeGreaterThan(0);
});

test('Create new user', async () => {
  const res = await makeRequest('POST', '/api/users', {
    headers: { 'x-session-id': adminSessionId },
    body: { username: 'testuser', password: 'testpass123', isAdmin: false }
  });
  expect(res.status).toBe(200);
  expect(res.data.username).toBe('testuser');
});

test('Fail to create duplicate user', async () => {
  const res = await makeRequest('POST', '/api/users', {
    headers: { 'x-session-id': adminSessionId },
    body: { username: 'testuser', password: 'testpass123', isAdmin: false }
  });
  expect(res.status).toBe(400);
});

test('Fail to access user management without auth', async () => {
  const res = await makeRequest('GET', '/api/users');
  expect(res.status).toBe(401);
});

// File Browsing Tests
test('Guest can browse root directory', async () => {
  const res = await makeRequest('GET', '/api/server-folder/browse');
  expect(res.status).toBe(200);
  expect(res.data.path).toBe('/');
  expect(Array.isArray(res.data.directories)).toBe(true);
  expect(Array.isArray(res.data.files)).toBe(true);
});

test('Guest cannot browse subdirectories', async () => {
  const res = await makeRequest('GET', '/api/server-folder/browse?dir=subfolder');
  expect(res.status).toBe(403);
  expect(res.data.error).toContain('Authentication required');
});

test('Authenticated user can browse root directory', async () => {
  const res = await makeRequest('GET', '/api/server-folder/browse', {
    headers: { 'x-session-id': sessionId }
  });
  expect(res.status).toBe(200);
  expect(res.data.path).toBe('/');
});

test('Authenticated user can browse subdirectories', async () => {
  const rootRes = await makeRequest('GET', '/api/server-folder/browse', {
    headers: { 'x-session-id': sessionId }
  });
  
  if (rootRes.data.directories.length > 0) {
    const subdir = rootRes.data.directories[0];
    const res = await makeRequest('GET', `/api/server-folder/browse?dir=${encodeURIComponent(subdir.path)}`, {
      headers: { 'x-session-id': sessionId }
    });
    expect(res.status).toBe(200);
    expect(res.data.path).toBe(subdir.path);
  }
});

test('Prevent directory traversal attacks', async () => {
  const maliciousPath = '../../../etc/passwd';
  const res = await makeRequest('GET', `/api/server-folder/browse?dir=${encodeURIComponent(maliciousPath)}`, {
    headers: { 'x-session-id': sessionId }
  });
  expect([400, 403, 404]).toContain(res.status);
});

test('Get recursive file list as guest', async () => {
  const res = await makeRequest('GET', '/api/server-folder');
  expect(res.status).toBe(200);
  expect(Array.isArray(res.data)).toBe(true);
});

test('Get recursive file list as authenticated user', async () => {
  const res = await makeRequest('GET', '/api/server-folder', {
    headers: { 'x-session-id': sessionId }
  });
  expect(res.status).toBe(200);
  expect(Array.isArray(res.data)).toBe(true);
});

// Cleanup: Delete test user
test('Cleanup: Delete test user', async () => {
  const listRes = await makeRequest('GET', '/api/users', {
    headers: { 'x-session-id': adminSessionId }
  });
  const testUser = listRes.data.find(u => u.username === 'testuser');
  if (testUser) {
    const res = await makeRequest('DELETE', `/api/users/${testUser.id}`, {
      headers: { 'x-session-id': adminSessionId }
    });
    expect(res.status).toBe(200);
  }
});

runTests();

