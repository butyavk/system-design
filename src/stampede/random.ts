// The seeded MT19937 draws and the lab's key choices match CPython.
// Math.log can shift expovariate by 1–2 ULP. The recording test checks
// that the default runs still produce identical totals.
export function pythonRandom(seed: number | bigint) {
  const key: number[] = [];
  let n = BigInt(seed);
  if (n < 0n) n = -n;
  do {
    key.push(Number(n & 0xffffffffn));
    n >>= 32n;
  } while (n);

  const state = new Uint32Array(624);
  state[0] = 19650218;
  const mix = (i: number, factor: number) => Math.imul(state[i - 1] ^ (state[i - 1] >>> 30), factor);
  for (let i = 1; i < 624; i++) state[i] = mix(i, 1812433253) + i;
  let i = 1;
  function advance() {
    if (++i === 624) {
      state[0] = state[623];
      i = 1;
    }
  }
  for (let j = 0; j < Math.max(624, key.length); j++) {
    state[i] = (state[i] ^ mix(i, 1664525)) + key[j % key.length] + j % key.length;
    advance();
  }
  for (let j = 0; j < 623; j++) {
    state[i] = (state[i] ^ mix(i, 1566083941)) - i;
    advance();
  }
  state[0] = 0x80000000;
  i = 624;

  function word() {
    if (i === 624) {
      for (i = 0; i < 624; i++) {
        const bits = (state[i] & 0x80000000) | (state[(i + 1) % 624] & 0x7fffffff);
        state[i] = state[(i + 397) % 624] ^ (bits >>> 1) ^ ((bits & 1) ? 0x9908b0df : 0);
      }
      i = 0;
    }
    let x = state[i++];
    x ^= x >>> 11;
    x ^= (x << 7) & 0x9d2c5680;
    x ^= (x << 15) & 0xefc60000;
    return (x ^ (x >>> 18)) >>> 0;
  }
  const random = () => ((word() >>> 5) * 67108864 + (word() >>> 6)) / 9007199254740992;
  return {
    random,
    expovariate: (rate: number) => -Math.log(1 - random()) / rate,
    choice(cumulative: number[]) {
      let lo = 0, hi = cumulative.length - 1;
      const target = random() * cumulative[hi];
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (target < cumulative[mid]) hi = mid;
        else lo = mid + 1;
      }
      return lo;
    },
  };
}
