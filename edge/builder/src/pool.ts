// Which container compiles a request. The same spec and target always land
// on the same container, so a repeat build hits a warm Go cache and two
// identical requests queue behind one another instead of compiling twice.

export const DEFAULT_POOL_SIZE = 2;

export function poolSize(raw: string | undefined): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(n) && n >= 1 && n <= 16 ? n : DEFAULT_POOL_SIZE;
}

export async function slotFor(body: ArrayBuffer, size: number): Promise<number> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  const n = ((digest[0] << 24) | (digest[1] << 16) | (digest[2] << 8) | digest[3]) >>> 0;
  return n % size;
}
