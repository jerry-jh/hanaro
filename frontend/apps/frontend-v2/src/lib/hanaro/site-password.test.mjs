import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceSitePassword } from '../../../../../shared/hanaro-site-password.ts';

test('site password challenges require a matching Basic password when configured', async (t) => {
  const original = process.env.HANARO_SITE_PASSWORD;
  t.after(() => {
    if (original === undefined) delete process.env.HANARO_SITE_PASSWORD;
    else process.env.HANARO_SITE_PASSWORD = original;
  });
  const request = (authorization) => new Request('https://demo.example/api/hanaro/demo', {
    headers: authorization ? { authorization } : {},
  });
  const basic = (value) => `Basic ${Buffer.from(value).toString('base64')}`;
  const next = () => new Response(null, { headers: { Vary: 'RSC' } });

  delete process.env.HANARO_SITE_PASSWORD;
  const open = enforceSitePassword(request(), next);
  assert.equal(open.status, 200);
  assert.equal(open.headers.get('vary'), 'RSC');
  assert.equal(open.headers.get('cache-control'), null);

  const password = '시연:test';
  process.env.HANARO_SITE_PASSWORD = password;
  for (const value of [undefined, 'Bearer anything', 'Basic A', basic('missing-separator'), basic('any:시연:fail'), basic('any:short')]) {
    const response = enforceSitePassword(request(value), () => assert.fail('unauthorized request passed through'));
    assert.equal(response.status, 401);
    assert.match(response.headers.get('www-authenticate'), /^Basic /);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), '');
  }
  for (const username of ['any', 'other']) {
    const response = enforceSitePassword(request(basic(`${username}:${password}`)), next);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('vary'), 'RSC, Authorization');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
});
