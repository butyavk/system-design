/** A number stays on one line with its unit, and so does a sum. */
export const glue = (s: string) => s.replace(/(\d) (?=(?:с|s|из|of|servers?|people|сервер(?:а|ов)?|человека?)(?!\p{L}))/gu, '$1 ').replace(/(\d) ([+=]) (?=\d)/g, '$1 $2 ');

/** Milliseconds as seconds, a half rounded up: plain `toFixed` gives 0.8 for both 0.75 and 0.85. */
export const fixed = (ms: number, digits = 1) => (Math.round(ms * 10 ** digits / 1000) / 10 ** digits).toFixed(digits);
