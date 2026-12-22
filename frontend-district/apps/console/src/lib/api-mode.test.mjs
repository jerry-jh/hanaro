import test from 'node:test';
import assert from 'node:assert/strict';
import { modeFromSearch,modeHref,getApiMode } from './api-mode.ts';
test('test mode is explicit and never a response-error fallback',()=>{
  assert.equal(modeFromSearch('?mode=mock','http'),'mock');
  assert.equal(modeFromSearch('?mode=real','mock'),'http');
  assert.equal(modeFromSearch('?mode=invalid','http'),'http');
  assert.equal(modeFromSearch('','http'),'http');
});
test('toggle retains institution and view but returns to original mock rather than latest fixture',()=>{
  assert.equal(modeHref('https://example.test/bank-a?scenario=latest#issue','mock'),'/bank-a?mode=mock#issue');
  assert.equal(modeHref('/district?mode=mock&mock_job=reverted&mock_writes=off#budget','http'),'/district?mode=real#budget');
  assert.equal(modeHref('/district?mode=mock&results=contract','http'),'/district?mode=real');
});
test('runtime transport mode follows URL even in a Real build',t=>{
  const original=globalThis.window;
  t.after(()=>{if(original===undefined)delete globalThis.window;else globalThis.window=original;});
  globalThis.window={location:{search:'?mode=mock'}};
  assert.equal(getApiMode(),'mock');
  globalThis.window.location.search='?mode=real';
  assert.equal(getApiMode(),'http');
});
