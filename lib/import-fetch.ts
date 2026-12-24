import { lookup } from 'dns/promises';
import { isIP } from 'net';

function isPrivateIpv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return isPrivateIpv4(ip);
  if (v === 6) {
    const s = ip.toLowerCase();
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIpv4(mapped[1]);
    return s === '::' || s === '::1' || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || s.startsWith('ff') || s.startsWith('::ffff:');
  }
  return true;
}
async function assertPublicHttps(raw: string, declaredHost: string): Promise<URL> {
  const u = new URL(raw);
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) throw new Error('Serve un link https senza credenziali o porte non standard.');
  if (!(host === declaredHost || host.endsWith(`.${declaredHost}`))) throw new Error('Redirect fuori dal dominio dichiarato.');
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) throw new Error('Dominio non pubblico.');
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Indirizzo privato non ammesso.');
  } else {
    const addrs = await lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('Dominio non pubblico.');
  }
  return u;
}

export async function fetchDeclaredPage(raw: string, declaredHost: string, timeoutMs = 7000) {
  let current = raw;
  for (let hop = 0; hop <= 4; hop += 1) {
    const url = await assertPublicHttps(current, declaredHost);
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Accept: 'text/html,application/xhtml+xml,application/xml,application/json,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return { ok: false, status: res.status, text: '', finalUrl: url.toString() };
      current = new URL(location, url).toString();
      continue;
    }
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > 4_000_000) return { ok: false, status: 413, text: '', finalUrl: url.toString() };
    const text = (await res.text()).slice(0, 2_000_000);
    return { ok: res.ok, status: res.status, text, finalUrl: url.toString() };
  }
  return { ok: false, status: 508, text: '', finalUrl: current };
}

export const fetchOfficialPage = fetchDeclaredPage;
