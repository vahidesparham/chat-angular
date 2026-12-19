// Read-only smoke test of the local demo accounts. The only writes are
// opening and closing this test's own sessions on the loopback sample host.
import { request } from 'node:http';
import assert from 'node:assert/strict';

function local(path, data, cookie = '') {
  return new Promise((resolve, reject) => {
    const body = data && JSON.stringify(data);
    const req = request(
      {
        host: '127.0.0.1',
        port: 4201,
        method: body ? 'POST' : 'GET',
        path,
        headers: {
          host: 'localhost:4200',
          origin: 'http://localhost:4200',
          cookie,
          ...(body && {
            'X-GTalk-Chat': '1',
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          }),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(new Error('Demo host HTTP ' + res.statusCode));
          try {
            const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!result.ok) throw Error();
            resolve({ data: result.data, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] });
          } catch {
            reject(new Error('Invalid demo response'));
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('Demo host timeout')));
    req.end(body);
  });
}

const profiles = (await local('/api/chat/profiles')).data;
const memberships = new Set();
const scopes = new Map();
for (const organization of ['product', 'sales']) {
  const profile = profiles.find((p) => p.slug === organization);
  assert(profile);
  const scope = { rooms: new Set(), ids: new Set() };
  scopes.set(organization, scope);
  for (const user of ['manager', 'member', 'colleague']) {
    const person = profile.users.find((u) => u.externalId === user);
    assert(person);
    const { data: session, cookie } = await local('/api/chat/connect', { organization, user });
    assert(/^\/api\/chat\/[a-zA-Z0-9_-]+$/.test(session.path) && !!cookie);
    const send = async (path, data) => (await local(session.path + path, data, cookie)).data;
    try {
      const self = await send('/session');
      assert(self.name === person.name && self.organizationId === session.organizationId);
      assert(self.userId && !memberships.has(self.userId));
      memberships.add(self.userId);
      scope.ids.add(self.organizationId);
      const { conversations } = await send('/conversations');
      assert(conversations.some((r) => r.kind === 'group'));
      for (const kind of ['direct', 'group', 'channel']) {
        const externalId = kind === 'direct' && user === 'manager' ? 'member' : 'manager';
        const target = await send('/resolve', { kind, externalId });
        assert.deepEqual(Object.keys(target), ['roomId']);
        assert(conversations.some((r) => r.kind === kind && r.id === target.roomId));
      }
      if (user === 'member')
        await assert.rejects(send('/resolve', { kind: 'direct', externalId: 'colleague' }), /HTTP 403/);
      for (const room of conversations) scope.rooms.add(room.id);
      if (self.capabilities.notifications) {
        const inbox = await send('/notifications');
        assert(Array.isArray(inbox.items) && inbox.unread >= 0);
        assert(inbox.items.every((n) => !n.roomId || conversations.some((r) => r.id === n.roomId)));
      }
      console.log(organization, user, 'OK');
    } finally {
      await send('/logout', {});
    }
  }
}
const a = scopes.get('product'),
  b = scopes.get('sales');
assert(a.ids.size === 1 && b.ids.size === 1 && !a.ids.has([...b.ids][0]));
assert(![...a.rooms].some((id) => b.rooms.has(id)));
console.log('Verified six demo identities across two workspaces');
