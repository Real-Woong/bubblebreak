import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withSubjectParticle, withTopicParticle } from './particle.ts';

test('받침이 있으면 은/이, 없으면 는/가', () => {
  assert.equal(withTopicParticle('맛집'), '맛집은');
  assert.equal(withTopicParticle('영화'), '영화는');
  assert.equal(withSubjectParticle('익명 곰'), '익명 곰이');
  assert.equal(withSubjectParticle('익명 토끼'), '익명 토끼가');
});

test('숫자는 읽는 소리, 끝 기호는 무시', () => {
  assert.equal(withSubjectParticle('익명 11'), '익명 11이');
  assert.equal(withSubjectParticle('익명 12'), '익명 12가');
  assert.equal(withTopicParticle('영화(공포)'), '영화(공포)는');
  assert.equal(withTopicParticle('맛집!'), '맛집!은');
});

test('판단할 수 없으면 둘 다 적는다', () => {
  assert.equal(withTopicParticle('LoL'), 'LoL은(는)');
  assert.equal(withSubjectParticle('🎮'), '🎮이(가)');
});
