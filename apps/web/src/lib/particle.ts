// 단어의 받침에 맞는 조사를 붙인다.
// 한글과 숫자는 읽는 소리로 판단하고, 영어 등 판단할 수 없는 단어는 "은(는)" 처럼 둘 다 적는다.

// 0(영) 1(일) 3(삼) 6(육) 7(칠) 8(팔) 은 받침이 있다.
const DIGITS_WITH_BATCHIM = '013678';

function hasBatchim(word: string): boolean | null {
  // "영화(공포)", "맛집!" 처럼 끝에 붙은 기호는 건너뛴다.
  const last = word.replace(/[^가-힣0-9A-Za-z]+$/, '').slice(-1);
  if (/[가-힣]/.test(last)) return (last.charCodeAt(0) - 0xac00) % 28 !== 0;
  if (/[0-9]/.test(last)) return DIGITS_WITH_BATCHIM.includes(last);
  return null;
}

function attach(word: string, withBatchim: string, without: string) {
  const batchim = hasBatchim(word);
  if (batchim === null) return `${word}${withBatchim}(${without})`;
  return `${word}${batchim ? withBatchim : without}`;
}

export const withTopicParticle = (word: string) => attach(word, '은', '는');
export const withSubjectParticle = (word: string) => attach(word, '이', '가');
