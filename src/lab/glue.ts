/** A number stays on one line with its unit. */
export const glue = (s: string) => s.replace(/(\d) (?=(?:с|s|из|of|servers?|people|сервер(?:а|ов)?|человека?)(?!\p{L}))/gu, '$1 ');
