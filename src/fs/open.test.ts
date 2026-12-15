import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V1Pod } from '@kubernetes/client-node';
import { defaultContainer, helperSecurity } from './open.ts';

const pod = (spec: Partial<V1Pod['spec']> = {}, annotations?: Record<string, string>): V1Pod => ({
  metadata: { name: 'p', ...(annotations ? { annotations } : {}) },
  spec: { containers: [{ name: 'app' }, { name: 'sidecar', securityContext: { runAsUser: 1000 } }], ...spec },
});

test('defaultContainer: asked, else the annotation, else the first', () => {
  assert.equal(defaultContainer(pod()), 'app');
  assert.equal(defaultContainer(pod({}, { 'kubectl.kubernetes.io/default-container': 'sidecar' })), 'sidecar');
  assert.equal(defaultContainer(pod(), 'sidecar'), 'sidecar');
  assert.throws(() => defaultContainer(pod(), 'nope'), /has no container "nope" \(it has app, sidecar\)/);
});

test("helperSecurity: the container's user, else the pod's, else root; restricted settings when asked", () => {
  assert.deepEqual(helperSecurity(pod(), 'app', false), { runAsUser: 0 });
  assert.deepEqual(helperSecurity(pod(), 'sidecar', false), { runAsUser: 1000 });
  assert.deepEqual(helperSecurity(pod({ securityContext: { runAsUser: 7, runAsGroup: 8 } }), 'app', false), { runAsUser: 7, runAsGroup: 8 });
  assert.deepEqual(helperSecurity(pod(), 'app', false, { uid: 65535, gid: 0 }), { runAsUser: 65535, runAsGroup: 0 });
  const restricted = helperSecurity(pod(), 'app', true);
  assert.equal(restricted.runAsUser, 65534);
  assert.equal(restricted.runAsNonRoot, true);
  assert.deepEqual(restricted.capabilities, { drop: ['ALL'] });
});
